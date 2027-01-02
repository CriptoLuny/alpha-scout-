// 📐 ПЛАНЕР (2026-12-24): SL / TP / entry from 15m + 1h + 4h + 1d levels, context checks, and forward tracking of its own
// proposals (/planstats). Pure functions, no I/O. Klines = Binance arrays, oldest first, CLOSED bars only.
// The weights and thresholds are hand-set, not fitted: only /planstats can tell whether the grades mean anything.
import { roundTick, sizeFor } from './guard.mjs';

export const MIN_R1 = 1.5, PUMP = 1.5;
const H = k => +k[2], Lo = k => +k[3], C = k => +k[4];
export function atr(k, n = 14) { let s = 0, m = 0; for (let i = Math.max(1, k.length - n); i < k.length; i++) { s += Math.max(H(k[i]) - Lo(k[i]), Math.abs(H(k[i]) - C(k[i - 1])), Math.abs(Lo(k[i]) - C(k[i - 1]))); m++; } return m ? s / m : 0; }
export function sma(k, n, back = 0) { const e = k.length - back; if (e < n) return null; let s = 0; for (let i = e - n; i < e; i++) s += C(k[i]); return s / n; }
function pivots(k, w, last) {
  const o = []; for (let i = Math.max(w, k.length - last); i < k.length - w; i++) {
    let hi = true, lo = true; for (let j = i - w; j <= i + w; j++) if (j !== i) { if (H(k[j]) > H(k[i])) hi = false; if (Lo(k[j]) < Lo(k[i])) lo = false; }
    if (hi) o.push({ p: H(k[i]), top: true }); if (lo) o.push({ p: Lo(k[i]), top: false }); }
  return o;
}
// ---------- levels: swings of every TF + Fibonacci of the last big 4h leg + MA200, merged into zones ----------
// tf = the timeframe the user picked for the entry (29.12). kb = its bars. Its own swings then count as real levels, its ATR is the noise, its trend is read one and two steps higher.
export const TF = { '5m': ['15m', '1h'], '15m': ['1h', '4h'], '30m': ['1h', '4h'], '1h': ['4h', '1d'], '4h': ['4h', '1d'] };
export const day24 = k15 => { const z = k15.slice(-96); return Math.max(...z.map(H)) / Math.min(...z.map(Lo)) - 1; };
// lab.mjs on the server, 29.12: 200 coins, 180 days, 276,860 trades by one swing rule. No timeframe beats a random entry; the short ones lose more, to costs.
// Average R by the move of the day: under 10% 15m -0.18, 30m -0.12, 1h -0.10, 4h -0.08. The only clear plus: 20-40% on 4h, +0.14 (864). One cell of many, so a hint.
export const tfHint = r => r >= 0.2 && r < 0.4 ? '4h' : '1h';
export function levels({ k15, k1h, k2h, k4h, k1d, tf, kb }) {
  const raw = [], add = (p, w, tag) => { if (p > 0) raw.push({ p, w, tag }); };
  const sw = (k, w, last, wt, tf) => { if (k?.length > 2 * w + 5) for (const x of pivots(k, w, last)) add(x.p, wt, tf + (x.top ? ' врв' : ' дно')); };
  if (tf && tf !== '1h' && tf !== '4h' && kb) sw(kb, 3, 96, 2, tf); if (tf !== '15m') sw(k15, 3, 96, 1, '15m'); sw(k1h, 3, 168, 2, '1h'); sw(k2h, 3, 180, 2.5, '2h'); sw(k4h, 3, 180, 3, '4h'); sw(k1d, 2, 90, 4, '1d');
  if (k4h?.length >= 30) {                                             // the leg between the highest and the lowest point of 7 days
    const z = k4h.slice(-42); let hi = 0, lo = 0; z.forEach((b, i) => { if (H(b) > H(z[hi])) hi = i; if (Lo(b) < Lo(z[lo])) lo = i; });
    const a = H(z[hi]), b = Lo(z[lo]), up = lo < hi;
    if (a / b > 1.05) for (const f of [0.236, 0.382, 0.5, 0.618, 0.786]) add(up ? a - (a - b) * f : b + (a - b) * f, f === 0.236 || f === 0.786 ? 1 : 1.5, 'Fib ' + String(f).slice(1));
  }
  add(sma(k1h || [], 200), 1.5, '1h MA200'); add(sma(k4h || [], 200), 2, '4h MA200');
  const A = atr(k1h?.length > 15 ? k1h : k15), tol = A * 0.35; raw.sort((x, y) => x.p - y.p);
  const out = []; for (const x of raw) { const z = out.at(-1);
    if (z && x.p - z.hi <= tol && x.p - z.lo <= A * 1.2) { z.hi = x.p; z.items.push(x); } else out.push({ lo: x.p, hi: x.p, items: [x] }); }
  // repeated touches of one TF add half, a zone with several TFs is stronger than many small swings
  return out.map(z => { const by = {}; for (const i of z.items) { const t = i.tag.split(' ')[0] + (i.tag.includes('MA') ? 'm' : ''); (by[t] ||= []).push(i.w); }
    const w = Object.values(by).reduce((s, a) => s + a[0] + Math.min(a.length - 1, 3) * a[0] * 0.5, 0);
    const tags = [...new Set(z.items.sort((x, y) => y.w - x.w).map(i => i.tag))].slice(0, 2); return { lo: z.lo, hi: z.hi, w, tags }; });
}
export const STRONG = 3;

