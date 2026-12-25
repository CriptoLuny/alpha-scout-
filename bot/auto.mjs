// 🤖 АВТО, чекор 1: САМО ХАРТИЈА (2026-12-25). Finds, "enters" and manages trades by itself and only keeps score.
// This file has no key, no signed call and no order: it can not trade. A real mode would be a separate, separately approved change.
// The rule (backtest 2025-26, 10 large coins, 1,720 signals, after fees: +0.12R a trade, 90% range -0.05..+0.28, so promising and NOT proven):
//   direction = 1h, 2h, 4h and 1d all agree · zone = a strong level of the same frames · entry = the price touches the zone and a 30m bar closes
//   back out of it past the previous bar · stop behind the touch · 50 / 25 / 25 ladder. Fewer than four agreeing frames lost money in the test.
import { levels, build, sma, atr, resolveLadder, STRONG } from './planner.mjs';
import { setAside } from './guard.mjs';

// GOAL: in the replay only 51-68% of the 30-trade windows were positive, 58-81% of the 60-trade ones. Even 60 is weak evidence.
export const CORE = ['BTC', 'ETH', 'BNB', 'SOL', 'XRP', 'ADA', 'DOGE', 'DOT', 'AVAX', 'LINK'];     // the tested coins: only these are "traded"
export const MAX_OPEN = 3, RISK = 0.01, DAY_R = 3, WEEK_R = 8, DD = 0.15, FEE = 0.10, MAX_LEV = 4, MIN_NOT = 5, GOAL = 60, ALTS = 20;
const M15 = 9e5, H1 = 36e5, num = k => k.map(b => [+b[0], +b[1], +b[2], +b[3], +b[4], +b[5], +b[6]]);
export const fresh = (bal, now) => ({ on: true, since: now, eq0: bal, eq: bal, pk: bal, tr: [], sets: {}, last: {} });

// ---------- the rule: pure, closed bars only ----------
const trend = k => { const m = sma(k, 25), p = sma(k, 25, 5); if (m == null || p == null) return 0; const x = k.at(-1)[4]; return x > m && m >= p ? 1 : x < m && m <= p ? -1 : 0; };
export function context(H) { return { lv: levels(H), A1: atr(H.k1h), bias: trend(H.k1h) + trend(H.k2h) + trend(H.k4h) + trend(H.k1d) }; }
function agg30(k) { const o = []; for (const b of k) { const t = Math.floor(b[0] / 18e5) * 18e5, c = o.at(-1); if (!c || c[0] !== t) o.push([t, b[1], b[2], b[3], b[4], b[5], t + 18e5 - 1]); else { c[2] = Math.max(c[2], b[2]); c[3] = Math.min(c[3], b[3]); c[4] = b[4]; c[5] += b[5]; } } return o; }
// k15: closed 15m bars, the last one closes at t. st = { sets, last } of one coin list. Returns the signal of this bar, if any.
export function tick(st, c, k15, ctx, t, tk) {
  if (!ctx) return [];                                                       // no fresh levels: nothing moves, the next pass catches up
  const seen = st.last[c] || 0; st.last[c] = t; const out = [];
  for (const side of ['L', 'S']) {
    const L = side === 'L', d = L ? 1 : -1, key = c + side, fr = z => L ? z.hi : z.lo, bk = z => L ? z.lo : z.hi; let s = st.sets[key];
    const dead = b => (b[4] - (bk(s.z) - d * 0.5 * s.A1)) * d < 0 || b[6] + 1 - s.t > 12 * H1;
    const go = (kk) => { const x = kk.at(-1), p = kk.at(-2); return (x[4] - fr(s.z)) * d > 0 && (x[4] - x[1]) * d > 0 && (x[4] - (L ? p[2] : p[3])) * d > 0; };
    if (s) for (const [i, b] of k15.entries()) {                             // bars missed while the bot was down: they move the setup, a signal among them is too late
      const e = b[6] + 1; if (e <= Math.max(seen, s.t) || e >= t) continue; s.ext = L ? Math.min(s.ext, b[3]) : Math.max(s.ext, b[2]);
      if (dead(b) || (e % 18e5 === 0 && go(agg30(k15.slice(0, i + 1))))) { s = null; delete st.sets[key]; break; } }
    const b = k15.at(-1), pc = k15.at(-2)[4];
    if (!s) { if (ctx.bias * d !== 4) continue;
      for (const z of ctx.lv) if (z.w >= STRONG) { const adv = L ? b[3] : b[2];
        if ((pc - fr(z)) * d > 0 && (adv - fr(z)) * d <= 0 && (b[4] - (bk(z) - d * 0.5 * ctx.A1)) * d > 0) { s = st.sets[key] = { z: { lo: z.lo, hi: z.hi, tags: z.tags }, t, ext: adv, A1: ctx.A1 }; break; } }
      if (!s) continue; }
    s.ext = L ? Math.min(s.ext, b[3]) : Math.max(s.ext, b[2]);
    if (dead(b)) { delete st.sets[key]; continue; }
    if (t % 18e5 || t === s.t) continue;
    const kk = agg30(k15).slice(-40); if (!go(kk)) continue;
    delete st.sets[key]; const e = b[4], a = atr(kk), stop = Math.min((s.ext - d * 0.3 * a) * d, (e - d * Math.max(a, e * 0.005)) * d) * d;
    if (Math.abs(e - stop) / e > 0.08) continue;
    const q = build({ side, entry: e, lv: ctx.lv, k15: kk, tick: tk, stop }); if (!q || q.r1 < 1.5) continue;
    out.push({ c, side, t, e, sl: q.sl, tp1: q.tp1, tp2: q.tp2, more: q.more || [], r1: q.r1, zone: (s.z.tags || []).join(' + ') });
  }
  return out;
}

