// 📝 НАРАЧКИ СО ПОТВРДА (2026-12-24). The bot prepares one order; NOTHING is sent without the user's tap on ✅ for that order.
// One exception, off until he switches it on in /trade (2026-12-27): SL + TP for a position he opened himself,
// and (2026-12-28) the part above 1R closed at the market. Closing orders only, never an entry.
// What a confirmed ticket covers, and nothing else: entry LIMIT, SL for the whole position, TP1 50% / TP2 rest, SL to the entry after TP1,
// or the ladder (2026-12-25): TP1 50%, TP2 25%, the last 25% has no target, its stop climbs one rung behind the price (never back),
// cancel of an unfilled entry. No averaging, no re-entry, no leverage or margin-mode changes, no transfers.
// Private: state.json + Telegram only. Mode "test" (default) sends the entry only to Binance's order/test, which never reaches the book.
import crypto from 'node:crypto';
import { roundTick } from './guard.mjs';

export const TTL = 120e3, ENTRY_H = 4, MAX_POS = 3, DAY_LOSS_R = 3, MAX_LEV = 4;
const num = v => { const n = +v; return isFinite(n) ? n : 0; };
export const nonce = () => crypto.randomBytes(8).toString('hex');
const dec = step => Math.max(0, Math.ceil(-Math.log10(step) - 1e-9));
export const floorStep = (v, step) => +(Math.floor(v / step + 1e-9) * step).toFixed(dec(step));
export function filtersOf(sym) {               // one symbol of exchangeInfo
  const f = t => (sym?.filters || []).find(x => x.filterType === t) || {};
  if (!sym || sym.status !== 'TRADING') return null;
  const lot = f('LOT_SIZE'), r = { tick: num(f('PRICE_FILTER').tickSize), step: num(lot.stepSize), minQty: num(lot.minQty), minNot: num(f('MIN_NOTIONAL').notional) || 5 };
  return r.tick > 0 && r.step > 0 ? r : null;
}

// ---------- the ticket: everything the user confirms, already rounded to what Binance accepts ----------
// the smallest order Binance takes. When 1R is below it, the minimum itself is used while its loss stays inside the guard limit (PLAY 29.12: 4.5 USDT, minimum 5 = 1.1R)
export const MAX_R = 1.2;
export function sizeQty(e, risk, R, f) {
  const q = floorStep(R / risk, f.step); if (q >= f.minQty && q * e >= f.minNot) return { qty: q, r: q * risk / R };
  const m = floorStep(Math.ceil(Math.max(f.minQty, f.minNot / e) / f.step - 1e-6) * f.step, f.step), r = m * risk / R; return { qty: m, r, up: true, bad: r > MAX_R };
}
export function ticket({ c, side, plan, px, f, R, bal }) {
  const d = side === 'L' ? 1 : -1, err = m => ({ err: m });
  if (!f) return err('коинот не се тргува или нема правила од Binance'); if (!(R > 0) || !(bal > 0)) return err('прво /risk (сметка и %)');
  const e = roundTick(plan.entry, f.tick), sl = roundTick(plan.sl, f.tick), tp1 = roundTick(plan.tp1, f.tick), tp2 = plan.tp2 > 0 ? roundTick(plan.tp2, f.tick) : 0, risk = (e - sl) * d;
  if (!(risk > 0) || (tp1 - e) * d <= 0 || (tp2 && (tp2 - tp1) * d <= 0)) return err('нивоата не се во ред');
  if ((px - sl) * d <= risk * 0.15) return err('цената е веќе кај стопот'); if ((px - tp1) * d >= 0) return err('цената е веќе кај TP1');
  if ((e - px) * d / px > 0.003) return err('влезот е полош од сегашната цена, побарај нов /plan');
  const z = sizeQty(e, risk, R, f), qty = z.qty, not = qty * e;                 // floor: the loss at the stop is not above 1R, except for the minimum order (up to 1.2R)
  if (z.bad) return err(`SL е предалеку за оваа сметка: за 1R треба ${(R / risk * e).toFixed(1)} USDT, а минимумот на Binance е ${not.toFixed(1)} (${z.r.toFixed(1)}R)`);
  if (not > bal * MAX_LEV) return err(`позиција ${not.toFixed(0)} USDT е над ${MAX_LEV}x од сметката, стопот е претесен`);
  let q1 = floorStep(qty / 2, f.step), q2 = floorStep(qty - q1, f.step); if (!tp2 || q1 < f.minQty) { q1 = qty; q2 = 0; }
  // ladder: a quarter stays without a target. Too small to split in three, or no usable rungs = the old 50/50.
  const more = []; let lad = false; const q2l = floorStep(qty / 4, f.step), q3 = floorStep(qty - q1 - q2l, f.step);
  if (q2 && q2l >= f.minQty && q3 >= f.minQty) { lad = true; q2 = q2l; for (const v of plan.more || []) { const p = roundTick(v, f.tick); if ((p - (more.at(-1) || tp2)) * d > 0) more.push(p); } }
  // cx = where a waiting entry is given up: TP2, the move is over without us. TP1 sits ~1% from the price for a pullback limit and killed 42% of them
  // (PLAY 26.12, 31,700 limits replayed: no gain from it). Orders confirmed before 2026-12-26 have no cx and keep their TP1 rule.
  return { c, sym: c + 'USDT', side, e, sl, tp1, cx: tp2 > 0 ? tp2 : tp1, tp2: q2 ? tp2 : 0, qty, q1, q2, ...(lad ? { lad, more, q3 } : {}), step: f.step, tick: f.tick, not, loss: qty * risk, R, r1: (tp1 - e) * d / risk, r2: tp2 ? (tp2 - e) * d / risk : 0 };
}