// ---------- one plan for one entry ----------
// px = current price, for an OPEN position and for a limit behind the price (a pullback): the stop is behind it and the targets in front of it.
// A pullback target under the current price made no sense: the order is cancelled when the price reaches TP1 unfilled, so at once (EGLD 24.12).
export function build({ side, entry, lv, k15, tick = 0, R = 0, board = null, px = 0, stop = 0 }) {
  const L = side === 'L', d = L ? 1 : -1, a = atr(k15); if (!(entry > 0) || !(a > 0)) return null;
  const near = z => L ? z.lo : z.hi, far = z => L ? z.hi : z.lo;       // near = the edge met first when price moves in the trade direction
  // SL behind the nearest zone of weight >= 2 that leaves room for noise; a stop tighter than 1.5 ATR15 is a coin flip
  const min = Math.max(1.5 * a, entry * 0.008);
  const under = lv.filter(z => z.w >= 2 && (entry - near(z)) * d + 0.3 * a >= min && (entry - far(z)) * d > -0.2 * a && (!px || (px - near(z)) * d > 0.4 * a)).sort((x, y) => (near(y) - near(x)) * d);
  let sl = 0, src = '';
  // the weekly board stop only when it is a usable distance away; a far one (EGLD: 1.92 for an entry at 2.42) must not hide the near structure
  if (stop) { sl = stop; src = 'зад допирот'; }                         // auto.mjs brings its own stop
  else if (board && (entry - board.sl) * d > 0 && (entry - board.sl) * d / entry <= 0.08 && (!px || (px - board.sl) * d > 0)) { sl = board.sl; src = 'табла'; }
  else if (under[0]) { sl = near(under[0]) - d * 0.3 * a; src = (L ? 'под ' : 'над ') + under[0].tags.join(' + '); }
  else return null;
  sl = roundTick(sl, tick); const risk = Math.abs(entry - sl); if (!(risk > 0) || risk / entry > 0.12) return null;
  const rr = p => (p - entry) * d / risk, from = px || entry, ahd = p => (p - from) * d / risk;      // rr = from the entry, ahd = still to go
  // TP1 just in front of the first strong zone, whatever the R is: that is where the price has to prove itself.
  // Nothing strong within 3R: the first lighter zone from 1.5R on, else 2.5R. TP2 = the next zone, at most 6R away.
  const ahead = lv.filter(z => (near(z) - from) * d > 0.5 * a).sort((x, y) => (near(x) - near(y)) * d), front = z => near(z) - d * 0.15 * a, bt = (board?.t || []).filter(t => ahd(t) > 0.5);
  let w1 = ahead.find(z => z.w >= STRONG); if (w1 && ahd(front(w1)) > 3) w1 = null;
  w1 ||= ahead.find(z => z.w >= 1.5 && ahd(front(z)) >= 1.5 && ahd(front(z)) <= 3);
  let tp1 = w1 ? front(w1) : bt[0] || from + d * 2.5 * risk;
  const w2 = ahead.find(z => z.w >= 1.5 && ahd(front(z)) >= ahd(tp1) + 0.8 && ahd(front(z)) <= Math.max(6, ahd(tp1) + 1.5));
  let tp2 = w2 ? front(w2) : bt.find(t => ahd(t) > ahd(tp1) + 0.8) || from + d * (ahd(tp1) + 2) * risk;
  tp1 = roundTick(tp1, tick); tp2 = roundTick(tp2, tick);
  // the ladder's rungs after TP2: the next zone when it is near, else one step of TP1..TP2, so the stop never lags far behind
  const more = [], st = Math.abs(tp2 - tp1) / risk; for (let i = 0, l = tp2; i < 4 && tp2 > 0 && st > 0; i++) {
    const z = ahead.find(z => z.w >= 1.5 && ahd(front(z)) >= ahd(l) + Math.min(0.8, st) && ahd(front(z)) <= ahd(l) + 1.5 * st);
    l = roundTick(z ? front(z) : l + d * st * risk, tick); if (!(l > 0) || (l - (more.at(-1) || tp2)) * d <= 0) break; more.push(l); }
  return { entry, sl, src, pct: risk / entry * 100, tp1, tp2: tp2 > 0 ? tp2 : 0, more, r1: rr(tp1), r2: rr(tp2), wall1: w1 ? w1.tags.join(' + ') : '', wall2: w2 ? w2.tags.join(' + ') : '', size: R > 0 ? sizeFor(entry, sl, R) : null };
}