// ---------- the paper account ----------
const dayOf = ts => new Date(ts).toLocaleDateString('en-CA', { timeZone: 'Europe/Skopje' });
const weekOf = ts => { const x = new Date(dayOf(ts) + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() - (x.getUTCDay() + 6) % 7); return x.toISOString().slice(0, 10); };
export function blocked(A, now) {
  const d = A.tr.filter(t => t.tk && t.end), s = f => d.filter(f).reduce((a, t) => a + t.R, 0);
  if (s(t => dayOf(t.end) === dayOf(now)) <= -DAY_R) return 'дневен лимит'; if (s(t => weekOf(t.end) === weekOf(now)) <= -WEEK_R) return 'неделен лимит'; return '';
}
// px = the price at the moment the bot sees the signal, not the bar close: the paper result then carries the real delay
export function enter(A, g, px, now) {
  const d = g.side === 'L' ? 1 : -1, core = CORE.includes(g.c), open = A.tr.filter(t => t.tk && !t.end); let why = '';
  if (A.tr.some(t => !t.end && t.c === g.c && t.side === g.side)) return null;
  if (!(px > 0) || (px - g.sl) * d <= 0 || (g.tp1 - px) * d <= 0) return null;
  const pct = Math.abs(px - g.sl) / px * 100, usd = A.eq * RISK, not = usd / pct * 100;
  if (!core) why = 'мерење'; else if (open.length >= MAX_OPEN) why = 'полно'; else if (open.some(t => t.c === g.c)) why = 'ист коин'; else why = blocked(A, now);
  if (!why && (not < MIN_NOT || not > A.eq * MAX_LEV)) why = 'големина';
  const t = { c: g.c, side: g.side, e: px, sg: g.e, sl: g.sl, tp1: g.tp1, tp2: g.tp2, more: g.more, zone: g.zone, t: g.t, pct, core, tk: !why, ...(why ? { why } : { usd }) }; A.tr.push(t); return t;
}
export function settle(A, t, k15, now) {       // true when the trade has just ended
  const r = resolveLadder({ ...t, mkt: true }, k15, now, true); if (!r) return false;
  if (r.open) { t.n = r.n; t.stop = r.stop; return false; }
  t.res = r.res; t.R = r.R - FEE / t.pct; t.end = now; delete t.more; delete t.stop;
  if (t.tk) { const p = t.R * t.usd, x = setAside(p, t.usd); A.eq += p; A.pk = Math.max(A.pk, A.eq); if (x) { t.as = x; A.pot = (A.pot || 0) + x; A.eq -= x; A.pk -= x; } }      // the part put aside is no longer at risk and is not a drawdown
  return true;
}