// rung 1 = TP1, 2 = TP2, then the planned levels, then equal steps of TP1..TP2. The stop of rung n is rung n-1 (n = 1: the entry).
export function rungAt(t, n) { const L = [t.tp1, t.tp2, ...(t.more || [])]; return n <= L.length ? L[n - 1] : roundTick(L.at(-1) + (n - L.length) * (t.tp2 - t.tp1), t.tick); }

// ---------- client: only these calls exist ----------
const CALLS = { 'GET /sapi/v1/account/apiRestrictions': 1, 'GET /fapi/v1/positionSide/dual': 1, 'GET /fapi/v3/positionRisk': 1, 'GET /fapi/v1/openOrders': 1, 'GET /fapi/v1/openAlgoOrders': 1, 'GET /fapi/v1/order': 1,
  'GET /fapi/v1/income': 1, 'GET /fapi/v1/premiumIndex': 1, 'POST /fapi/v1/order': 1, 'POST /fapi/v1/order/test': 1, 'DELETE /fapi/v1/order': 1, 'POST /fapi/v1/algoOrder': 1, 'DELETE /fapi/v1/algoOrder': 1 };
export class BErr extends Error { constructor(m, code, unknown) { super(m); this.code = code; this.unknown = !!unknown; } }   // unknown = the order may or may not exist
export function client(key, secret, fetchFn = fetch) {
  const call = async (method, p, params = {}) => {
    if (!CALLS[method + ' ' + p]) throw new BErr('недозволена наредба');
    const txt = v => typeof v === 'number' && /e/.test(String(v)) ? v.toFixed(12).replace(/0+$/, '') : v;      // 9e-7 -> 0.0000009
    const q = new URLSearchParams({ ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, txt(v)])), recvWindow: 5000, timestamp: Date.now() }).toString(), sig = crypto.createHmac('sha256', secret).update(q).digest('hex');
    let r, j; try { r = await fetchFn(`https://${p.startsWith('/sapi') ? 'api' : 'fapi'}.binance.com${p}?${q}&signature=${sig}`, { method, headers: { 'X-MBX-APIKEY': key }, signal: AbortSignal.timeout(10000) }); j = await r.json(); }
    catch { throw new BErr('Binance не одговори', 0, method !== 'GET'); }        // never the URL: it carries the signature
    if (!r.ok) throw new BErr(`Binance ${j?.code ?? r.status}: ${String(j?.msg || '').slice(0, 140)}`, j?.code, method !== 'GET' && (r.status >= 500 || j?.code === -1007));
    return j;
  };
  return { call,
    async refuse() {
      const a = await call('GET', '/sapi/v1/account/apiRestrictions');
      if (a.enableFutures !== true) return 'клучот нема Enable Futures';
      const bad = Object.keys(a).filter(k => a[k] === true && /^(enable(?!Reading|Futures|FixReadOnly)|permits)/.test(k)); if (bad.length) return 'клучот смее премногу (' + bad.join(', ') + '). Остави само Reading и Futures';
      return a.ipRestrict === true ? null : 'клучот не е заклучен на IP адресата на серверот';
    } };
}

// ---------- order helpers. Every order has our own id, so an unanswered request is looked up and never sent twice. ----------
const ids = t => ({ e: `as${t.id}E`, sl: `as${t.id}S`, be: `as${t.id}B`, t1: `as${t.id}T${t.tpK || ''}`, t2: `as${t.id}U${t.tpK || ''}`, x: `as${t.id}X` });
const closeSide = t => t.side === 'L' ? 'SELL' : 'BUY', openSide = t => t.side === 'L' ? 'BUY' : 'SELL';
const GONE = new Set([-2011, -2013]);
async function find(api, path, q) { try { return await api.call('GET', path, q); } catch (e) { if (GONE.has(e.code)) return null; throw e; } }
const findOrder = (api, t, id) => find(api, '/fapi/v1/order', { symbol: t.sym, origClientOrderId: id });
// open conditional orders only, read from the list: "not there" is then a fact and not a guess about an error code
async function findAlgo(api, t, id) { const a = await api.call('GET', '/fapi/v1/openAlgoOrders', { symbol: t.sym }); if (!Array.isArray(a)) throw new BErr('неочекуван одговор'); return a.find(o => o.clientAlgoId === id) || null; }
async function send(api, path, params, look) {
  try { return await api.call('POST', path, params); }
  catch (e) { if (!e.unknown) throw e; await new Promise(r => setTimeout(r, 1500)); let o = null; try { o = await look(); } catch { /* still unknown: must stay e, never a plain error */ } if (o) return o; throw e; }
}
const algo = (api, t, id, p) => send(api, '/fapi/v1/algoOrder', { algoType: 'CONDITIONAL', symbol: t.sym, side: closeSide(t), clientAlgoId: id, workingType: 'CONTRACT_PRICE', ...p }, () => findAlgo(api, t, id));
// every attempt has its own id: Binance may expire a stop that was placed before the position existed
const slAll = async (api, t) => { t.slK = (t.slK || 0) + 1; const id = ids(t).sl + t.slK; (t.slIds ||= []).push(id); await algo(api, t, id, { type: 'STOP_MARKET', triggerPrice: t.sl, closePosition: 'true' }); };
const del = async (api, id) => { try { await api.call('DELETE', '/fapi/v1/algoOrder', { clientAlgoId: id }); } catch (e) { if (!e.code) throw e; } };
// remove OUR conditional orders (all, or those in `only`) and look again: a forgotten close-all stop could close a later manual trade
async function clean(api, t, only) {
  const mine = async () => { const a = await api.call('GET', '/fapi/v1/openAlgoOrders', { symbol: t.sym }); if (!Array.isArray(a)) throw new BErr('неочекуван одговор'); return a.map(o => String(o.clientAlgoId || '')).filter(x => only ? only.includes(x) : x.startsWith('as' + t.id)); };
  for (const id of await mine()) await del(api, id);
  if ((await mine()).length) throw new BErr('стар налог на ' + t.c + ' не се избриша');
}
const dropSl = (api, t) => clean(api, t, t.slIds || []);
const posOf = async (api, t) => { const a = await api.call('GET', '/fapi/v3/positionRisk', { symbol: t.sym }); return (Array.isArray(a) ? a : []).filter(p => p.symbol === t.sym).reduce((s, p) => s + num(p.positionAmt), 0) * (t.side === 'L' ? 1 : -1); };
const markOf = async (api, t) => num((await api.call('GET', '/fapi/v1/premiumIndex', { symbol: t.sym })).markPrice);