// ---------- does the coin follow BTC? Pearson of the % changes of the closed 1h bars, the last 150, matched by opening time ----------
export const BTC_FREE = 0.4;
export function btcCorr(k, b, n = 150) {
  if (!(k?.length > 1) || !(b?.length > 1)) return null; const m = new Map(b.map(x => [+x[0], C(x)])), X = [], Y = [];
  const z = k.slice(-n); for (let i = 1; i < z.length; i++) { const b0 = m.get(+z[i - 1][0]), b1 = m.get(+z[i][0]), c0 = C(z[i - 1]); if (b0 > 0 && b1 > 0 && c0 > 0) { X.push(C(z[i]) / c0 - 1); Y.push(b1 / b0 - 1); } }
  const N = X.length; if (N < 50) return null; const mx = X.reduce((s, v) => s + v, 0) / N, my = Y.reduce((s, v) => s + v, 0) / N;
  let xy = 0, xx = 0, yy = 0; for (let i = 0; i < N; i++) { const p = X[i] - mx, q = Y[i] - my; xy += p * q; xx += p * p; yy += q * q; } return xx > 0 && yy > 0 ? xy / Math.sqrt(xx * yy) : null;
}

// ---------- context: + for, - against, 0 neutral. No data = no check, never a silent plus. ----------
export function context({ side, k15, k1h, k4h, k1d, btc1h, oi, fr, frH = 8, opp, c15, tf }) {
  const d = side === 'L' ? 1 : -1, out = [], put = (v, t) => out.push({ v, t });
  const trend = (k, n) => { const m = sma(k, n), p = sma(k, n, 5); if (m == null || p == null) return null; const x = C(k.at(-1)); return x > m && m >= p ? 1 : x < m && m <= p ? -1 : 0; };
  const T = (k, n, name) => { const t = k ? trend(k, n) : null; if (t != null) put(t * d, `${name} ${t > 0 ? '↑' : t < 0 ? '↓' : '→'}`); };
  const K = { '15m': k15, '1h': k1h, '4h': k4h, '1d': k1d }; for (const n of TF[tf] || ['1h', '4h']) T(K[n], 25, n);
  // 2027-01-02 (his wish): BTC is counted and shown only for a coin that follows it. Same measure and line as 🔗 / 🆓 BTC in the scanner. Not measurable = not shown.
  if (btc1h && btcCorr(k1h, btc1h) >= BTC_FREE) T(btc1h, 25, 'BTC 1h');
  if (oi?.length >= 25) {                                              // 15m points, coins: 6h change read together with the price
    const o = (oi.at(-1) / oi.at(-25) - 1) * 100, p = (C(k15.at(-1)) / C(k15.at(-25)) - 1) * 100 * d;
    put(o >= 2 && p > 0 ? 1 : o >= 2 && p < 0 ? -1 : o <= -3 && p > 0 ? -1 : 0, `OI 6h ${o >= 0 ? '+' : ''}${o.toFixed(1)}%`); }
  const z = k15.slice(-8), v = z.reduce((s, b) => s + +b[5], 0), tb = z.reduce((s, b) => s + +b[9], 0);
  if (v > 0 && z.every(b => b[9] != null)) { const q = tb / v * 100, x = (q - 50) * d; put(x >= 2 ? 1 : x <= -2 ? -1 : 0, `taker купува ${q.toFixed(0)}%`); }
  if (fr != null) { const h = fr * 100 / frH * d; put(h >= 0.01 ? -1 : h <= -0.01 ? 1 : 0, `FR ${(fr * 100).toFixed(3)}%/${frH}h`); }
  const m = sma(k15, 25), a = atr(k15); if (m && a > 0) { const x = (C(k15.at(-1)) - m) * d / a; if (x >= 3) put(-1, `прегреано (${x.toFixed(1)} ATR)`); }
  if (c15) put(2, 'CLEAN15 ✅'); if (opp) put(-2, 'спротивен сигнал');
  // half the price (or more) already made in 24h: no new entry in that direction, also not as a limit (MAGMA +99%, 27.12)
  if (k15.length >= 97) { const q = C(k15.at(-1)) / C(k15.at(-97)), up = d > 0 ? q : 1 / q; if (up >= PUMP) out.push({ v: -2, t: `веќе ${d > 0 ? '+' : ''}${((q - 1) * 100).toFixed(0)}% за 24h`, pump: true }); }
  return out;
}

