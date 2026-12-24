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
export function parseRisk(args) {          // "64 2" | "64,5 2%"  -> { bal, pct }
  const a = args.map(x => +String(x).replace('%', '').replace(',', '.'));
  if (a.length < 1 || !(a[0] > 0)) return { err: 'Пример: /risk 64 2 (сметка во USDT, % ризик)' };
  const pct = a.length > 1 ? a[1] : 2;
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
// covered = share of the position with a fixed stop; loss = loss from entry if every fixed stop fills at its trigger
export function riskOf(pos, stops) {
  const dir = pos.side === 'L' ? 1 : -1;
  const fixed = stops.filter(s => !s.trail && s.px > 0).sort((a, b) => (b.px - a.px) * dir);   // the nearest to price fills first
  let left = pos.qty, loss = 0;
  for (const s of fixed) { const q = Math.min(left, s.qty); loss += q * (pos.entry - s.px) * dir; left -= q; if (left <= pos.qty * 1e-6) { left = 0; break; } }
  return { covered: 1 - left / pos.qty, loss, trail: stops.some(s => s.trail), near: fixed[0]?.px || 0, far: fixed.at(-1)?.px || 0 };
}

// ---------- rules ----------
// mem = state.guard (persisted): pos[key] = { t0, peak, bare, sent{} }. signals = [{ c, side, t, name, id }], board plans carry board:true.
// Returns alerts; mark(alert) is called only after it was really sent, so quiet hours / mute delay an alert and never eat it.
export function evaluate({ positions, algo, signals = [], R = 0, mem, now = Date.now() }) {
  mem.pos ||= {};
  const out = [], live = new Set();
  for (const p of positions) {
    const key = p.c + ':' + p.side; live.add(key);
    const m = mem.pos[key] ||= { t0: now, peak: p.qty, bare: 0, sent: {} };
    m.peak = Math.max(m.peak, p.qty);
    const r = riskOf(p, stopsFor(p, algo)), base = { key, p, r };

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

// ---------- read-only client ----------
const PATHS = new Set(['/fapi/v3/positionRisk', '/fapi/v1/openAlgoOrders', '/sapi/v1/account/apiRestrictions']);
export function client(key, secret, fetchFn = fetch) {
  const get = async p => {
    if (!PATHS.has(p)) throw new Error('недозволена патека');
    const q = `recvWindow=10000&timestamp=${Date.now()}`;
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
  };
}