// ---------- 🛡 a stop for a position the user opened himself, on his tap (2026-12-27) ----------
// One STOP_MARKET with closePosition: it can only close. It never replaces, moves or removes an order, and never touches the size.
export async function putStop(api, s) {        // s = { id, c, side, sl }. Returns { err } = nothing was placed, or { loss, qty }. Throws unknown = look at Binance
  const t = { sym: s.c + 'USDT', side: s.side }, d = s.side === 'L' ? 1 : -1, id = guardStopId(s.id);
  if (!(s.sl > 0)) return { err: 'нема цена за SL' };
  const why = await api.refuse(); if (why) return { err: why };
  const dual = await api.call('GET', '/fapi/v1/positionSide/dual'); if (dual.dualSidePosition === true || dual.dualSidePosition === 'true') return { err: 'сметката е во Hedge Mode' };
  const ps = await api.call('GET', '/fapi/v3/positionRisk', { symbol: t.sym }), p = (Array.isArray(ps) ? ps : []).find(p => p.symbol === t.sym && num(p.positionAmt) * d > 0);
  if (!p) return { err: `нема отворена ${s.side === 'L' ? 'лонг' : 'шорт'} позиција` };
  const al = await api.call('GET', '/fapi/v1/openAlgoOrders', { symbol: t.sym }); if (!Array.isArray(al)) return { err: 'неочекуван одговор од Binance' };
  const has = al.find(o => /STOP/.test(o.orderType || '') && !/TAKE/.test(o.orderType || '') && o.side === closeSide(t) && (o.closePosition === true || o.closePosition === 'true'));
  if (has) return { err: `веќе има SL на ${num(has.triggerPrice)}, не го менувам` };
  const px = await markOf(api, t); if (!(px > 0)) return { err: 'нема цена од Binance' };
  if ((px - s.sl) * d <= px * 0.001) return { err: `цената (${px}) е веќе на SL или зад него. Побарај нов /plan ${s.c}` };
  try { await algo(api, t, id, { type: 'STOP_MARKET', triggerPrice: s.sl, closePosition: 'true' }); } catch (e) { if (e.unknown || !e.code) throw e; return { err: e.message }; }
  if (!(await findAlgo(api, t, id))) throw new BErr('Binance го прими налогот, но не го гледам во листата', 0, true);
  const qty = Math.abs(num(p.positionAmt)); return { qty, loss: qty * (num(p.entryPrice) - s.sl) * d };
}

// our own 🛡 stop is taken away once the position is gone: left behind, it could close a later trade on the same coin
export const guardStopId = id => `gd${id}S`;
export async function dropGuardStop(api, id) { if (!/^gd[0-9a-f]+S$/.test(id)) return; await del(api, id); }