// ---------- the answer ----------
// ask = entry typed by the user or of an open position (fixed: true). Without it: the current price, plus a better limit if there is one.
export function smartPlan(x) {
  const { side, px, ask = 0, fixed = false, tick = 0, R = 0, board = null, tf = '' } = x, k15 = tf && x.kb ? x.kb : x.k15;      // k15 = the bars of the entry timeframe
  if (!(k15?.length >= 40) || !(px > 0)) return null;
  const L = side === 'L', d = L ? 1 : -1, lv = levels(x), a = atr(k15), ctx = context(x), sum = ctx.reduce((s, c) => s + c.v, 0);
  const mk = e => build({ side, entry: e, lv, k15, tick, R, board, px: fixed || (px - e) * d > 0 ? px : 0 }), now = mk(ask || roundTick(px, tick) || px);
  const against = ctx.filter(c => c.v < 0).length, pump = !fixed && ctx.some(c => c.pump); let better = null;
  if (!fixed && !pump && sum >= 0 && against <= 1) {                             // not against the context; the front edge of a strong zone behind the price, at most 4 ATR1h away
    const reach = tf ? 8 * a : 4 * atr(x.k1h?.length > 15 ? x.k1h : k15), ref = ask || px;
    for (const z of lv.filter(z => z.w >= STRONG && (ref - (L ? z.hi : z.lo)) * d > 0.4 * a && (ref - (L ? z.hi : z.lo)) * d <= reach).sort((p, q) => ((L ? q.hi : q.lo) - (L ? p.hi : p.lo)) * d).slice(0, 3)) {
      const b = mk(roundTick((L ? z.hi : z.lo) + d * 0.1 * a, tick)); if (b && b.r1 >= 2 && (!now || b.r1 >= now.r1 + 0.4)) { better = { ...b, zone: z.tags.join(' + ') }; break; } }
  }
  const grade = !now ? 'NO' : pump ? 'WAIT' : now.r1 >= MIN_R1 && sum >= 2 && against <= 1 ? 'GO' : now.r1 >= MIN_R1 && sum >= 0 ? 'OK' : 'WAIT';
  return { now, better, ctx, sum, grade, against };
}

// ---------- 🔻 short after a broken pump (29.12, asked for BANK and PLAY) ----------
// A leg up of 12%+ on 15m / 30m / 1h that gave back 38.2%: a limit short at 0.618 of the bounce, the stop over the top. Against the trend on purpose, so the
// context is not asked. This function on 10 large coins 2025-26, one trade per top, after costs: 15m +0.40R (322), 30m +0.17R (647), 1h +0.19R (780), both years positive;
// NOT CONFIRMED the same day on 200 coins (lab.mjs, 1,300-1,650 trades per timeframe): 15m -0.01R, 30m -0.03R, 1h -0.07R. So TURN_ON is false: no plan, no button.
export const TURN_ON = false;
export const TURN = 0.12;
export function turnPlan({ kb, tf, px, tick = 0, R = 0 }) {
  if (!(kb?.length >= 60) || !(px > 0) || tf === '5m') return null; const k = kb, n = k.length, a = atr(k); if (!(a > 0)) return null;
  let hi = Math.max(0, n - 48); for (let i = hi; i < n; i++) if (H(k[i]) >= H(k[hi])) hi = i; if (hi >= n - 1) return null;
  let lo = Infinity; for (let i = Math.max(0, hi - 96); i <= hi; i++) lo = Math.min(lo, Lo(k[i])); let back = Infinity; for (let i = hi; i < n; i++) back = Math.min(back, Lo(k[i]));
  const top = H(k[hi]), leg = top - lo, w = top - back; if (top / lo - 1 < TURN || leg < 3 * a || w < 0.382 * leg || back < lo || px >= top || px < back) return null;
  const lim = back + 0.618 * w, entry = roundTick(Math.max(px, lim), tick), sl = roundTick(top + 0.25 * a, tick), risk = sl - entry, tp1 = roundTick(back, tick), tp2 = roundTick(back - 0.5 * w, tick);
  if (!(risk > 0) || risk / entry > 0.12 || !(tp2 > 0)) return null; const rr = p => (entry - p) / risk; if (rr(tp1) < 0.8) return null;
  return { entry, sl, src: 'над врвот на пумпата', pct: risk / entry * 100, tp1, tp2, more: [], r1: rr(tp1), r2: rr(tp2), wall1: 'дното по падот', wall2: '', size: R > 0 ? sizeFor(entry, sl, R) : null, leg: top / lo - 1, tf, turn: true };
}

