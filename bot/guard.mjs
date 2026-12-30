// 🛡 ЧУВАР + 📏 1R големина (2026-12-24)
// Pure rules (testable, no I/O) + a read-only Binance USDT-M client. The bot only reads: every request is a GET from
// the PATHS whitelist, and the key is refused when it may trade or withdraw. Nothing from here goes to evlog / GitHub:
// the repo and the botlog branch are public. State lives in state.json on the server.
import crypto from 'node:crypto';

export const LIMIT_R = 1.2, PROFIT_R = 1.5, MIN_USDT = 5;
const num = v => { const n = +v; return isFinite(n) ? n : 0; };

// ---------- 📏 size: 1R / distance to the stop ----------
export function sizeFor(entry, sl, oneR) {
  const e = +entry, s = +sl, r = +oneR;
  if (!(e > 0) || !(s > 0) || !(r > 0) || e === s) return null;
  const qty = r / Math.abs(e - s);
  return { qty, usdt: qty * e, small: qty * e < MIN_USDT };
}
export const oneR = risk => risk && risk.bal > 0 && risk.pct > 0 ? risk.bal * risk.pct / 100 : 0;
export function parseRisk(args, cur = 1) {      // no % typed: the one already set stays (30.12: "/risk 100" doubled 1R without a word)
          // "64 2" | "64,5 2%"  -> { bal, pct }
  const a = args.map(x => +String(x).replace('%', '').replace(',', '.'));
  if (a.length < 1 || !(a[0] > 0)) return { err: 'Пример: /risk 64 2 (сметка во USDT, % ризик)' };
  const pct = a.length > 1 ? a[1] : cur > 0 ? cur : 1;
  if (!(pct > 0) || pct > 5) return { err: 'Ризикот по трејд мора да е меѓу 0 и 5%.' };
  return { bal: a[0], pct };
}

// ---------- positions + stops ----------
export function normPositions(raw) {
  return (raw || []).filter(p => num(p.positionAmt) !== 0 && /USDT$/.test(p.symbol)).map(p => ({
    sym: p.symbol, c: p.symbol.slice(0, -4), side: num(p.positionAmt) > 0 ? 'L' : 'S', qty: Math.abs(num(p.positionAmt)),
    entry: num(p.entryPrice), mark: num(p.markPrice), pnl: num(p.unRealizedProfit), ps: p.positionSide || 'BOTH' }));
}
// TP/SL orders sit in the algo service (openAlgoOrders); a stop closes the position: opposite side, same positionSide.
export function stopsFor(pos, algo) {
  const close = pos.side === 'L' ? 'SELL' : 'BUY';
  return (algo || []).filter(o => o.symbol === pos.sym && o.side === close && (o.positionSide || 'BOTH') === pos.ps &&
    /^(STOP|STOP_MARKET|TRAILING_STOP_MARKET)$/.test(o.orderType) && (!o.algoStatus || o.algoStatus === 'NEW') &&
    (pos.ps !== 'BOTH' || o.closePosition === true || o.closePosition === 'true' || o.reduceOnly === true || o.reduceOnly === 'true'))
    .map(o => ({ px: o.orderType === 'TRAILING_STOP_MARKET' ? 0 : num(o.triggerPrice), trail: o.orderType === 'TRAILING_STOP_MARKET',
      qty: String(o.closePosition) === 'true' ? pos.qty : num(o.quantity) }));
}
// take-profit triggers of the position, nearest first (only for drawing it on the chart)
export function tpsFor(pos, algo) {
  const close = pos.side === 'L' ? 'SELL' : 'BUY', dir = pos.side === 'L' ? 1 : -1;
  return [...new Set((algo || []).filter(o => o.symbol === pos.sym && o.side === close && (o.positionSide || 'BOTH') === pos.ps && /^TAKE_PROFIT/.test(o.orderType)).map(o => num(o.triggerPrice)))]
    .filter(v => (v - pos.entry) * dir > 0).sort((a, b) => (a - b) * dir).slice(0, 4);
}
// covered = share of the position with a fixed stop; loss = loss from entry if every fixed stop fills at its trigger
export function riskOf(pos, stops) {
  const dir = pos.side === 'L' ? 1 : -1;
  const fixed = stops.filter(s => !s.trail && s.px > 0).sort((a, b) => (b.px - a.px) * dir);   // the nearest to price fills first
  let left = pos.qty, loss = 0;
  for (const s of fixed) { const q = Math.min(left, s.qty); loss += q * (pos.entry - s.px) * dir; left -= q; if (left <= pos.qty * 1e-6) { left = 0; break; } }
  return { covered: 1 - left / pos.qty, loss, trail: stops.some(s => s.trail), near: fixed[0]?.px || 0, far: fixed.at(-1)?.px || 0 };
}

