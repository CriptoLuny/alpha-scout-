// 🔬 LAB (2026-12-29): which timeframe, and does shorting a broken pump work? Runs beside the bot, once. Public prices only: no Binance key, no orders.
// Result of 29.12.2026: nothing beats a random entry. 5m -0.15..-0.36R, 15m -0.10..-0.19R, 1h about -0.08R, 4h about 0. 20-day breakouts on 3x volume -0.20R (1,182).
// Three parts: 15m bars of 180 days (15m 30m 1h 4h), 5m bars of 45 days (is 5m worth it), daily bars of all coins (the big moves of weeks).
// From .env it reads the Telegram token alone, to send the result. node lab.mjs [days=180] [coins=200]
// node lab.mjs stairs = only the 🪜 question: joining the next step after a pump and a pause
// Result of 30.12 (200 random coins, 180 days, 42,958 entries): no. A breakout after 8 quiet hours: no pump -0.16R, after +15-30% +0.03, +30-50% +0.06, +50-100% +0.19 (186, 90% -0.12..+0.48).
// The first pullback of a pump to Fib 0.236 / 0.382 / 0.5 / 0.618: -0.15..+0.09R, not one range above zero, mostly below a random long. MAGMA holding 0.382 was one case.
// node lab.mjs ind = the 🧪 question: the user's own chart signals, on the bar where they are really known. On 10 large coins 2025-26 (30.12): all of them = random.
import fs from 'node:fs';
const H = 3600e3, Q15 = 900e3, Q5 = 300e3, T15 = [[1, '15m'], [2, '30m'], [4, '1h'], [16, '4h']], T5 = [[1, '5m'], [3, '15m'], [6, '30m'], [12, '1h']], COST = 0.12;      // % both ways, fees + slippage
const sleep = ms => new Promise(r => setTimeout(r, ms));
export function agg(k, m, Q = Q15) { if (m === 1) return k.map((b, i) => [...b, i]); const o = [], M = m * Q; let c = null; k.forEach((b, i) => { const t = Math.floor(b[0] / M) * M; if (!c || c[0] !== t) { if (c) o.push(c); c = [t, b[1], b[2], b[3], b[4], i]; } else { c[2] = Math.max(c[2], b[2]); c[3] = Math.min(c[3], b[3]); c[4] = b[4]; c[5] = i; } }); if (c) o.push(c); return o; }
// a trade on 15m bars, the worse side first inside a bar: 50% at TP1, then the stop to the entry, the rest at TP2
export function run(k, i, d, e, sl, tp1, tp2, fill, hold, mkt = false) {
  const risk = (e - sl) * d, rr = p => (p - e) * d / risk, cost = COST / (risk / e * 100); if (!(risk > 0)) return null; let on = mkt, t0 = i, half = false;
  for (let j = i + 1; j < k.length; j++) { const adv = d > 0 ? k[j][3] : k[j][2], fav = d > 0 ? k[j][2] : k[j][3]; let first = false;
    if (!on) { if (j - i > fill) return null; if ((adv - e) * d > 0) continue; on = true; t0 = j; first = true; }
    if (!half) { if ((adv - sl) * d <= 0) return -1 - cost; if (!first && (fav - tp1) * d >= 0) { if ((fav - tp2) * d >= 0) return (rr(tp1) + rr(tp2)) / 2 - cost; half = true; continue; } }
    else { if ((adv - e) * d <= 0) return rr(tp1) / 2 - cost; if ((fav - tp2) * d >= 0) return (rr(tp1) + rr(tp2)) / 2 - cost; }
    if (j - t0 >= hold) { const x = rr(k[j][4]); return (half ? (rr(tp1) + x) / 2 : x) - cost; } }
  return undefined;                                                                                    // still open at the end of the data
}
// swings of one timeframe. A leg of 3 ATR that gives back 38.2% = the moment. Two answers to it: C = with the leg (0.618 pullback), T = against it (0.618 of the bounce)
export function scan(coin, k, rnd = Math.random, TFS = T15, Q = Q15) {
  const out = [], D = 24 * H / Q; for (const [m, tf] of TFS) { const b = agg(k, m, Q), n = b.length; if (n < 60) continue; let dir = 1, A = b[0][3], X = b[0][2], xi = 0, back = b[0][2], a = 0;
    for (let i = 1; i < n; i++) { const p = b[i], tr = Math.max(p[2] - p[3], Math.abs(p[2] - b[i - 1][4]), Math.abs(p[3] - b[i - 1][4])); a = i < 15 ? a + tr / 14 : (a * 13 + tr) / 14;
      const hi = dir > 0 ? p[2] : p[3], lo = dir > 0 ? p[3] : p[2];                                    // hi = the side of the leg
      if ((hi - X) * dir >= 0) { X = hi; xi = i; back = p[4]; continue; } back = dir > 0 ? Math.min(back, lo) : Math.max(back, lo); const leg = (X - A) * dir;
      if ((A - back) * dir > 0 && leg < 3 * a) { const o = A; dir = -dir; A = X; X = back; xi = i; back = p[4]; continue; }
      if (leg < 3 * a || (X - p[4]) * dir < 0.382 * leg) continue;
      const w = (X - back) * dir, q = p[5], px = p[4], buf = 0.25 * a, day = k.slice(Math.max(0, q - D + 1), q + 1), dh = Math.max(...day.map(z => z[2])), dl = Math.min(...day.map(z => z[3])), rng = dh / dl - 1, big = dir > 0 ? X / A - 1 : A / X - 1;
      if (i >= 40 && q > D && w > 0) for (const s of ['C', 'T']) { const d = s === 'C' ? dir : -dir, lim = s === 'C' ? X - dir * 0.618 * leg : back + dir * 0.618 * w, e = (px - lim) * d < 0 ? px : lim, sl = s === 'C' ? A - dir * buf : X + dir * buf, risk = (e - sl) * d; if (!(risk > 0)) continue;
        const t1 = s === 'C' ? X : back, t2 = s === 'C' ? X + dir * 0.5 * leg : back - dir * 0.5 * w; if ((t1 - e) * d < 0.8 * risk) continue;
        const r = run(k, q, d, e, sl, t1, t2, 24 * m, 200 * m); if (r == null) continue;
        const j = 96 + Math.floor(rnd() * Math.max(1, k.length - 400)), f = k[j]?.[4], x = risk / e, r1 = (t1 - e) * d / risk, r2 = (t2 - e) * d / risk, z = f ? run(k, j, d, f, f * (1 - d * x), f * (1 + d * r1 * x), f * (1 + d * r2 * x), 0, 200 * m, true) : null;      // the same trade at a random moment
        out.push([coin, k[q][0], tf, s, d > 0 ? 'L' : 'S', rng, big, x, r, z ?? null]); }
      dir = -dir; A = X; X = back; xi = i; back = p[4]; } }
  return out;
}
const blockCI = (x, rnd) => { const g = new Map(); for (const r of x) { const b = Math.floor(r[1] / (72 * H)); g.has(b) ? g.get(b).push(r[8]) : g.set(b, [r[8]]); } const K = [...g.values()], v = []; for (let q = 0; q < 600; q++) { let s = 0, n = 0; for (let i = 0; i < K.length; i++) { const z = K[Math.floor(rnd() * K.length)]; for (const y of z) s += y; n += z.length; } v.push(s / n); } v.sort((a, b) => a - b); return [v[30], v[569], K.length]; };
const avg = a => a.reduce((s, x) => s + x, 0) / a.length, sg = v => (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(2);
const RB = [[0, .1, 'под 10%'], [.1, .2, '10–20%'], [.2, .4, '20–40%'], [.4, 99, 'над 40%']];
export function report(ev, info, TFS = T15) {
  let sd = 7; const rnd = () => (sd = sd * 16807 % 2147483647) / 2147483647, L = [`🔬 ПРОВЕРКА НА TF · ${info}`, 'R просек по трејд, со провизии. Во заграда: случаен влез · 90% опсег · број'];
  const row = (n, x) => { if (x.length < 30) return `${n}: малку (${x.length})`; const c = blockCI(x, rnd), z = x.map(r => r[9]).filter(v => v != null); return `${n}: ${sg(avg(x.map(r => r[8])))} (${sg(avg(z))} · ${sg(c[0])}..${sg(c[1])} · ${x.length}/${c[2]})`; };
  for (const [s, t] of [['C', 'СО ТРЕНДОТ (на враќање)'], ['T', 'ПРОТИВ (скршен потег)']]) for (const sd2 of ['L', 'S']) { L.push('', `■ ${t} · ${sd2 === 'L' ? 'ЛОНГ' : 'ШОРТ'}`); for (const [, tf] of TFS) L.push(row(tf, ev.filter(r => r[2] === tf && r[3] === s && r[4] === sd2))); }
  L.push('', '■ КОЈ TF ПО ДВИЖЕЊЕ ЗА 24h (сите заедно)'); for (const [a, b, n] of RB) { L.push(n); for (const [, tf] of TFS) L.push('  ' + row(tf, ev.filter(r => r[2] === tf && r[5] >= a && r[5] < b))); }
  L.push('', '■ ШОРТ ПО СКРШЕНА ПУМПА (потег нагоре)'); for (const p of [.12, .2, .3, .5]) { L.push(`над ${p * 100}%`); for (const [, tf] of TFS) L.push('  ' + row(tf, ev.filter(r => r[2] === tf && r[3] === 'T' && r[4] === 'S' && r[6] >= p))); }
  const m = {}; for (const r of ev) if (r[3] === 'T' && r[4] === 'S' && r[6] >= .2) (m[new Date(r[1]).toISOString().slice(0, 7)] ||= []).push(r[8]);
  L.push('', '■ Истото над 20%, по месец (сите TF)'); for (const k of Object.keys(m).sort()) L.push(`${k}: ${sg(avg(m[k]))} (${m[k].length})`); return L.join('\n');
}
// ---------- the big moves: daily bars, breakout of 20 days, out on a trailing stop of 3 ATR ----------
// base = far under the 180 day high (60%+), vol = the last 3 days trade 3x the median of the 60 before. k = [t, o, h, l, c, quote volume]
export function big(coin, k, rnd = Math.random) {
  const out = [], atr = []; let a = 0; k.forEach((p, i) => { const tr = i ? Math.max(p[2] - p[3], Math.abs(p[2] - k[i - 1][4]), Math.abs(p[3] - k[i - 1][4])) : p[2] - p[3]; a = i < 14 ? a + tr / 14 : (a * 13 + tr) / 14; atr.push(a); });
  const trade = (i, d) => { const e = k[i + 1][1], x = Math.min(3 * atr[i], e * 0.35); let st = e - d * x, best = e; for (let j = i + 1; j < Math.min(k.length, i + 91); j++) { const p = k[j], adv = d > 0 ? p[3] : p[2]; if ((adv - st) * d <= 0) { const q = d > 0 ? Math.min(st, p[1]) : Math.max(st, p[1]); return { r: (q - e) * d / x - 0.15 / (x / e * 100), j, x: x / e }; } best = d > 0 ? Math.max(best, p[4]) : Math.min(best, p[4]); const ns = best - d * 3 * atr[j]; if ((ns - st) * d > 0) st = ns; } const j = Math.min(k.length - 1, i + 90); return { r: (k[j][4] - e) * d / x, j, x: x / e }; };
  for (const d of [1, -1]) { let free = 0; for (let i = 65; i < k.length - 1; i++) { if (i < free) continue; const w = k.slice(i - 20, i), c = k[i][4]; if (d > 0 ? c <= Math.max(...w.map(z => z[2])) : c >= Math.min(...w.map(z => z[3]))) continue;
    const y = k.slice(Math.max(0, i - 180), i + 1), dd = c / Math.max(...y.map(z => z[2])) - 1, v = k.slice(i - 62, i - 2).map(z => z[5]).sort((p, q) => p - q)[30], vol = (k[i][5] + k[i - 1][5] + k[i - 2][5]) / 3 / (v || 1), t = trade(i, d); free = t.j;
    const q = 65 + Math.floor(rnd() * (k.length - 67)); out.push([coin, k[i][0], d > 0 ? 'L' : 'S', dd, vol, t.x, t.j - i, 0, t.r, trade(q, d).r]); } }
  return out;
}
export function reportBig(ev, info) {
  let sd = 11; const rnd = () => (sd = sd * 16807 % 2147483647) / 2147483647, L = [`🐢 ГОЛЕМИ ДВИЖЕЊА · дневни свеќи · ${info}`, 'Пробив на 20 дена, излез на стоп што се влече (3 ATR). R просек · медијана · колку над 5R'];
  const row = (n, x) => { if (x.length < 30) return `${n}: малку (${x.length})`; const c = blockCI(x, rnd), r = x.map(z => z[8]).sort((p, q) => p - q); return `${n}: ${sg(avg(r))} (случаен ${sg(avg(x.map(z => z[9])))} · ${sg(c[0])}..${sg(c[1])}) · мед ${sg(r[r.length >> 1])} · ${(r.filter(v => v >= 5).length / r.length * 100).toFixed(1)}% · ${x.length}`; };
  for (const [s, t] of [['L', 'ЛОНГ'], ['S', 'ШОРТ']]) { const e = ev.filter(r => r[2] === s); L.push('', `■ ${t}`, row('сите', e), row('после −60%', e.filter(r => r[3] <= -.6)), row('волумен 3x+', e.filter(r => r[4] >= 3)), row('−60% и волумен 3x+', e.filter(r => r[3] <= -.6 && r[4] >= 3)), row('−60% и волумен 6x+', e.filter(r => r[3] <= -.6 && r[4] >= 6))); }
  const x = ev.map(r => r[5]).sort((p, q) => p - q); L.push('', `SL во средина ${(x[x.length >> 1] * 100).toFixed(0)}% од влезот → за 5 USDT позиција ризик $${(x[x.length >> 1] * 5).toFixed(2)}`); return L.join('\n');
}
// ---------- 🪜 stairs (MAGMA 28-29.12): after a pump the price stands for 8 hours, then leaves the range upward on volume. Is that worth joining? ----------
// k = 15m bars with the quote volume in [5]. SL under the range. Three exits on the same entries: A 50% at 2R + 50% at 4R, B stop under the low of the last 8h, C stop 1R under the best close
export function stairs(coin, k, rnd = Math.random) {
  const out = [], N = 32, LAST = 96 * 7, min = (a, b, f) => { let v = Infinity; for (let i = Math.max(0, a); i < b; i++) v = Math.min(v, k[i][f]); return v; }, max = (a, b, f) => { let v = 0; for (let i = Math.max(0, a); i < b; i++) v = Math.max(v, k[i][f]); return v; };
  const go = (i, sl, lim = 0) => { const e = lim || k[i + 1][1], x = e - sl;                      // lim = a limit filled inside bar i + 1: no profit is taken in that bar
    if (!(x > 0)) return null; const cost = 0.2 / (x / e * 100), end = Math.min(k.length - 1, i + LAST); let A = null, half = false, B = null, C = null, sb = sl, sc = sl, best = e;
    for (let j = i + 1; j <= end && (A == null || B == null || C == null); j++) { const p = k[j], g = s => (Math.min(s, p[1]) - e) / x;                                  // a gap fills at the open, not at the stop
      if (A == null) { if (!half) { if (p[3] <= sl) A = g(sl); else if (p[2] >= e + 2 * x && !(lim && j === i + 1)) half = true; } else if (p[3] <= e) A = 1 + g(e) / 2; else if (p[2] >= e + 4 * x) A = 3; }
      if (B == null && p[3] <= sb) B = g(sb); if (C == null && p[3] <= sc) C = g(sc); if (lim && j === i + 1) continue; best = Math.max(best, p[4]); sc = Math.max(sc, best - x); if (j - i >= N) sb = Math.max(sb, min(j - N + 1, j + 1, 3)); }
    const z = (k[end][4] - e) / x; return [A ?? (half ? 1 + z / 2 : z), B ?? z, C ?? z].map(r => r - cost).concat(x / e); };
  let free = 0; for (let i = 230; i < k.length - 2; i++) { if (i < free) continue; const rh = max(i - N, i, 2), c = k[i][4]; if (c <= rh) continue; const rl = min(i - N, i, 3); if (rh / rl - 1 > 0.18) continue;
    const v = k.slice(i - N, i).map(b => b[5]).sort((a, b) => a - b)[N >> 1], pump = rh / min(i - N - 192, i - N, 3) - 1, sl = rl * 0.995, r = go(i, sl); if (!r || r[3] > 0.25 || r[3] < 0.008) continue; free = i + N;
    const j = 230 + Math.floor(rnd() * (k.length - 233)), z = go(j, k[j + 1][1] * (1 - r[3])); out.push([coin, k[i][0], pump, k[i][5] / (v || 1), r[3], r[0], r[1], r[2], z[0], z[1], z[2], 'S']); }
  // the first pullback of the pump to a Fibonacci level of the leg KNOWN AT THAT MOMENT (MAGMA 29.12: 0.20 -> 1.33, held 0.382 at 0.89). SL two levels lower
  for (const [f, g, n] of [[.236, .5, '0.236'], [.382, .618, '0.382'], [.5, .786, '0.5'], [.618, .886, '0.618']]) { let done = -1, hi = 230, busy = 0;
    for (let j = 231; j < k.length - 2; j++) { if (hi < j - 192) { hi = j - 192; for (let q = hi; q < j; q++) if (k[q][2] >= k[hi][2]) hi = q; } const top = k[hi][2], lo = min(hi - 192, hi + 1, 3), leg = top - lo, e = top - f * leg;
      if (hi !== done && leg / lo >= 0.3 && j > hi && k[j][3] <= e) { done = hi; if (j >= busy) { const en = Math.min(e, k[j][1]), r = go(j - 1, top - g * leg * 1.01, en); if (r && r[3] >= 0.02 && r[3] <= 0.35) { busy = j + 16; const q = 230 + Math.floor(rnd() * (k.length - 233)), z = go(q, k[q + 1][1] * (1 - r[3])); out.push([coin, k[j][0], leg / lo, 0, r[3], r[0], r[1], r[2], z[0], z[1], z[2], n]); } } }
      if (k[j][2] >= k[hi][2]) hi = j; } }
  return out;
}
export function reportStairs(ev, info) {
  let sd = 13; const rnd = () => (sd = sd * 16807 % 2147483647) / 2147483647, L = [`🪜 СКАЛИЛА · 15m · ${info}`, '8 часа мирно, па пробив нагоре. SL под опсегот. R просек (случаен влез · 90% опсег · над 5R)'];
  const row = (n, x) => { if (x.length < 30) return `${n}: малку (${x.length})`; return `${n} (${x.length}, SL ${(avg(x.map(z => z[4])) * 100).toFixed(0)}%)\n` + [['TP 2R/4R', 5], ['SL под 8h дно', 6], ['SL на 1R', 7]].map(([t, q]) => { const c = blockCI(x.map(z => { const y = []; y[1] = z[1]; y[8] = z[q]; return y; }), rnd); return `  ${t}: ${sg(avg(x.map(z => z[q])))} (${sg(avg(x.map(z => z[q + 3])))} · ${sg(c[0])}..${sg(c[1])} · ${(x.filter(z => z[q] >= 5).length / x.length * 100).toFixed(1)}%)`; }).join('\n'); };
  for (const [a, b, n] of [[-1, .15, 'Без пумпа'], [.15, .3, 'По +15–30%'], [.3, .5, 'По +30–50%'], [.5, 1, 'По +50–100%'], [1, 99, 'По над +100%']]) { const e = ev.filter(r => r[11] === 'S' && r[2] >= a && r[2] < b); L.push('', '■ ' + row(n, e), row('  со волумен 3x+', e.filter(r => r[3] >= 3))); }
  L.push('', '🎯 ПРВО ВРАЌАЊЕ НА ФИБО, лонг, SL две нивоа подолу'); for (const [a, b, n] of [[.3, .5, 'пумпа 30–50%'], [.5, 1, '50–100%'], [1, 99, 'над 100%']]) for (const f of ['0.236', '0.382', '0.5', '0.618']) L.push('■ ' + row(`${n} · на ${f}`, ev.filter(r => r[11] === f && r[2] >= a && r[2] < b)));
  return L.join('\n');
}
// ---------- 🧪 the user's own chart signals (30.12): JMA/DWMA cross, OBV and A/D, SQZMOM_LB_AO (pine), divergences. node lab.mjs ind ----------
// Every event carries i = the bar at whose close it is really known, and seen = the bar TradingView draws it on. A pivot divergence is known 5 bars after the arrow.
export function indEvents(k) {
  const n = k.length, C = k.map(b => b[4]), Hh = k.map(b => b[2]), Ll = k.map(b => b[3]), out = [], add = (name, d, i, seen = i) => out.push([name, d, i, seen]), Z = () => new Array(n).fill(null);
  const sma = (a, m) => { const o = Z(); let s = 0, c = 0; for (let i = 0; i < n; i++) { if (a[i] == null) { s = 0; c = 0; continue; } s += a[i]; c++; if (c > m) { s -= a[i - m]; c = m; } if (c === m) o[i] = s / m; } return o; };
  const rma = (a, m) => { const o = Z(); let s = 0, v = null; for (let i = 0; i < n; i++) { if (i < m) { s += a[i]; if (i === m - 1) v = s / m; } else v += (a[i] - v) / m; o[i] = v; } return o; };
  const wma = (a, m) => { const o = Z(); for (let i = m - 1; i < n; i++) { if (a[i - m + 1] == null) continue; let s = 0; for (let q = 0; q < m; q++) s += a[i - m + 1 + q] * (q + 1); o[i] = s / (m * (m + 1) / 2); } return o; };
  const ext = (a, m, f) => { const o = Z(), q = []; for (let i = 0; i < n; i++) { if (a[i] == null) continue; while (q.length && f(a[i], a[q.at(-1)])) q.pop(); q.push(i); while (q[0] <= i - m) q.shift(); if (i >= m - 1 && a[i - m + 1] != null) o[i] = a[q[0]]; } return o; }, hi = (a, m) => ext(a, m, (x, y) => x >= y), lo = (a, m) => ext(a, m, (x, y) => x <= y);
  // flow
  const obv = [0], ad = []; for (let i = 0; i < n; i++) { const [, , h, l, c, v] = k[i]; if (i) obv[i] = obv[i - 1] + Math.sign(c - C[i - 1]) * v; ad[i] = (i ? ad[i - 1] : 0) + (h > l ? (2 * c - l - h) / (h - l) * v : 0); }
  const fl = i => { const a = Math.sign(obv[i] - obv[i - 10]), b = Math.sign(ad[i] - ad[i - 10]); return a === b ? a : 0; };
  // JMA 8/50/2 and DWMA 10, as in the scanner
  const be = 0.45 * 7 / (0.45 * 7 + 2), al = be * be, W = wma(wma(C, 10), 10), J = [C[0]]; let e0 = C[0], e1 = 0, e2 = 0; for (let i = 1; i < n; i++) { const p = J[i - 1]; e0 = (1 - al) * C[i] + al * e0; e1 = (C[i] - e0) * (1 - be) + be * e1; e2 = (e0 + 2 * e1 - p) * (1 - al) ** 2 + al * al * e2; J[i] = p + e2; }
  // SQZMOM_LB_AO: both bands use the KC factor, as in his script
  const tr = k.map((b, i) => i ? Math.max(b[2] - b[3], Math.abs(b[2] - C[i - 1]), Math.abs(b[3] - C[i - 1])) : b[2] - b[3]), m20 = sma(C, 20), r20 = sma(tr, 20), c2 = sma(C.map(x => x * x), 20), sq = Z(); for (let i = 19; i < n; i++) sq[i] = Math.sqrt(Math.max(0, c2[i] - m20[i] ** 2)) < r20[i];
  const h20 = hi(Hh, 20), l20 = lo(Ll, 20), src = C.map((x, i) => h20[i] == null ? null : x - (h20[i] + l20[i]) / 2), val = Z(); for (let i = 38; i < n; i++) { let sy = 0, sxy = 0; for (let q = 0; q < 20; q++) { const y = src[i - 19 + q]; sy += y; sxy += q * y; } const b = (20 * sxy - 190 * sy) / (20 * 2470 - 190 * 190); val[i] = (sy - b * 190) / 20 + b * 19; }
  const md = k.map(b => (b[2] + b[3]) / 2), a5 = sma(md, 5), a34 = sma(md, 34), ao = a34.map((x, i) => x == null ? null : a5[i] - x);
  const pD = k.map((b, i) => { if (!i) return 0; const u = b[2] - k[i - 1][2], w = k[i - 1][3] - b[3]; return u > w && u > 0 ? u : 0; }), mD = k.map((b, i) => { if (!i) return 0; const u = b[2] - k[i - 1][2], w = k[i - 1][3] - b[3]; return w > u && w > 0 ? w : 0; });
  const at = rma(tr, 14), sp = rma(pD, 14), sm = rma(mD, 14), P = at.map((x, i) => x > 0 ? sp[i] / x * 100 : null), M = at.map((x, i) => x > 0 ? sm[i] / x * 100 : null), X = sma(P.map((p, i) => p == null || !(p + M[i] > 0) ? null : Math.abs(p - M[i]) / (p + M[i]) * 100), 14), up = (a, b, i) => a[i] > (b[i] ?? b) && a[i - 1] <= (b[i - 1] ?? b);
  // divergences: momentum 10 against the 30-bar extreme (IGN_SYNC), and confirmed 5/5 swings with CCI 20 or OBV
  const mom = C.map((x, i) => i >= 10 ? x - C[i - 10] : null), mw = mom.map((x, i) => i >= 13 ? (mom[i - 3] + 2 * mom[i - 2] + 2 * mom[i - 1] + x) / 6 : null), hh = hi(Hh, 30), ll = lo(Ll, 30), mh = hi(mom, 30), ml = lo(mom, 30);
  const tp = k.map(b => (b[2] + b[3] + b[4]) / 3), tm = sma(tp, 20), cci = Z(); for (let i = 19; i < n; i++) { let s = 0; for (let q = i - 19; q <= i; q++) s += Math.abs(tp[q] - tm[i]); cci[i] = s > 0 ? (tp[i] - tm[i]) / (0.015 * s / 20) : 0; }
  const piv = (a, p, d) => { for (let q = 1; q <= 5; q++) if ((a[p] - a[p - q]) * d <= 0 || (a[p] - a[p + q]) * d < 0) return false; return true; }, last = {};
  // his 'Taker Vol + Imbalance + L/S Ratio' (30.12): volume by the colour of the bar, not the real taker. The close and the series must have a 5/5 pivot on the same bar
  const ema = (a, m) => { let v = a[0]; return a.map((x, i) => v = i ? v + (x - v) * 2 / (m + 1) : x); }, bE = ema(k.map(b => b[4] >= b[1] ? b[5] : 0), 9), sE = ema(k.map(b => b[4] >= b[1] ? 0 : b[5]), 9), imb = ema(bE.map((x, i) => x - sE[i]), 9), lsr = ema(bE.map((x, i) => x / Math.max(sE[i], 1e-10)), 21), lp = {};
  // his 'KDJ & RSI + Mom DIV + CCI DIV' (30.12): the rest of it. The circle = momentum leaves its Bollinger band, read as a turn; J and RSI = back out of the extreme
  const h9 = hi(Hh, 9), l9 = lo(Ll, 9), rs = (a, m, z) => { let v = null; return a.map(x => { if (x == null) return null; return v = v == null ? (z ?? x) : v + (x - v) / m; }); }, pK = rs(C.map((x, i) => h9[i] > l9[i] ? 100 * (x - l9[i]) / (h9[i] - l9[i]) : null), 3), pDd = rs(pK, 3), jj = pK.map((x, i) => x == null ? null : 3 * x - 2 * pDd[i]);
  const gU = rma(C.map((x, i) => i ? Math.max(0, x - C[i - 1]) : 0), 14), gD = rma(C.map((x, i) => i ? Math.max(0, C[i - 1] - x) : 0), 14), rsi = gU.map((x, i) => x == null ? null : gD[i] === 0 ? 100 : 100 - 100 / (1 + x / gD[i])), bm = sma(mom, 20), b2 = sma(mom.map(x => x == null ? null : x * x), 20), bs = bm.map((x, i) => x == null ? 0 : mom[i] < x - 2 * Math.sqrt(Math.max(0, b2[i] - x * x)) ? 1 : mom[i] > x + 2 * Math.sqrt(Math.max(0, b2[i] - x * x)) ? -1 : 0);
  const mp = C.map((x, i) => i >= 3 ? (C[i - 3] + 2 * C[i - 2] + 2 * C[i - 1] + x) / 6 : null), vv = i => { const a = mw[i] - mw[i - 8], b = mp[i] - mp[i - 8]; return a > 0 && b < 0 ? 1 : a < 0 && b > 0 ? -1 : 0; };
  let fs0 = 0; for (let i = 60; i < n; i++) {
    if (up(mom, 0, i)) add('KDJ: моментум 0-стрелка', 1, i); if (mom[i] < 0 && mom[i - 1] >= 0) add('KDJ: моментум 0-стрелка', -1, i); if (bs[i] && !bs[i - 1]) add('KDJ: BB круг', bs[i], i); if (vv(i) && vv(i) !== vv(i - 1)) add('KDJ: дебела линија', vv(i), i);
    if (jj[i] > -10 && jj[i - 1] <= -10) add('KDJ: J екстрем', 1, i); if (jj[i] < 80 && jj[i - 1] >= 80) add('KDJ: J екстрем', -1, i); if (rsi[i] > 30 && rsi[i - 1] <= 30) add('KDJ: RSI екстрем', 1, i); if (rsi[i] < 70 && rsi[i - 1] >= 70) add('KDJ: RSI екстрем', -1, i);
    for (const d of [1, -1]) { const p = i - 5, pc = piv(C, p, d), q = lp['C' + d]; for (const [nm, a] of [['Bear/Bull Div (Δ)', imb], ['Bear/Bull Div (L/S)', lsr]]) { const ps = piv(a, p, d), w = lp[nm + d]; if (pc && ps && q != null && w != null && (C[p] - q) * d > 0 && (a[p] - w) * d < 0) add(nm, -d, i, p); if (ps) lp[nm + d] = a[p]; } if (pc) lp['C' + d] = C[p]; }
    const x = J[i] > W[i] && J[i - 1] <= W[i - 1] ? 1 : J[i] < W[i] && J[i - 1] >= W[i - 1] ? -1 : 0, f = fl(i); if (x) { add('JMA/DWMA крст', x, i); if (f === x) add('  + OBV и A/D со него', x, i); if (f === -x) add('  OBV и A/D против него', x, i); }
    if (f && f !== fs0) { if (fs0) add('OBV+A/D се вртат', f, i); fs0 = f; }
    const g = j => val[j] > val[j - 1] && ao[j] > ao[j - 1] ? 1 : val[j] < val[j - 1] && ao[j] < ao[j - 1] ? -1 : 0, g1 = g(i); if (g1 && g(i - 1) !== g1) add('SQZ: зелена/црвена позадина', g1, i);
    if (sq[i] && X[i] > 20 && X[i] < 100) { if (g1 > 0 && up(P, 20, i)) add('SQZ: круг', 1, i); if (g1 < 0 && up(M, 20, i) && M[i] > P[i]) add('SQZ: круг', -1, i); }
    if (up(X, 20, i)) { if (P[i] > 20) add('SQZ: ADX стрелка', 1, i); if (M[i] > 20) add('SQZ: ADX стрелка', -1, i); }
    if (up(P, M, i)) add('SQZ: DI крст', 1, i, i - 1); if (up(M, P, i)) add('SQZ: DI крст', -1, i, i - 1);                // drawn with offset -1
    if (sq[i - 1] && !sq[i] && val[i]) add('SQZ: крај на стегање', Math.sign(val[i]), i);
    const ch = mw[i] - mw[i - 3]; if (Hh[i] >= hh[i] && mom[i] < mh[i] && ch < 0) add('Моментум дивергенција', -1, i); if (Ll[i] <= ll[i] && mom[i] > ml[i] && ch > 0) add('Моментум дивергенција', 1, i);
    const p = i - 5; for (const [nm, a, pr] of [['CCI дивергенција', cci, 0], ['OBV дивергенција', obv, 1]]) for (const d of [1, -1]) { const S = d > 0 ? Hh : Ll, key = nm + d; if (!piv(pr ? S : a, p, d)) continue; const q = last[key]; last[key] = p; if (q == null || p - q < 6 || p - q > 61) continue; if ((S[p] - S[q]) * d > 0 && (a[p] - a[q]) * d < 0) add(nm, -d, i, p); }
  }
  return { ev: out, atr: at };
}
export const IND = ['JMA/DWMA крст', '  + OBV и A/D со него', '  OBV и A/D против него', 'OBV+A/D се вртат', 'SQZ: круг', 'SQZ: ADX стрелка', 'SQZ: DI крст', 'SQZ: зелена/црвена позадина', 'SQZ: крај на стегање', 'Моментум дивергенција', 'CCI дивергенција', 'OBV дивергенција', 'Bear/Bull Div (Δ)', 'Bear/Bull Div (L/S)', 'KDJ: моментум 0-стрелка', 'KDJ: BB круг', 'KDJ: дебела линија', 'KDJ: J екстрем', 'KDJ: RSI екстрем'];
// entry at the next open, SL 1.5 ATR. Two answers: TP at 2R, and a stop that follows the best close by 1R. z = a random bar of the same coin, same side, equally wild or calm
export function indScan(coin, k15, rnd = Math.random, cost = COST) {
  const out = []; for (const [m, tf] of T15) { const k = agg(k15.map(b => b.slice(0, 6)), m).map(b => b.slice(0, 6)), n = k.length; if (m > 1) { const v = new Map(); for (const b of k15) { const t = Math.floor(b[0] / (m * Q15)) * m * Q15; v.set(t, (v.get(t) || 0) + b[5]); } for (const b of k) b[5] = v.get(b[0]) || 0; } if (n < 300) continue;
    const { ev, atr } = indEvents(k), D = Math.max(1, Math.round(96 / m)), LAST = 200, hot = k.map((b, i) => { if (i < D) return 0; let h = 0, l = Infinity; for (let j = i - D + 1; j <= i; j++) { h = Math.max(h, k[j][2]); l = Math.min(l, k[j][3]); } return h / l - 1 >= 0.2 ? 1 : 0; }), pool = [[], []]; for (let i = 60; i < n - LAST; i++) pool[hot[i]].push(i);
    const go = (i, d) => { const e = k[i + 1]?.[1], r = 1.5 * atr[i]; if (!(e > 0) || !(r / e > 0.0015)) return null; const c = cost / (r / e * 100), sl = e - d * r, tp = e + d * 2 * r; let a = null, b = null, s = sl, best = e; for (let j = i + 1; j < Math.min(n, i + LAST) && (a == null || b == null); j++) { const o = k[j][1], w = d > 0 ? k[j][3] : k[j][2], f = d > 0 ? k[j][2] : k[j][3], g = x => ((d > 0 ? Math.min(x, o) : Math.max(x, o)) - e) * d / r;
      if (a == null) { if ((w - sl) * d <= 0) a = g(sl); else if ((f - tp) * d >= 0) a = 2; } if (b == null) { if ((w - s) * d <= 0) b = g(s); else { best = d > 0 ? Math.max(best, k[j][4]) : Math.min(best, k[j][4]); s = d > 0 ? Math.max(s, best - r) : Math.min(s, best + r); } } } const z = (k[Math.min(n, i + LAST) - 1][4] - e) * d / r; return [(a ?? z) - c, (b ?? z) - c]; };
    for (const [name, d, i, seen] of ev) { if (i >= n - LAST) continue; const g = go(i, d), P = pool[hot[i]]; if (!g || !P.length) continue; const z = go(P[Math.floor(rnd() * P.length)], d); if (!z) continue; const y = seen !== i ? go(seen, d) : null; out.push([coin, k[i][0], tf, name, d, hot[i], g[0], g[1], z[0], z[1], y ? y[0] : null]); } }
  return out;
}
// 5 million events of 200 coins do not fit beside the bot: only the sums are kept, by name, timeframe and 3-day block
export function indSum(A, rows) { for (const r of rows) for (const h of r[5] ? [0, 1] : [0]) { const z = A[h + r[2] + '|' + r[3]] ||= { n: 0, a: 0, b: 0, z: 0, y: 0, yn: 0, g: new Map() }, q = Math.floor(r[1] / (72 * H)), g = z.g.get(q) || z.g.set(q, [0, 0]).get(q); z.n++; z.a += r[6]; z.b += r[7]; z.z += r[8]; if (r[10] != null) { z.y += r[10]; z.yn++; } g[0] += r[6]; g[1]++; } return A; }
export function reportInd(A, info) {
  let sd = 5; const rnd = () => (sd = sd * 16807 % 2147483647) / 2147483647, L = [`🧪 ТВОИТЕ ИНДИКАТОРИ · ${info}`, 'R по трејд, со провизии. TP 2R (случаен · 90% опсег) · со стоп што ја следи цената · број'];
  const cb = z => { const K = [...z.g.values()], v = []; for (let q = 0; q < 600; q++) { let s = 0, n = 0; for (let i = 0; i < K.length; i++) { const g = K[Math.floor(rnd() * K.length)]; s += g[0]; n += g[1]; } v.push(s / n); } v.sort((a, b) => a - b); return [v[30], v[569]]; };
  for (const h of [0, 1]) for (const [, tf] of T15) { L.push('', `■ ${tf} · ${h ? 'коин што се движел 20%+ за 24h' : 'сите'}`); for (const nm of IND) { const z = A[h + tf + '|' + nm]; if (!z || z.n < 50) { L.push(`${nm}: малку (${z?.n || 0})`); continue; } const c = cb(z); L.push(`${nm}: ${sg(z.a / z.n)} (${sg(z.z / z.n)} · ${sg(c[0])}..${sg(c[1])}) · ${sg(z.b / z.n)} · ${z.n}`); } }
  L.push('', '👀 ЦРТАНИ НАЗАД: влез кога навистина се знае / влез на свеќата каде што TradingView ја црта'); for (const nm of ['SQZ: DI крст', 'CCI дивергенција', 'OBV дивергенција', 'Bear/Bull Div (Δ)', 'Bear/Bull Div (L/S)']) for (const [, tf] of T15) { const z = A['0' + tf + '|' + nm]; if (z?.yn >= 50) L.push(`${nm} ${tf}: ${sg(z.a / z.n)} / ${sg(z.y / z.yn)}`); }
  return L.join('\n');
}
const F = 'https://fapi.binance.com/fapi/v1'; let used = 0;
async function get(p) { for (let n = 0; n < 4; n++) { const q = Date.now() % 900e3; if (q < 240e3) await sleep(241e3 - q); try {      // the first 4 min of every quarter belong to the scan
  const r = await fetch(F + p, { signal: AbortSignal.timeout(20000) }); used = +(r.headers.get('x-mbx-used-weight-1m') || 0);
  if (r.status === 418) throw Object.assign(new Error('Binance: блокирано, прекинувам'), { stop: true }); if (r.status === 429) { await sleep(90e3); continue; }
  if (used > 400) await sleep(61e3 - Date.now() % 60e3); if (r.ok) return await r.json(); } catch (e) { if (e.stop) throw e; } await sleep(5000); } return null; }      // the bot shares this IP: stops for the minute once everybody together used 400 of 2400
async function klines(sym, days, tf = '15m', Q = Q15, vol = false) { const now = Math.floor(Date.now() / Q) * Q, out = []; for (let t = now - days * 24 * H; t < now; ) { const a = await get(`/klines?symbol=${encodeURIComponent(sym)}&interval=${tf}&startTime=${t}&limit=1500`); if (!Array.isArray(a)) return out; if (!a.length) break; for (const b of a) if (+b[0] < now) out.push(vol ? [+b[0], +b[1], +b[2], +b[3], +b[4], +b[7]] : [+b[0], +b[1], +b[2], +b[3], +b[4]]); t = +a.at(-1)[0] + Q; await sleep(700); if (a.length < 1500 && t >= now) break; } return out; }
async function tell(text) { try { const env = fs.readFileSync('/opt/ascout/.env', 'utf8'), tok = env.match(/^BOT_TOKEN=(.+)$/m)?.[1]?.trim(), chat = JSON.parse(fs.readFileSync('/opt/ascout/state.json', 'utf8')).chatId || env.match(/^CHAT_ID=(.+)$/m)?.[1]?.trim(); if (!tok || !chat) return;
  for (let i = 0; i < text.length; i += 3800) await fetch(`https://api.telegram.org/bot${tok}/sendMessage`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chat_id: chat, text: text.slice(i, i + 3800) }), signal: AbortSignal.timeout(20000) }); } catch { console.log('Telegram: не се прати, резултатот е во /tmp/lab.txt'); } }