// ---------- "not now" is half an answer: what would make it a trade ----------
// The same side after a 1h close beyond the wall in front of the price. A condition to wait for, never an order: the bot has no stop entries.
// FAR = how far the condition may be from the price, by the timeframe of the plan. Without it: CLO 30.12, a 15m long at 0.0686 told to wait for 0.0936, +36%, at 0.618 of the
// whole fall. After a pump the 1h ATR is so big that 6 of them reach anything. Such a level is said, but it is no plan and nobody waits for it. Hand-set.
export const FAR = { '5m': 0.04, '15m': 0.08, '30m': 0.1, '1h': 0.15, '4h': 0.25 };
export function breakPlan(x) {
  const { side, px, tick = 0, R = 0 } = x, k15 = x.tf && x.kb ? x.kb : x.k15; if (!(k15?.length >= 40) || !(px > 0)) return null;
  const L = side === 'L', d = L ? 1 : -1, lv = levels(x), a = atr(k15), reach = 6 * atr(x.k1h?.length > 15 ? x.k1h : k15), far = z => L ? z.hi : z.lo;
  for (const z of lv.filter(z => z.w >= STRONG && (far(z) - px) * d > 0.3 * a && (far(z) - px) * d <= reach).sort((p, q) => (far(p) - far(q)) * d).slice(0, 3)) {
    const trig = roundTick(far(z), tick), b = build({ side, entry: roundTick(far(z) + d * 0.25 * a, tick), lv, k15, tick, R });
    if (b && b.r1 >= MIN_R1 && (b.entry - trig) * d >= 0 && (trig - b.sl) * d > 0) return { ...b, trig, zone: z.tags.join(' + '), away: (trig - px) * d / px, far: (trig - px) * d / px > (FAR[x.tf] || FAR['1h']) };
  }
  return null;
}
// asked = the plan the user got, x / o = the inputs of his side and of the other one. Only for a plan without a usable entry.
export function suggest(asked, x, o) {
  if (!asked || asked.better || asked.grade === 'GO' || asked.grade === 'OK') return null;
  const r = smartPlan(o), hot = r?.ctx.some(c => c.v < 0 && c.t.startsWith('прегреано'));            // never advise chasing a spike at the market (PLAY 25.12)
  const p = r && (r.better || (!hot && (r.grade === 'GO' || r.grade === 'OK') ? r.now : null));
  const other = p ? { side: o.side, p, limit: p === r.better, grade: p === r.better ? 'LIMIT' : r.grade, r } : null;
  const pump = z => !!z?.ctx.some(c => c.pump);
  const w = pump(asked) ? null : breakPlan(x), ow = other || pump(r) ? null : breakPlan(o), near = b => b && !b.far ? b : null;
  return { other, wait: near(w), otherWait: near(ow), far: w?.far ? { trig: w.trig, away: w.away, tf: x.tf || '' } : null };
}