// ---------- one pass, 15 seconds after every 15m close. get(path) = a public Binance GET, null on failure. ----------
const CTX = new Map();
export async function universe(A, get, skip, now) {
  if (A.coins?.length && now - A.coinsAt < 24 * H1) return A.coins;
  const [ex, v] = [await get('/exchangeInfo'), await get('/ticker/24hr')]; if (!Array.isArray(ex?.symbols) || !Array.isArray(v)) return A.coins || CORE;
  const ok = new Map(ex.symbols.filter(s => s.status === 'TRADING' && s.contractType === 'PERPETUAL' && s.quoteAsset === 'USDT' && (!s.underlyingType || s.underlyingType === 'COIN') && now - (s.onboardDate || 0) > 60 * 864e5).map(s => [s.symbol, s]));
  const bad = new Set([...(skip || []), 'USDC', 'FDUSD', 'TUSD', 'USD1', 'BTCDOM', 'PAXG', 'XAUT']);
  const alts = v.filter(x => ok.has(x.symbol)).sort((a, b) => b.quoteVolume - a.quoteVolume).map(x => x.symbol.slice(0, -4)).filter(c => !CORE.includes(c) && !bad.has(c)).slice(0, ALTS);
  A.coins = [...CORE.filter(c => ok.has(c + 'USDT')), ...alts]; A.coinsAt = now;
  A.ticks = Object.fromEntries(A.coins.map(c => [c, +(ok.get(c + 'USDT').filters || []).find(f => f.filterType === 'PRICE_FILTER')?.tickSize || 0]));
  for (const k in A.sets) if (!A.coins.includes(k.slice(0, -1))) delete A.sets[k]; for (const k in A.last) if (!A.coins.includes(k)) delete A.last[k];
  return A.coins;
}
export async function scan(A, { t, get, skip = [], clock = Date.now, conc = 5 }) {
  const coins = await universe(A, get, skip, clock()), hr = Math.floor(t / H1), out = { ok: 0, bad: 0, opened: [], closed: [] };
  const kl = async (c, tf, n) => { const k = await get(`/klines?symbol=${encodeURIComponent(c + 'USDT')}&interval=${tf}&limit=${n + 1}`); return Array.isArray(k) ? num(k).filter(b => b[6] < t).slice(-n) : null; };
  for (const x of A.tr.filter(x => !x.end)) {
    const k = await get(`/klines?symbol=${encodeURIComponent(x.c + 'USDT')}&interval=15m&startTime=${x.t}&limit=400`); if (Array.isArray(k) && settle(A, x, num(k).filter(b => b[6] < t), clock())) out.closed.push(x); }
  if (!A.on) { out.ok = 1; return out; }                                     // off: open ones are still counted to the end, nothing new
  const sig = [], one = async c => {
    let x = CTX.get(c); if (x?.hr !== hr) { const [k1h, k2h, k4h, k1d] = await Promise.all([kl(c, '1h', 260), kl(c, '2h', 200), kl(c, '4h', 260), kl(c, '1d', 100)]);
      x = k1h?.length >= 60 && k2h?.length && k4h?.length && k1d?.length >= 30 && k1h.at(-1)[6] + 1 === hr * H1 ? { hr, v: context({ k1h, k2h, k4h, k1d }) } : null; if (x) CTX.set(c, x); }
    const k = await kl(c, '15m', 130); if (!(k?.length >= 90) || k.at(-1)[6] + 1 !== t) { out.bad++; return; }
    sig.push(...tick(A, c, k, x?.v || null, t, A.ticks?.[c] || 0)); x ? out.ok++ : out.bad++;
  };
  for (let i = 0; i < coins.length; i += conc) await Promise.all(coins.slice(i, i + conc).map(one));
  for (const g of sig.sort((a, b) => coins.indexOf(a.c) - coins.indexOf(b.c))) { const p = await get(`/ticker/price?symbol=${encodeURIComponent(g.c + 'USDT')}`), z = enter(A, g, +p?.price, clock()); if (z) out.opened.push(z); }
  const old = A.tr.filter(x => x.end); if (old.length > 1500) { const cut = new Set(old.slice(0, old.length - 1500)); A.tr = A.tr.filter(x => !cut.has(x)); }
  return out;
}