// ---------- 🛡 AUTO SL + TP for a position the user opened himself (2026-12-27). Only after he switched it on. ----------
// The position gets the same care as a confirmed trade: SL for all of it, TP1 / TP2, the stop to the entry, the ladder. It never opens, adds, or closes at
// the market by itself here (the cut to 1R is cutTo, decided by the bot file), and never touches an order that is not ours.
export const BE_R = 1.5;
export function adoptTrade({ c, side, plan, f, R, now, from = 0, full = false }) {
  const d = side === 'L' ? 1 : -1, risk = (plan.entry - plan.sl) * d; if (!f || !(risk > 0)) return null;
  // a target closer than 1R is only a wall right in front of the entry: the first one from 1R on is TP1
  const lv = [plan.tp1, plan.tp2, ...(plan.more || [])].filter(v => v > 0 && (v - plan.entry) * d >= risk).map(v => roundTick(v, f.tick)), tp1 = lv[0] || roundTick(plan.entry + d * 2 * risk, f.tick), tp2 = lv[1] || roundTick(tp1 + d * 1.5 * risk, f.tick);
  return { id: nonce(), man: true, c, sym: c + 'USDT', side, e: plan.entry, sl: roundTick(plan.sl, f.tick), tp1, tp2: tp2 > 0 ? tp2 : 0, more: lv.slice(2), step: f.step, tick: f.tick, minQty: f.minQty, R, t: now, from, st: 'ADOPT', ...(full ? { full: true } : {}) };
}
function split(t, q) {                         // 50 / 25 / 25, or 50 / 50 when it is too small for that
  let q1 = t.tp2 ? floorStep(q / 2, t.step) : q, q2 = floorStep(q - q1, t.step); t.lad = false; if (!(q1 >= t.minQty) || !(q2 >= t.minQty)) { q1 = q; q2 = 0; }
  const z = floorStep(q / 4, t.step); if (q2 && z >= t.minQty && floorStep(q - q1 - z, t.step) >= t.minQty) { q2 = z; t.lad = true; }
  t.fill = q; t.q1 = q1; t.q2 = q2;
}
const manPos = async (api, t) => { const a = await api.call('GET', '/fapi/v3/positionRisk', { symbol: t.sym }), d = t.side === 'L' ? 1 : -1, p = (Array.isArray(a) ? a : []).find(p => p.symbol === t.sym && num(p.positionAmt) * d > 0); return p ? { q: Math.abs(num(p.positionAmt)), avg: num(p.entryPrice) } : null; };
async function manTps(api, t, ev) {
  for (const [id, p, q] of [[ids(t).t1, t.tp1, t.q1], [ids(t).t2, t.tp2, t.q2]]) { if (!(q > 0) || t['ok' + id]) continue;
    try { if (!(await findAlgo(api, t, id))) await algo(api, t, id, { type: 'TAKE_PROFIT_MARKET', triggerPrice: p, quantity: q, reduceOnly: 'true' }); }
    catch (e) { if (e.unknown || !e.code || (t.tpN = (t.tpN || 0) + 1) < 3) throw e; t.tpErr = true; ev.push(`⚠ <b>${t.c}</b>: TP ${p} не се стави (${e.message}). Стави го рачно, стопот е активен.`); }
    t['ok' + id] = 1; }
}
async function adopting(api, t, ev) {
  const end = async (out, msg) => { await clean(api, t); t.st = 'DONE'; t.out = out; if (msg) ev.push(msg); };
  const p = await manPos(api, t); if (!p) { if ((t.zero = (t.zero || 0) + 1) >= 3) await end('GONE'); return; } t.zero = 0;
  if (!t.chk) {                                  // once, before the first order
    const why = await api.refuse(); if (why) return end('NOSTOP', `🚨 <b>${t.c}</b>: не можам да ставам SL (${why}). <b>Стави го рачно.</b>`);
    const dual = await api.call('GET', '/fapi/v1/positionSide/dual'); if (String(dual.dualSidePosition) === 'true') return end('NOSTOP', `🚨 <b>${t.c}</b>: сметката е во Hedge Mode, не ставам SL. <b>Стави го рачно.</b>`);
    const al = await api.call('GET', '/fapi/v1/openAlgoOrders', { symbol: t.sym }), oo = await api.call('GET', '/fapi/v1/openOrders', { symbol: t.sym }); if (!Array.isArray(al) || !Array.isArray(oo)) throw new BErr('неочекуван одговор');
    if (al.some(o => o.side === closeSide(t))) return end('OWN', `🛡 <b>${t.c}</b>: веќе имаш свој SL или TP, не менувам ништо.`);
    t.noTp = oo.some(o => o.side === closeSide(t)); t.chk = true; }
  if (!t.slOk) {
    for (const id of t.slIds || []) if (await findAlgo(api, t, id)) t.slOk = true;
    if (!t.slOk) try { await slAll(api, t); t.slOk = true; } catch (e) { if (e.unknown || !e.code || (e.code !== -2021 && (t.slN = (t.slN || 0) + 1) < 3)) throw e; return end('NOSTOP', `🚨 <b>${t.c}</b>: SL ${t.sl} <b>не е</b> ставен (${e.message}). <b>Стави го рачно веднаш.</b>`); } }
  if (!t.fill) { split(t, p.q); t.avg = p.avg; if (t.noTp) { t.q1 = p.q; t.q2 = 0; t.lad = false; } }
  if (!t.noTp) await manTps(api, t, ev);
  t.st = 'OPEN'; t.hello = true;                 // the caller writes the message
}
// he added or closed a part by hand while TP1 still waits: the SL covers everything anyway, the targets get the new size. Seen twice, so not a half-read fill.
async function manSize(api, t, ev) {
  const p = await manPos(api, t); if (!p || Math.abs(p.q - t.fill) < t.step / 2) { t.dif = 0; return false; }
  const has = t.noTp || !!(await findAlgo(api, t, ids(t).t1)); if (!has && p.q < t.fill) return false;       // TP1 is gone and the size is down: that is TP1
  if (t.dif !== p.q) { t.dif = p.q; return true; }
  t.dif = 0; t.avg = p.avg; if (t.noTp || !has) { t.fill = p.q; if (t.noTp) t.q1 = p.q; return true; }
  await clean(api, t, [ids(t).t1, ids(t).t2]); t.tpK = (t.tpK || 0) + 1; t.tpN = 0; split(t, p.q); t.redo = true; await manTps(api, t, ev); t.redo = false;
  ev.push(`🛡 <b>${t.c}</b>: позицијата сега е ${t.fill}. TP се усогласени: ${t.q1} на ${t.tp1}${t.q2 ? `, ${t.q2} на ${t.tp2}` : ''}. SL ${t.sl} важи за целата.`); return true;
}
// +1.5R (in money) before TP1: the stop goes to the entry, the targets stay
async function manEarly(api, t, px, d, ev) {
  const p = await manPos(api, t); if (!p || !(p.q * (px - p.avg) * d >= BE_R * t.R)) return false;
  const be = roundTick(p.avg * (1 + d * 0.0012), t.tick); if (!((px - be) * d > px * 0.001)) return false;
  try { if (!(await findAlgo(api, t, ids(t).be))) await algo(api, t, ids(t).be, { type: 'STOP_MARKET', triggerPrice: be, quantity: floorStep(p.q, t.step), reduceOnly: 'true' }); }
  catch (e) { if (e.unknown || !e.code) throw e; if ((t.beN = (t.beN || 0) + 1) === 3) { t.full = false; ev.push(`⚠ <b>${t.c}</b>: +${BE_R}R, а SL не се качи на влезот (${e.message}). Останува на ${t.sl}.`); } return false; }
  t.avg = p.avg; t.cur = be; t.stQ = t.lastQ = p.q; t.rung = 1; t.early = true; t.beOk = true; await dropSl(api, t);
  ev.push(`🔒 <b>${t.c}</b>: +${BE_R}R. SL е качен на влезот (${be}). TP остануваат.`); return true;
}
// after TP1 the stop has a fixed size (Binance takes one close-all stop only): when he adds, or it fired on a part, the rest gets a stop at the same level
async function manCover(api, t, q, px, d, ev) {
  if (px > 0 && (px - t.cur) * d <= 0) return; const was = t.lastQ || q; if (q <= t.stQ && q >= was) { t.lastQ = q; return; }
  const less = q < t.stQ && t.stQ < 1e14 && t.early;                    // TP1 filled after an early move to the entry: the stop gets the exact rest
  if (less) { if (t.dif !== q) { t.dif = q; return; } } else if (q <= t.stQ) { const a = await api.call('GET', '/fapi/v1/openAlgoOrders', { symbol: t.sym }); if (!Array.isArray(a) || a.some(o => /STOP/.test(o.orderType || '') && !/TAKE/.test(o.orderType || '') && o.side === closeSide(t))) { t.lastQ = q; return; } }
  else if (t.dif !== q) { t.dif = q; return; }
  const id = `as${t.id}C${t.cvK = (t.cvK || 0) + 1}`, old = [...(t.slIds || []), ids(t).be, ...(t.ladIds || [])]; (t.ladIds ||= []).push(id);
  try { await algo(api, t, id, { type: 'STOP_MARKET', triggerPrice: t.cur, quantity: floorStep(q, t.step), reduceOnly: 'true' }); } catch (e) { if (e.unknown || !e.code) throw e; if (t.cvE !== q) { t.cvE = q; ev.push(`⚠ <b>${t.c}</b>: SL за новата големина не се стави (${e.message}). Провери го на Binance.`); } return; }
  t.stQ = q; t.lastQ = q; t.dif = 0; await clean(api, t, old); const tp1 = t.early && !(await findAlgo(api, t, ids(t).t1)); if (tp1) t.early = false; ev.push(tp1 ? `🎯 <b>${t.c}</b>: TP1 е земен. SL за остатокот е на влезот.` : `🛡 <b>${t.c}</b>: SL ${t.cur} сега ги покрива сите ${q}.`);
}
// ✂️ on his tap: closes the part above 1R at the market, reduce-only
// the same id is never sent twice: a retry after a lost answer finds the first order
export async function cutTo(api, s) {          // s = { id, c, side, sl, R, step, minQty }. Returns { err } or { closed, left, r }
  const t = { sym: s.c + 'USDT', side: s.side }, id = `gd${s.id}X`, why = await api.refuse(); if (why) return { err: why };
  const dual = await api.call('GET', '/fapi/v1/positionSide/dual'); if (String(dual.dualSidePosition) === 'true') return { err: 'сметката е во Hedge Mode' };
  const was = await findOrder(api, t, id), p = await manPos(api, t), d = s.side === 'L' ? 1 : -1; if (!p) return { err: 'нема отворена позиција' };
  const risk = (p.avg - s.sl) * d, inR = q => q * risk / s.R; if (was) return { closed: num(was.executedQty), left: p.q, r: inR(p.q) };
  if (!(risk > 0)) return { err: 'SL е веќе зад влезот, нема што да се намалува' };
  const keep = Math.max(floorStep(s.R / risk, s.step), s.minQty), q = floorStep(p.q - keep, s.step); if (!(q >= s.minQty)) return { err: inR(p.q) > 1.2 ? 'позицијата е веќе најмалата што ја дозволува Binance' : 'позицијата е веќе во 1R', done: true };
  try { await send(api, '/fapi/v1/order', { symbol: t.sym, side: closeSide(t), type: 'MARKET', quantity: q, reduceOnly: 'true', newClientOrderId: id }, () => findOrder(api, t, id)); } catch (e) { if (e.unknown || !e.code) throw e; return { err: e.message }; }
  const left = floorStep(p.q - q, s.step); return { closed: q, left, r: inR(left) };
}