// ---------- forward test of the proposals ----------
// 50% at TP1, then the stop goes to the entry and the rest runs to TP2. One bar touching both sides counts as the worse one.
export const FILL_H = 12, HOLD_H = 72;
export function resolve(t, k15, now) {
  const d = t.side === 'L' ? 1 : -1, risk = Math.abs(t.e - t.sl), rr = p => (p - t.e) * d / risk; let filled = t.mkt ? t.t : 0, half = false;
  for (const b of k15) {
    if (+b[0] < t.t) continue; const adv = d > 0 ? Lo(b) : H(b), fav = d > 0 ? H(b) : Lo(b);
    let first = false;
    if (!filled) { if (+b[0] > t.t + FILL_H * 3600e3) return { res: 'NOFILL', R: 0 }; if ((adv - t.e) * d <= 0) { filled = +b[0]; first = true; } else continue; }
    if (!half) {
      if ((adv - t.sl) * d <= 0) return { res: 'SL', R: -1 };
      if (!first && (fav - t.tp1) * d >= 0) { half = true; if (!(t.tp2 > 0)) return { res: 'TP1', R: rr(t.tp1) }; if ((fav - t.tp2) * d >= 0) return { res: 'TP2', R: (rr(t.tp1) + rr(t.tp2)) / 2 }; continue; }
    } else { if ((adv - t.e) * d <= 0) return { res: 'TP1', R: rr(t.tp1) / 2 }; if ((fav - t.tp2) * d >= 0) return { res: 'TP2', R: (rr(t.tp1) + rr(t.tp2)) / 2 }; }
    if (+b[0] - filled >= HOLD_H * 3600e3) { const e = rr(C(b)); return { res: 'TIME', R: half ? (rr(t.tp1) + e) / 2 : e }; }
  }
  return !filled && now > t.t + (FILL_H + 1) * 3600e3 ? { res: 'NOFILL', R: 0 } : null;
}
// the same plan with the ladder of trader.mjs: 50% TP1, 25% TP2, the last 25% behind a climbing stop. Worse side first inside a bar.
export function resolveLadder(t, k15, now, open = false) {                    // open = true: also say where a running trade stands
  const d = t.side === 'L' ? 1 : -1, risk = Math.abs(t.e - t.sl), rr = p => (p - t.e) * d / risk; if (!(t.tp2 > 0)) return resolve(t, k15, now);
  const L = [t.tp1, t.tp2, ...(t.more || [])], rung = n => n <= L.length ? L[n - 1] : L.at(-1) + (n - L.length) * (t.tp2 - t.tp1);
  let filled = t.mkt ? t.t : 0, n = 0, got = 0, left = 1;
  for (const b of k15) {
    if (+b[0] < t.t) continue; const adv = d > 0 ? Lo(b) : H(b), fav = d > 0 ? H(b) : Lo(b); let first = false;
    if (!filled) { if (+b[0] > t.t + FILL_H * 3600e3) return { res: 'NOFILL', R: 0 }; if ((adv - t.e) * d <= 0) { filled = +b[0]; first = true; } else continue; }
    const st = n === 0 ? t.sl : n === 1 ? t.e : rung(n - 1); if ((adv - st) * d <= 0) return { res: n ? 'LAD' + n : 'SL', R: got + left * rr(st) };
    if (!first) while (n < 100 && (fav - rung(n + 1)) * d >= 0) { n++; const q = n === 1 ? 0.5 : n === 2 ? 0.25 : 0; got += q * rr(rung(n)); left -= q; }
    if (+b[0] - filled >= HOLD_H * 3600e3) return { res: 'TIME', R: got + left * rr(C(b)) };
  }
  if (open && filled) return { open: true, n, got, left, stop: n === 0 ? t.sl : n === 1 ? t.e : rung(n - 1) };
  return !filled && now > t.t + (FILL_H + 1) * 3600e3 ? { res: 'NOFILL', R: 0 } : null;
}
export function ladderStats(list) {            // only plans where both ways are finished: the same trades, two exits
  const a = list.filter(t => t.res && t.resL && t.res.res !== 'NOFILL'), avg = k => a.reduce((s, t) => s + t[k].R, 0) / a.length; return a.length ? { n: a.length, two: avg('res'), lad: avg('resL') } : null;
}
export function stats(list) {
  const g = {}; for (const t of list) if (t.res && t.res.res !== 'NOFILL') (g[t.g] ||= []).push(t.res);
  const row = a => ({ n: a.length, win: a.filter(x => x.R > 0).length, avg: a.reduce((s, x) => s + x.R, 0) / a.length });
  return { open: list.filter(t => !t.res).length, nofill: list.filter(t => t.res?.res === 'NOFILL').length, all: Object.values(g).flat().length ? row(Object.values(g).flat()) : null, by: Object.fromEntries(Object.entries(g).map(([k, a]) => [k, row(a)])) };
}