// ---------- the report ----------
const sg = (v, n = 1) => (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(n) + 'R', avg = a => a.reduce((s, t) => s + t.R, 0) / a.length;
export function summary(A) {
  const f = a => a.length ? { n: a.length, win: a.filter(t => t.R > 0).length / a.length, avg: avg(a), sum: a.reduce((s, t) => s + t.R, 0) } : null, e = A.tr.filter(t => t.end);
  return { tk: f(e.filter(t => t.tk)), core: f(e.filter(t => t.core)), alt: f(e.filter(t => !t.core)), open: A.tr.filter(t => t.tk && !t.end), dd: A.pk > 0 ? (A.pk - A.eq) / A.pk : 0 };
}
export function report(A, now, esc = x => x) {
  const s = summary(A), nm = t => `${esc(t.c)} ${t.side === 'L' ? 'лонг' : 'шорт'}`, td = A.tr.filter(t => t.tk && t.end && dayOf(t.end) === dayOf(now)), nw = A.tr.filter(t => t.tk && dayOf(t.t) === dayOf(now)).length;
  const how = t => t.res === 'SL' ? 'SL' : t.res === 'TIME' ? 'истече по 72 ч' : t.res === 'LAD1' ? 'TP1, па влез' : `скалило ${t.res.slice(3)}`, b = blocked(A, now);
  let x = `🤖 <b>АВТО · ХАРТИЈА</b> ${A.on ? '' : '⏹ ИСКЛУЧЕНО '}· ${dayOf(now).slice(8)}.${dayOf(now).slice(5, 7)}\n`;
  x += td.length ? `Денес ${td.length === 1 ? '1 завршен' : td.length + ' завршени'}, <b>${sg(td.reduce((a, t) => a + t.R, 0))}</b>\n` + td.map(t => `• ${nm(t)} ${sg(t.R)} (${how(t)})`).join('\n') : `Денес нема завршени${nw ? `, отворени нови: ${nw}` : ''}.`;
  if (s.open.length) x += '\n\nОтворени:\n' + s.open.map(t => `• ${nm(t)} од ${t.e}, SL ${t.n === 1 ? 'на влез' : t.stop || t.sl}${t.n > 1 ? ` 🪜 ${t.n}` : ''}`).join('\n');
  x += s.tk ? `\n\n<b>${s.tk.n < GOAL ? `${s.tk.n}/${GOAL}` : `${s.tk.n} завршени`}</b> · просек <b>${sg(s.tk.avg, 2)}</b> · добивка ${(s.tk.win * 100).toFixed(0)}% · сметка ${A.eq0.toFixed(1)} → ${A.eq.toFixed(1)} USDT (хартија)` : `\n\n0/${GOAL} завршени`;
  if (A.pot > 0) x += `\n💰 На страна за Earn: ${A.pot.toFixed(2)} USDT (хартија)`;
  if (s.dd >= DD) x += `\n⚠ Пад од врвот ${(s.dd * 100).toFixed(0)}%. Вистински режим сега ќе беше изгасен.`; if (b) x += `\n⏸ Нема нови влезови: ${b}.`;
  if (s.core && s.tk && s.core.n > s.tk.n) x += `\nСите сигнали на 10-те коини: ${s.core.n} · ${sg(s.core.avg, 2)}`; if (s.alt) x += `\nАлтови, само мерење: ${s.alt.n} · ${sg(s.alt.avg, 2)}`;
  if (s.tk && s.tk.n >= GOAL) x += s.tk.avg > 0 ? `\n\n✅ ${GOAL}+ трејдови со просек над 0R. Кажи му на Claude да го погледнеме чекор 2.` : `\n\n❌ ${GOAL}+ трејдови, просекот не е над 0R. Не оди на вистински пари.`;
  return x + '\nСо провизии, без funding.';
}