// 🔒 a second stop at the entry for a position with his own SL. His stop is not touched; ours is nearer, so it works first
export async function beStop(api, s) {         // s = { id, c, side, step, tick }. Returns { err } or { be, qty }
  const t = { sym: s.c + 'USDT', side: s.side }, id = guardStopId(s.id), d = s.side === 'L' ? 1 : -1, why = await api.refuse(); if (why) return { err: why };
  const dual = await api.call('GET', '/fapi/v1/positionSide/dual'); if (String(dual.dualSidePosition) === 'true') return { err: 'сметката е во Hedge Mode' };
  const p = await manPos(api, t); if (!p) return { err: 'нема отворена позиција' }; const be = roundTick(p.avg * (1 + d * 0.0012), s.tick), ok = { be, qty: p.q };
  if (await findAlgo(api, t, id)) return ok; const px = await markOf(api, t); if (!((px - be) * d > px * 0.001)) return { err: 'цената се врати до влезот' };
  try { await algo(api, t, id, { type: 'STOP_MARKET', triggerPrice: be, quantity: floorStep(p.q, s.step), reduceOnly: 'true' }); } catch (e) { if (e.unknown || !e.code) throw e; return { err: e.message }; }
  return ok;
}
export async function dayPnl(api, dayStart) { const inc = await api.call('GET', '/fapi/v1/income', { startTime: dayStart, limit: 1000 }); if (!Array.isArray(inc)) throw new BErr('неочекуван одговор'); return inc.filter(x => ['REALIZED_PNL', 'COMMISSION', 'FUNDING_FEE'].includes(x.incomeType)).reduce((s, x) => s + num(x.income), 0); }