// ---------- 📐 plan: SL / TP / size (2026-12-24). A proposal only: the user enters it by hand. ----------
export const roundTick = (v, tick) => { if (!(tick > 0)) return +v.toPrecision(5); const d = Math.max(0, Math.ceil(-Math.log10(tick) - 1e-9)); return +(Math.round(v / tick) * tick).toFixed(d); };
// kl = 15m klines, oldest first, CLOSED bars only. board = { sl, t[] } of the same coin and side, or null.
// SL: the board plan, else 0.3 ATR beyond the nearest confirmed swing (3 bars on each side) that is 1.5 ATR .. 8% from the entry,
//     else beyond the 24h extreme. TP1 50%: the next swing in the way if it sits at 1.5R..3R, else 2R. TP2: board цел 2, else TP1 + 1.5R.
export function planFor({ side, entry, mark, kl, board = null, R = 0, tick = 0 }) {
  if (!(entry > 0) || !Array.isArray(kl) || kl.length < 40) return null;
  const L = side === 'L', dir = L ? 1 : -1, H = kl.map(k => +k[2]), W = kl.map(k => +k[3]), C = kl.map(k => +k[4]), n = kl.length;
  let atr = 0; for (let i = n - 14; i < n; i++) atr += Math.max(H[i] - W[i], Math.abs(H[i] - C[i - 1]), Math.abs(W[i] - C[i - 1])) / 14;
  if (!(atr > 0)) return null;
  const px = mark > 0 ? mark : C[n - 1], from = Math.max(3, n - 96);
  const piv = (a, better) => { const o = []; for (let i = from; i < n - 3; i++) { let ok = true; for (let j = i - 3; j <= i + 3; j++) if (j !== i && better(a[j], a[i])) { ok = false; break; } if (ok) o.push(a[i]); } return o; };
  const lows = piv(W, (x, y) => x < y), highs = piv(H, (x, y) => x > y);
  let sl = 0, src = '';
  if (board && (entry - board.sl) * dir > 0 && (px - board.sl) * dir > 0) { sl = board.sl; src = 'табла'; }
  else {
    const near = (L ? lows : highs).filter(v => (entry - v) * dir >= 1.5 * atr && (px - v) * dir > 0.5 * atr && Math.abs(entry - v) / entry <= 0.08).sort((a, b) => (b - a) * dir)[0];
    const ext = L ? Math.min(...W.slice(from)) : Math.max(...H.slice(from));
    if (near) { sl = near - dir * 0.3 * atr; src = (L ? 'под дното ' : 'над врвот ') + '15m'; }
    else if ((entry - ext) * dir > 0) { sl = ext - dir * 0.3 * atr; src = L ? 'под дното 24ч' : 'над врвот 24ч'; }
    else return { none: true };                                       // price is already past the whole 24h structure
  }
  sl = roundTick(sl, tick);
  const d = Math.abs(entry - sl); if (!(d > 0) || (px - sl) * dir <= 0) return { none: true };
  const bt = (board?.t || []).filter(t => (t - entry) * dir >= d), wall = (L ? highs : lows).map(v => v - dir * 0.1 * atr).filter(v => (v - entry) * dir >= 1.5 * d && (v - entry) * dir <= 3 * d).sort((a, b) => (a - b) * dir)[0];
  const tp1 = roundTick(src === 'табла' && bt[0] ? bt[0] : wall || entry + dir * 2 * d, tick);
  const tp2 = roundTick(src === 'табла' && bt[1] ? bt[1] : tp1 + dir * 1.5 * d, tick);
  const rr = t => (t - entry) * dir / d, z = R > 0 ? sizeFor(entry, sl, R) : null;
  return { sl, src, pct: d / entry * 100, tp1, tp2: tp2 > 0 ? tp2 : 0, r1: rr(tp1), r2: rr(tp2), size: z, wide: d / entry > 0.08 };
}

