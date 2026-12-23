// 🔎 ДОСИЕ (2026-12-21) — the 5 checks done BEFORE any long / short / avoid call on a coin.
// Why: TRUST 21.12 was put on "avoid" from one digest line (FR + "no pullback"); its chart was a 2-week base with
// OBV/A-D rising and flat OI, and the pullback had missed the zone by ~2%. Claude cannot reach Binance (HTTP 451),
// so the bot computes the facts and publishes them (bot/log/check.json on botlog) for Claude and for /check.
// Pure functions: no fetch, no state. Input = Binance klines (1d, 4h), openInterestHist 4h, funding, L/S.
//   1 structure 1d + 4h  2 latest 30d leg (up or down) / pullback or bounce / fib  3 flow 14d (OBV, A/D, CVD)  4 OI coins + USD  5 funding + L/S

const ema = (a, n) => { const k = 2 / (n + 1); let e = a[0]; const o = [e]; for (let i = 1; i < a.length; i++) { e = a[i] * k + e * (1 - k); o.push(e); } return o; };
const r = (v, d = 6) => (v == null || !isFinite(v)) ? null : +(+v).toPrecision(d);
const pct = (a, b) => (a > 0 && b > 0) ? (b / a - 1) * 100 : null;

function series(kl) {
  const S = { T: [], O: [], H: [], L: [], C: [], V: [], TB: [] };
  for (const k of kl || []) { S.T.push(+k[0]); S.O.push(+k[1]); S.H.push(+k[2]); S.L.push(+k[3]); S.C.push(+k[4]); S.V.push(+k[5]); S.TB.push(+k[9]); }
  S.n = S.T.length; return S;
}
// HH/HL vs LH/LL from the last two pivots (wing 2)
function structure(S, back) {
  const hi = [], lo = [], i0 = Math.max(2, S.n - back);
  for (let j = i0; j <= S.n - 3; j++) {
    if (S.H[j] > S.H[j - 1] && S.H[j] > S.H[j - 2] && S.H[j] >= S.H[j + 1] && S.H[j] >= S.H[j + 2]) hi.push(S.H[j]);
    if (S.L[j] < S.L[j - 1] && S.L[j] < S.L[j - 2] && S.L[j] <= S.L[j + 1] && S.L[j] <= S.L[j + 2]) lo.push(S.L[j]);
  }
  const h = hi.slice(-2), l = lo.slice(-2);
  if (h.length < 2 || l.length < 2) return '—';
  return (h[1] > h[0] ? 'HH' : 'LH') + '/' + (l[1] > l[0] ? 'HL' : 'LL');
}
function trend(S, back) {
  if (S.n < 55) return { lab: 'n/a' };
  const e20 = ema(S.C, 20), e50 = ema(S.C, 50), c = S.C[S.n - 1], a = e20[S.n - 1], b = e50[S.n - 1], st = structure(S, back);
  let votes = 0;
  votes += c > a ? 1 : -1; votes += a > b ? 1 : -1; votes += st === 'HH/HL' ? 1 : st === 'LH/LL' ? -1 : 0;
  return { lab: votes >= 2 ? 'UP' : votes <= -2 ? 'DOWN' : 'RANGE', votes, st, ema20: r(a), ema50: r(b) };
}
// cumulative OBV / Chaikin A/D / taker CVD change over the last `n` bars, as % of the volume traded in them
function flow(S, n) {
  const i0 = Math.max(1, S.n - n);
  let obv = 0, ad = 0, cvd = 0, vol = 0;
  for (let i = i0; i < S.n; i++) {
    const v = S.V[i]; vol += v;
    obv += S.C[i] > S.C[i - 1] ? v : S.C[i] < S.C[i - 1] ? -v : 0;
    const rg = S.H[i] - S.L[i]; if (rg > 0) ad += ((S.C[i] - S.L[i]) - (S.H[i] - S.C[i])) / rg * v;
    cvd += 2 * S.TB[i] - v;
  }
  const f = x => vol > 0 ? x / vol * 100 : null;
  return { obv: r(f(obv), 3), ad: r(f(ad), 3), cvd: r(f(cvd), 3) };
}
const arrow = v => v == null ? '?' : v >= 5 ? '↑' : v <= -5 ? '↓' : '→';