// ---------- checks at the moment of ✅. Any doubt = nothing is sent. ----------
export async function precheck(api, t, { active, dayStart }) {
  const why = await api.refuse(); if (why) return why;
  const dual = await api.call('GET', '/fapi/v1/positionSide/dual'); if (dual.dualSidePosition === true || dual.dualSidePosition === 'true') return 'сметката е во Hedge Mode, ботот работи само во One-way';
  const all = (await api.call('GET', '/fapi/v3/positionRisk')).filter(p => num(p.positionAmt) !== 0);
  if (all.some(p => p.symbol === t.sym)) return 'веќе имаш позиција на ' + t.c;
  const [oo, al] = await Promise.all([api.call('GET', '/fapi/v1/openOrders', { symbol: t.sym }), api.call('GET', '/fapi/v1/openAlgoOrders', { symbol: t.sym })]);
  if (oo.length || al.length) return `веќе има отворени налози на ${t.c} (${oo.length + al.length}). Откажи ги прво на Binance`;
  const wait = active.filter(x => ['SENDING', 'WAIT'].includes(x.st)).length; if (all.length + wait >= MAX_POS) return `веќе имаш ${all.length + wait} позиции/налози (максимум ${MAX_POS})`;
  const day = await dayPnl(api, dayStart);
  if (day <= -DAY_LOSS_R * t.R) return `денешната загуба е $${(-day).toFixed(2)} (лимит ${DAY_LOSS_R}R). Доста за денес`;
  const px = await markOf(api, t), d = t.side === 'L' ? 1 : -1;
  if (!(px > 0) || (px - t.sl) * d <= Math.abs(t.e - t.sl) * 0.15 || (px - t.tp1) * d >= 0 || (t.e - px) * d / px > 0.003) return 'цената се помести, планот повеќе не важи';
  return null;
}
const entryParams = t => ({ symbol: t.sym, side: openSide(t), type: 'LIMIT', timeInForce: 'GTC', quantity: t.qty, price: t.e, newClientOrderId: ids(t).e });
export const dryRun = (api, t) => api.call('POST', '/fapi/v1/order/test', entryParams(t));
// t.st: SENDING -> WAIT -> OPEN -> DONE. The caller saves the state BEFORE this runs, so a crash in between is reconciled by step().
export async function submit(api, t) {
  t.pre = true; try { await slAll(api, t); } catch (e) { if (e.unknown || !e.code) { await dropSl(api, t).catch(() => {}); throw e; } t.pre = false; t.preErr = e.message; }   // Binance may want a position first
  try { await send(api, '/fapi/v1/order', entryParams(t), () => findOrder(api, t, ids(t).e)); }
  catch (e) { if (!e.unknown) { if (t.pre) await dropSl(api, t).catch(() => {}); t.st = 'DONE'; t.out = 'REJECT'; } throw e; }   // unknown: stays SENDING, step() finds out
  t.st = 'WAIT';
}
async function panic(api, t, why, ev) {        // no stop possible: cancel what is left of the entry, then get out at market, reduce-only
  if (t.man) { if (!t.warn) { t.warn = true; ev.push(`🚨 <b>${t.c}</b>: нема активен SL (${why}), а позицијата е уште отворена. <b>Провери веднаш на Binance.</b>`); } return; }      // his own position is never closed for him
  await api.call('DELETE', '/fapi/v1/order', { symbol: t.sym, origClientOrderId: ids(t).e }).catch(e => { if (!GONE.has(e.code)) throw e; });
  const q = floorStep(await posOf(api, t), t.step); t.panicN = (t.panicN || 0) + 1; const id = ids(t).x + t.panicN;
  if (q > 0) await send(api, '/fapi/v1/order', { symbol: t.sym, side: closeSide(t), type: 'MARKET', quantity: q, reduceOnly: 'true', newClientOrderId: id }, () => findOrder(api, t, id));
  if (!t.panic) ev.push(`🚨 <b>${t.c}</b>: нема активен стоп (${why}). Позицијата ја затворам на пазар. Провери на Binance.`);
  t.st = 'OPEN'; t.panic = true;
}
async function ensureStop(api, t, ev) {
  for (const id of t.slIds || []) if (await findAlgo(api, t, id)) { t.slOk = true; return; }
  try { await slAll(api, t); t.slOk = true; } catch (e) { t.slN = (t.slN || 0) + 1; if (e.code === -2021 || t.slN >= 3) await panic(api, t, e.message, ev); else throw e; }
}
// one pass over one active trade; ev collects messages for Telegram
export async function step(api, t, now, ev) {
  if (t.st === 'ADOPT') return adopting(api, t, ev);
  if (t.st === 'OPEN' && t.redo) { await manTps(api, t, ev); t.redo = false; }                    // a lost answer between the old and the new targets
  const I = ids(t), d = t.side === 'L' ? 1 : -1;
  if (t.st === 'SENDING' || t.st === 'WAIT') {
    const o = await findOrder(api, t, I.e);
    if (!o) { if (now - t.t < 60e3) return; await dropSl(api, t); t.st = 'DONE'; t.out = 'NONE'; ev.push(`✖ <b>${t.c}</b>: нарачката ја нема на Binance, ништо не е отворено.`); return; }
    t.st = 'WAIT'; const ex = num(o.executedQty), live = o.status === 'NEW' || o.status === 'PARTIALLY_FILLED';
    if (ex > 0 && !t.slOk) await ensureStop(api, t, ev); if (t.st !== 'WAIT') return;
    if (live) {
      const px = await markOf(api, t), why = t.cancel ? 'откажана од тебе' : now - t.t > ENTRY_H * 3600e3 ? `${ENTRY_H} часа без исполнување` : px > 0 && (px - (t.cx || t.tp1)) * d >= 0 ? `цената стигна до ${t.cx && t.cx !== t.tp1 ? 'TP2' : 'TP1'} ${t.cx || t.tp1} без влез` : px > 0 && !ex && (px - t.sl) * d <= 0 ? 'цената го помина SL' : '';
      if (why) { t.why = why; try { await api.call('DELETE', '/fapi/v1/order', { symbol: t.sym, origClientOrderId: I.e }); } catch (e) { if (!GONE.has(e.code)) throw e; } }   // the next pass reads the final state
      return;
    }
    if (!ex) { await dropSl(api, t); t.st = 'DONE'; t.out = 'NOFILL'; ev.push(`✖ <b>${t.c}</b>: влезот е откажан${t.why ? ' (' + t.why + ')' : ''}. Нема позиција.`); return; }
    if (!t.slFin) { t.slOk = false; await ensureStop(api, t, ev); if (t.st !== 'WAIT') return; t.slFin = true; }   // a stop may have fired on the first part of the fill
    t.fill = ex; t.avg = num(o.avgPrice) || t.e;                                   // filled (or partly filled and then cancelled)
    if (!t.tpOk) { let q1 = t.q2 ? floorStep(ex / 2, t.step) : ex, q2 = floorStep(ex - q1, t.step); if (!(q1 > 0)) { q1 = ex; q2 = 0; }
      if (t.lad) { const z = floorStep(ex / 4, t.step); if (z > 0 && q2 > z) q2 = z; else t.lad = false; } t.q1 = q1; t.q2 = q2;      // a small partial fill: no ladder
      const tp = async (id, p, q) => { if (!(q > 0) || t['ok' + id]) return; if (!(await findAlgo(api, t, id))) await algo(api, t, id, { type: 'TAKE_PROFIT_MARKET', triggerPrice: p, quantity: q, reduceOnly: 'true' }); t['ok' + id] = 1; };
      try { await tp(I.t1, t.tp1, q1); await tp(I.t2, t.tp2, q2); } catch (e) { if (e.unknown || !e.code || (t.tpN = (t.tpN || 0) + 1) < 3) throw e; ev.push(`⚠ <b>${t.c}</b>: TP не се стави (${e.message}). Стави го рачно, стопот е активен.`); }
      t.tpOk = true; }
    t.st = 'OPEN'; ev.push(`✅ <b>${t.c}</b> ${t.side === 'L' ? 'лонг' : 'шорт'} е отворен: ${t.fill} на ${t.avg}\nSL ${t.sl} · TP1 ${t.tp1}${t.q2 ? ` · TP2 ${t.tp2}` : ''} се внесени.${t.lad ? '\n🪜 Последната четвртина нема TP, стопот ќе се качува по скалила.' : ''}`);
    return;
  }
  if (t.st === 'OPEN') {
    const q = await posOf(api, t);
    if (t.panic && q > 0) return void (await panic(api, t, '', ev));
    // the position list may lag behind a fill: three empty reads in a row before anything is cleaned up
    if (q <= 0 && (t.zero = (t.zero || 0) + 1) < 3) return; if (q > 0) t.zero = 0;
    if (q <= 0) { await clean(api, t);
      const inc = await api.call('GET', '/fapi/v1/income', { symbol: t.sym, startTime: t.from || t.t, limit: 1000 }); t.pnl = inc.filter(x => ['REALIZED_PNL', 'COMMISSION', 'FUNDING_FEE'].includes(x.incomeType)).reduce((s, x) => s + num(x.income), 0);
      t.st = 'DONE'; t.out = 'CLOSED'; t.end = now; ev.push(`🏁 <b>${t.c}</b> затворен: ${t.pnl >= 0 ? '+' : '−'}$${Math.abs(t.pnl).toFixed(2)} (${(t.pnl / t.R).toFixed(1)}R, со провизии)`); return; }
    // price is past the confirmed SL, no stop of ours is open and something is still there (it fired on a part): out, as confirmed.
    // A stop the user moved or removed himself, with the price on the good side, is left alone; the guard reports a missing one.
    const px = await markOf(api, t);
    if (px > 0 && (px - (t.cur || t.sl)) * d <= 0) { const a = await api.call('GET', '/fapi/v1/openAlgoOrders', { symbol: t.sym }); if (Array.isArray(a) && !a.some(o => /STOP/.test(o.orderType || '') && !/TAKE/.test(o.orderType || '') && o.side === closeSide(t))) return void (await panic(api, t, 'цената го помина договорениот SL', ev)); }
    if (t.man && !t.beOk && await manSize(api, t, ev)) return;
    if (t.man && t.full && !t.beOk && q > t.fill - t.q1 * 0.9 && await manEarly(api, t, px, d, ev)) return;
    // TP1 filled -> stop of the rest to the entry. The new stop goes in first, the old one is removed only after that.
    if (t.q2 && !t.beOk && q <= t.fill - t.q1 * 0.9) { const o = await findAlgo(api, t, I.t1);
      if (!o) { try { if (!(await findAlgo(api, t, I.be))) await algo(api, t, I.be, { type: 'STOP_MARKET', triggerPrice: roundTick(t.avg * (1 + d * 0.0012), t.tick), quantity: floorStep(q, t.step), reduceOnly: 'true' }); if (t.man) { t.cur = roundTick(t.avg * (1 + d * 0.0012), t.tick); t.stQ = t.lastQ = q; } await dropSl(api, t); if (t.lad) { t.cur = roundTick(t.avg * (1 + d * 0.0012), t.tick); t.rung = 1; } ev.push(`🎯 <b>${t.c}</b>: TP1 е земен. Стопот на остатокот е на влезот.`); }
        catch (e) { if (e.unknown || !e.code) throw e; ev.push(`🎯 <b>${t.c}</b>: TP1 е земен. Стопот остана на ${t.sl} (${e.message}).`); if (t.man && !t.cur) { t.cur = t.sl; t.stQ = 1e15; } } t.beOk = true; } }
    if (t.man && t.beOk && t.cur) await manCover(api, t, q, px, d, ev);
    if (t.lad && t.beOk) await climb(api, t, q, px, d, ev);
  }
}
// the ladder: TP2 filled, or the price at a later rung -> the stop goes one rung behind. New stop first, the older ones out after it.
async function climb(api, t, q, px, d, ev) {
  const was = t.rung || 1; let n = was;
  if (n < 2 && q <= t.fill - t.q1 - t.q2 * 0.9 && !(await findAlgo(api, t, ids(t).t2))) n = 2;
  for (let m = Math.max(3, n + 1); m < 100 && px > 0 && rungAt(t, m) > 0 && (px - rungAt(t, m)) * d >= 0; m++) n = m;
  if (n <= was) return;
  const lv = rungAt(t, n - 1), id = `as${t.id}L${n}`; t.ladIds ||= []; if (!t.ladIds.includes(id)) t.ladIds.push(id);
  try { if (!(await findAlgo(api, t, id))) await algo(api, t, id, { type: 'STOP_MARKET', triggerPrice: lv, quantity: floorStep(q, t.step), reduceOnly: 'true' }); }
  catch (e) { if (e.unknown || !e.code) throw e; if (t.ladErr !== n) { t.ladErr = n; ev.push(`⚠ <b>${t.c}</b>: стопот не се качи на ${lv} (${e.message}). Останува на ${t.cur || t.sl}, пробувам пак.`); } return; }      // the old stop is still there
  await clean(api, t, [...(t.slIds || []), ids(t).be, ...t.ladIds.filter(x => x !== id)]);
  t.rung = n; t.cur = lv; t.stQ = t.lastQ = q; ev.push(`🪜 <b>${t.c}</b>: ${n === 2 ? 'TP2 е земен' : `цената стигна до скалило ${n} (${rungAt(t, n)})`}. Стопот е качен на ${lv}, следно скалило ${rungAt(t, n + 1)}.`);
}