// ---------- rules ----------
// mem = state.guard (persisted): pos[key] = { t0, peak, bare, sent{} }. signals = [{ c, side, t, name, id }], board plans carry board:true.
// Returns alerts; mark(alert) is called only after it was really sent, so quiet hours / mute delay an alert and never eat it.
export function evaluate({ positions, algo, signals = [], R = 0, mem, now = Date.now() }) {
  mem.pos ||= {};
  const out = [], live = new Set(), seeded = mem.seeded; mem.seeded = true;
  for (const p of positions) {
    const key = p.c + ':' + p.side; live.add(key);
    const m = mem.pos[key] ||= { t0: now, peak: p.qty, bare: 0, sent: {}, fresh: !!seeded };
    m.peak = Math.max(m.peak, p.qty);
    const r = riskOf(p, stopsFor(p, algo)), base = { key, p, r };

    // 0) a new position: the SL / TP proposal, once, within 30 min. Not for those already open when the guard first ran.
    if (m.fresh && !m.sent.PLAN && now - m.t0 < 30 * 60e3) out.push({ ...base, kind: 'PLAN', id: 'PLAN' });

    // 1) no stop, or a stop on only a part. Two reads in a row, so a stop that is being moved is not an alarm.
    if (r.covered < 0.98 && !r.trail) {
      m.bare++;
      if (m.bare >= 2 && !(now - (m.sent.NOSL || 0) < 4 * 3600e3)) out.push({ ...base, kind: 'NOSL', id: 'NOSL' });
    } else { m.bare = 0; delete m.sent.NOSL; }

    // 2) loss at the stop over 1.2R. Again only when it grew by 0.5R (stop moved away, size added).
    const lossR = R > 0 ? r.loss / R : 0;
    if (R > 0 && r.covered > 0 && lossR > LIMIT_R) {
      if (!(m.riskR && lossR < m.riskR + 0.5)) out.push({ ...base, kind: 'RISK', id: 'RISK', lossR, R });
    } else if (R > 0) delete m.riskR;

    // 3) opposite signal. Board plan: whenever it stands. Live signals: only those after the bot first saw the position.
    const opp = signals.filter(s => s.c === p.c && s.side !== p.side && (s.board || s.t >= m.t0) && !m.sent['OPP:' + s.id]);
    if (opp.length) out.push({ ...base, kind: 'OPP', id: 'OPP', opp });

    // 4) +1.5R, nothing taken yet and the stop is still on the losing side of the entry
    const gainR = R > 0 ? p.pnl / R : 0, taken = p.qty < m.peak * 0.9, safe = r.covered >= 0.98 && r.loss <= 0;
    if (R > 0 && gainR >= PROFIT_R && !taken && !safe && !m.sent.PROFIT) out.push({ ...base, kind: 'PROFIT', id: 'PROFIT', gainR, R });
  }
  for (const k of Object.keys(mem.pos)) if (!live.has(k)) delete mem.pos[k];     // closed: a new position starts clean
  return out;
}
export function mark(mem, a, now = Date.now()) {
  const m = mem.pos[a.key]; if (!m) return;
  if (a.kind === 'OPP') for (const s of a.opp) m.sent['OPP:' + s.id] = now;
  else if (a.kind === 'RISK') m.riskR = a.lossR;
  else m.sent[a.id] = now;
}