export function dossier({ k1d, k4h, oi4h, fr, frH, ls, px }) {
  const D = series(k1d), H = series(k4h);
  if (D.n < 20 || H.n < 30) return { err: 'кратка историја' };
  const c = px > 0 ? px : H.C[H.n - 1];
  const out = { px: r(c), t: H.T[H.n - 1] + 4 * 3600e3 };
  // 1 structure
  out.trend1d = trend(D, 40); out.trend4h = trend(H, 84);
  const w = Math.min(84, H.n), h14 = Math.max(...H.H.slice(-w)), l14 = Math.min(...H.L.slice(-w));
  const w7 = Math.min(42, H.n), h7 = Math.max(...H.H.slice(-w7)), l7 = Math.min(...H.L.slice(-w7));
  out.range14d = { hi: r(h14), lo: r(l14), widthPct: r(pct(l14, h14), 3), posPct: h14 > l14 ? r((c - l14) / (h14 - l14) * 100, 3) : null };
  out.range7d = { hi: r(h7), lo: r(l7), widthPct: r(pct(l7, h7), 3), posPct: h7 > l7 ? r((c - l7) / (h7 - l7) * 100, 3) : null };
  // 2 latest 30-day leg (like the scanner's LEG1D): the more recent of the 30d high / 30d low is the leg's end,
  //   its start = the opposite extreme in the 20 days before it. UP leg -> deepest pullback since the high;
  //   DOWN leg -> highest bounce since the low (2026-12-22: the old "peak only" view gave "pullback 373%" on falling coins)
  const d0 = Math.max(0, D.n - 30); let hj = d0, lj = d0;
  for (let j = d0; j < D.n; j++) { if (D.H[j] > D.H[hj]) hj = j; if (D.L[j] < D.L[lj]) lj = j; }
  const up = hj >= lj, ej = up ? hj : lj, ext = up ? D.H[ej] : D.L[ej], tE = D.T[ej];
  let sj = ej, st = up ? Infinity : -Infinity;
  for (let j = Math.max(0, ej - 20); j <= ej; j++) { if (up ? D.L[j] < st : D.H[j] > st) { st = up ? D.L[j] : D.H[j]; sj = j; } }
  let cx = up ? Infinity : -Infinity, cxT = null;
  // 2026-12-23: start AFTER the 4h bar that made the extreme, not at the day open (CLO: the 1d peak bar also held
  //   the pre-pump low 0.0305, shown as an "81% pullback"; the real pullback low was 0.0355)
  let pk = -1;
  for (let i = 0; i < H.n; i++) if (H.T[i] >= tE && H.T[i] < tE + 86400e3 && (pk < 0 || (up ? H.H[i] > H.H[pk] : H.L[i] < H.L[pk]))) pk = i;
  const from = pk >= 0 ? pk + 1 : H.n;
  for (let i = from; i < H.n; i++) if (up ? H.L[i] < cx : H.H[i] > cx) { cx = up ? H.L[i] : H.H[i]; cxT = H.T[i]; }
  if (!isFinite(cx)) { cx = c; cxT = null; }
  const span = Math.abs(ext - st), toward = x => r(up ? ext - span * x : ext + span * x);
  out.leg30d = { dir: up ? 'UP' : 'DOWN', end: r(ext), endT: tE, start: r(st), startT: D.T[sj], legPct: r(pct(st, ext), 3),
    counter: r(cx), counterT: cxT, counterPct: span > 0 ? r(Math.abs(ext - cx) / span * 100, 3) : null,
    retrNowPct: span > 0 ? r((up ? ext - c : c - ext) / span * 100, 3) : null, daysSinceEnd: r((Date.now() - tE) / 86400e3, 3),
    fib: { f382: toward(0.382), f5: toward(0.5), f618: toward(0.618), f786: toward(0.786) } };
  // 3 flow, 14d and 3d on 4h bars
  out.flow14d = flow(H, 84); out.flow3d = flow(H, 18);
  // 4 OI coins + USD (4h hist)
  const O = (oi4h || []).map(x => ({ t: +x.timestamp, c: +x.sumOpenInterest, v: +x.sumOpenInterestValue })).filter(x => x.c > 0).sort((a, b) => a.t - b.t);
  if (O.length >= 2) {
    const last = O[O.length - 1], a14 = O[0], a3 = O[Math.max(0, O.length - 19)];
    out.oi = { coins: r(last.c), usd: r(last.v), coins14dPct: r(pct(a14.c, last.c), 3), usd14dPct: r(pct(a14.v, last.v), 3),
      coins3dPct: r(pct(a3.c, last.c), 3), usd3dPct: r(pct(a3.v, last.v), 3), days: r((last.t - a14.t) / 86400e3, 3) };
  } else out.oi = null;
  // 5 funding + L/S
  out.funding = fr == null ? null : { ratePct: r(fr * 100, 4), intervalH: frH || 8, perHourPct: r(fr * 100 / (frH || 8), 4) };
  out.ls = ls == null ? null : r(ls, 3);
  out.summary = summaryLine(out);
  return out;
}

const fx = v => v == null ? '?' : (+v).toPrecision(4);
const sg = v => v == null ? '?' : (v >= 0 ? '+' : '') + (+v).toFixed(1) + '%';
export function summaryLine(o) {
  if (o.err) return o.err;
  const g = o.leg30d, fl = o.flow14d, upL = g.dir === 'UP';
  return [
    `1d ${o.trend1d.lab}${o.trend1d.st ? ' ' + o.trend1d.st : ''} · 4h ${o.trend4h.lab}${o.trend4h.st ? ' ' + o.trend4h.st : ''} · опсег 7д ${fx(o.range7d.lo)}–${fx(o.range7d.hi)} (поз. ${o.range7d.posPct == null ? '?' : Math.round(o.range7d.posPct)}%)`,
    `нозе 30д ${upL ? '↑' : '↓'} ${fx(g.start)} → ${fx(g.end)} (${sg(g.legPct)}) · ${upL ? 'најдлабок поврат' : 'највисок отскок'} ${fx(g.counter)} (${Math.round(g.counterPct)}%) · сега ${Math.round(g.retrNowPct)}%`,
    `тек 14д OBV ${arrow(fl.obv)} ${sg(fl.obv)} · A/D ${arrow(fl.ad)} ${sg(fl.ad)} · CVD ${arrow(fl.cvd)} ${sg(fl.cvd)} (3д CVD ${arrow(o.flow3d.cvd)} ${sg(o.flow3d.cvd)})`,
    o.oi ? `OI ◆ 14д ${sg(o.oi.coins14dPct)} / 3д ${sg(o.oi.coins3dPct)} · $ 14д ${sg(o.oi.usd14dPct)} / 3д ${sg(o.oi.usd3dPct)}` : 'OI n/a',
    `FR ${o.funding ? (o.funding.ratePct >= 0 ? '+' : '') + o.funding.ratePct.toFixed(4) + '%/' + o.funding.intervalH + 'h' : 'n/a'} · L/S ${o.ls ?? 'n/a'}`,
  ].join('\n');
}