async function main() {
  const ind = process.argv[2] === 'ind', step = ind || process.argv[2] === 'stairs', days = step ? 180 : +process.argv[2] || 180, max = +process.argv[3] || 200, info = await get('/exchangeInfo'), tick = await get('/ticker/24hr'); if (!info || !tick) throw new Error('Binance не одговара');
  const vol = Object.fromEntries(tick.map(t => [t.symbol, +t.quoteVolume])), all = info.symbols.filter(s => s.status === 'TRADING' && s.contractType === 'PERPETUAL' && s.quoteAsset === 'USDT' && (s.underlyingType || 'COIN') === 'COIN').map(s => s.symbol).sort((a, b) => (vol[b] || 0) - (vol[a] || 0)), hash = z => [...z].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7),
    S = step ? [...all].sort((a, b) => hash(a) - hash(b)).slice(0, max) : all.slice(0, max);      // stairs: any 200 coins. The loudest of today are the ones that have just pumped, and would flatter the rule
  fs.writeFileSync('/tmp/lab.txt', ''); const out = async t => { fs.appendFileSync('/tmp/lab.txt', t + '\n\n'); console.log(t); await tell(t); };
  if (ind) { await tell(`🧪 Проверката на твоите индикатори почна: ${S.length} коини, ${days} дена. Околу ${Math.ceil(S.length * 12 / 22)} мин.`); const e = {}; let q = 0;
    for (const s of S) { const k = await klines(s, days, '15m', Q15, true); if (k.length > 1000) { indSum(e, indScan(s, k)); q++; } if (q % 20 === 0) console.log(q, s); } await out(reportInd(e, `${q} коини · ${days} дена`)); return tell('🧪 Готово. Прати ги пораките на Claude.'); }
  if (step) { await tell(`🪜 Проверка на скалилата почна: ${S.length} коини, ${days} дена. Околу ${Math.ceil(S.length * 12 / 22)} мин.`); const e = []; let q = 0;
    for (const s of S) { const k = await klines(s, days, '15m', Q15, true); if (k.length > 1000) { for (const x of stairs(s, k)) e.push(x); q++; } } await out(reportStairs(e, `${q} коини · ${days} дена · ${e.length} влеза`)); return tell('🪜 Готово. Прати ја пораката на Claude.'); }
  await tell(`🔬 Проверката почна: ${S.length} коини, ${days} дена. Трае околу ${Math.ceil((S.length * Math.ceil(days * 96 / 1500) * 1.2 + Math.min(100, S.length) * 9 * 1.2 + all.length * 0.7) * 2.3 / 60)} мин. Ботот работи нормално.`);
  const ev = []; let bars = 0, n = 0; for (const s of S) { const k = await klines(s, days); if (k.length > 1000) { for (const e of scan(s, k)) ev.push(e); bars += k.length; n++; } if (n % 20 === 0) console.log(n, s, ev.length, 'weight', used); }
  await out(report(ev, `${n} коини · ${days} дена · ${ev.length} трејда`));
  const e5 = []; n = 0; for (const s of S.slice(0, 100)) { const k = await klines(s, Math.min(45, days), '5m', Q5); if (k.length > 3000) { for (const e of scan(s, k, Math.random, T5, Q5)) e5.push(e); n++; } }
  await out(report(e5, `5m проба · ${n} коини · ${Math.min(45, days)} дена · ${e5.length} трејда`, T5));
  const eb = []; n = 0; for (const s of all) { const a = await get(`/klines?symbol=${encodeURIComponent(s)}&interval=1d&limit=1000`); await sleep(400); if (!Array.isArray(a) || a.length < 90) continue; for (const e of big(s, a.filter(b => +b[6] < Date.now()).map(b => [+b[0], +b[1], +b[2], +b[3], +b[4], +b[7]]))) eb.push(e); n++; }
  await out(reportBig(eb, `${n} коини · до 1000 дена · ${eb.length} трејда`)); await tell('🔬 Проверката заврши. Прати ги трите пораки на Claude.');
}
if (process.argv[1]?.endsWith('lab.mjs')) main().catch(async e => { console.error(e.message); await tell('🔬 Проверката застана: ' + e.message); process.exit(1); });