// 📏 once a day 1R follows the account. null = leave it (under 2% apart), ask = too big a jump to take silently (deposit, withdrawal, wrong read)
export function nextBal(old, now) {
  if (!(old > 0) || !(now > 0)) return null; const d = Math.abs(now / old - 1), bal = Math.round(now * 10) / 10;
  return d < 0.02 || bal === old ? null : { bal, ask: d > 0.5 };
}

// ---------- read-only client ----------
const PATHS = new Set(['/fapi/v3/positionRisk', '/fapi/v1/openAlgoOrders', '/fapi/v3/balance', '/fapi/v1/symbolConfig', '/sapi/v1/account/apiRestrictions']);
export function client(key, secret, fetchFn = fetch) {
  const get = async (p, pre = '') => {
    if (!PATHS.has(p)) throw new Error('недозволена патека');
    const q = `${pre}recvWindow=10000&timestamp=${Date.now()}`;
    const sig = crypto.createHmac('sha256', secret).update(q).digest('hex');
    const host = p.startsWith('/sapi') ? 'https://api.binance.com' : 'https://fapi.binance.com';
    let r, j;
    try { r = await fetchFn(`${host}${p}?${q}&signature=${sig}`, { method: 'GET', headers: { 'X-MBX-APIKEY': key }, signal: AbortSignal.timeout(10000) }); j = await r.json(); }
    catch { throw new Error('Binance не одговара'); }                  // never the URL: it carries the signature
    if (!r.ok) throw new Error(`Binance ${r.status} ${j?.code ?? ''} ${String(j?.msg || '').slice(0, 120)}`);
    return j;
  };
  return {
    // null = fine, text = why the key is refused
    async refuse() {
      const a = await get('/sapi/v1/account/apiRestrictions');
      const bad = Object.keys(a).filter(k => a[k] === true && /^(enable(?!Reading|FixReadOnly)|permits)/.test(k));
      if (a.enableReading !== true) return 'клучот нема дозвола за читање';
      if (bad.length) return 'клучот смее повеќе од читање (' + bad.join(', ') + '). Остави само Enable Reading';
      if (a.ipRestrict !== true) return 'клучот не е заклучен на IP адресата на серверот';
      return null;
    },
    async snapshot() {                                                 // both or nothing: a failed order read is not "no stop"
      const [ps, algo] = await Promise.all([get('/fapi/v3/positionRisk'), get('/fapi/v1/openAlgoOrders')]);
      if (!Array.isArray(ps) || !Array.isArray(algo)) throw new Error('неочекуван одговор од Binance');
      return { positions: normPositions(ps), algo };
    },
    async sizing(sym) {                                                // what the order form of Binance shows: the leverage set for the coin and the free USDT
      const [c, b] = await Promise.all([get('/fapi/v1/symbolConfig', `symbol=${encodeURIComponent(sym)}&`), get('/fapi/v3/balance')]);
      const lev = num((Array.isArray(c) ? c : []).find(x => x.symbol === sym)?.leverage), av = num((Array.isArray(b) ? b : []).find(x => x.asset === 'USDT')?.availableBalance);
      return lev > 0 && av > 0 ? { lev, av } : null;
    },
    async wallet() {                                                   // USDT wallet balance: closed results only, open PnL is not in it
      const b = await get('/fapi/v3/balance'), v = Array.isArray(b) ? num(b.find(x => x.asset === 'USDT')?.balance) : 0;
      if (!(v > 0)) throw new Error('нема USDT салдо во одговорот'); return v;
    },
  };
}

// 💰 (2026-12-25) a trade that ends above 3R net: 10% of its profit is put aside for Earn. Bookkeeping only, the bot moves no money.
export const ASIDE_R = 3, ASIDE = 0.1;
export const setAside = (pnl, oneR) => oneR > 0 && pnl / oneR > ASIDE_R ? Math.round(pnl * ASIDE * 100) / 100 : 0;
