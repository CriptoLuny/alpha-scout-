// 🧭 КОНТИНУИТЕТ (2026-11-30) — the bot follows every watched coin through phases on CLOSED 1h bars + OI.
// Why: TRUTH EVAA 16.11-30.11 = CHASE +59% -> top 6.67 -> -64% -> base -> breakout 29.11 -> 18.66; every
// alarm stood alone and the story had to be put together by hand. Here each coin keeps a phase and a
// history; a message goes out only on a transition INTO 🔥 ПАЛЕЊЕ / 🧯 ГАСИ / ⚡ НОВА БАЗА, with the history.
// Observation only: no entry, no SCORE. Every live transition is tracked forward (24h / 72h) for /ctstats,
// which is the RE-RUN test WITH OI that PUMP LAB v6 cannot do (openInterestHist = 30 days only).
// Pure functions: no fetch, no state. The bot feeds Binance klines + openInterestHist.

export const CT = {
  lookPk: 336,        // peak = highest high of the last 14 days (1h bars)
  legBack: 240,       // leg start = lowest low of the 10 days before the peak
  base: 48,           // base / range window, bars (2 days)
  brkWin: 6,          // a breakout counts as ПАЛЕЊЕ for 6 bars
  brkVol: 3,          // breakout bar volume >= 3x the median of the 48 bars before it
  brkLvlAge: 12,      // the broken level must be >= 12 bars old (a ceiling, not the last trend high)
  wakeVol: 2,         // БУДЕЊЕ: last 3 bars avg volume >= 2x median, close in the top 10% of the base
  bigLeg: 0.5,        // a move that counts: >= +50% in 14 days
  hugeLeg: 1.0,       // НОВА БАЗА needs >= +100% before it
  newBaseAge: 48,     // ... the peak >= 2 days old
  newBaseRng: 0.30,   // ... last 48 bars range <= 30% of the leg (X - start)
  newBaseRetrMax: 0.9,// ... and the coin did not give back > 90% of the leg
  baseRng: 0.20,      // БАЗА without a big leg: 48-bar range <= 20%
  oiConfirm: -8,      // ГАСИ: OI coins from the peak <= -8% (unwinding) or >= +1% (trapped longs)
  confirm: 2,         // other phases need 2 hourly checks in a row (ПАЛЕЊЕ / ГАСИ switch at once)
  gasiMaxAge: 36,     // 2026-11-30-b: ГАСИ only within 36h of the peak (EVAA live: ГАСИ inside a 5-day-old base)
  stickyConfirm: 6,   // 2026-11-30-b: leaving ⚡ НОВА БАЗА / 💤 БАЗА needs 6 checks (EVAA flipped НОВА БАЗА <-> ПОВРАТОК 4x)
};
export const PH = {
  BASE: '💤 БАЗА', WAKE: '👀 БУДЕЊЕ', IGNITE: '🔥 ПАЛЕЊЕ', TREND: '🏃 ТРЕНД', PAUSE: '⏸ ПАУЗА', GASI: '🧯 ГАСИ',
  PULLBACK: '📉 ПОВРАТОК', NEWBASE: '⚡ НОВА БАЗА', DEAD: '💀 ИСТРОШЕН', NONE: '· неутрално',
};
export const ALERT = new Set(['IGNITE', 'GASI', 'NEWBASE']);
export const FAST = new Set(['IGNITE', 'GASI']);
export const ORDER = ['IGNITE', 'TREND', 'PAUSE', 'GASI', 'PULLBACK', 'NEWBASE', 'WAKE', 'BASE', 'DEAD'];

// Binance klines -> arrays (caller passes CLOSED bars only)
export function series(kl) {
  const S = { T: [], H: [], L: [], C: [], V: [] };
  for (const r of kl || []) { S.T.push(+r[0]); S.H.push(+r[2]); S.L.push(+r[3]); S.C.push(+r[4]); S.V.push(+r[5]); }
  S.n = S.T.length; return S;
}
export function oiSeries(d) {
  // c = coins, v = USD (2026-12-07: after a -97% move coins can rise +200% while the USD side collapses)
  return (d || []).map(x => ({ t: +x.timestamp, c: +x.sumOpenInterest, v: +x.sumOpenInterestValue })).filter(x => x.c > 0).sort((a, b) => a.t - b.t);
}
// last OI point at or before t (binary search)
function oiAt(oi, t) {
  let lo = 0, hi = oi.length - 1, r = null;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (oi[m].t <= t) { r = oi[m]; lo = m + 1; } else hi = m - 1; }
  return r;
}
const pctChg = (a, b) => (a && b && a.c > 0 && b.c > 0) ? (b.c / a.c - 1) * 100 : null;
const pctUsd = (a, b) => (a && b && a.v > 0 && b.v > 0) ? (b.v / a.v - 1) * 100 : null;

// pivots with wing w on bars [from, i-w]
function pivots(S, i, w = 2, back = 160) {
  const hi = [], lo = [];
  for (let j = Math.max(w, i - back); j <= i - w; j++) {
    let isH = true, isL = true;
    for (let k = 1; k <= w; k++) {
      if (!(S.H[j] > S.H[j - k] && S.H[j] >= S.H[j + k])) isH = false;
      if (!(S.L[j] < S.L[j - k] && S.L[j] <= S.L[j + k])) isL = false;
    }
    if (isH) hi.push(j); if (isL) lo.push(j);
  }
  return { hi, lo };
}
const median = a => { if (!a.length) return 0; const s = a.slice().sort((x, y) => x - y); return s[s.length >> 1]; };

// Phase on bar i (closed). oi = oiSeries(...) or [] (OI only sharpens ГАСИ; without it ГАСИ cannot fire).
export function phaseAt(S, oi, i) {
  if (i < 60 || i > S.n - 1) return null;
  const c = S.C[i], H1 = 3600e3, tClose = S.T[i] + H1;
  const a0 = Math.max(0, i - CT.lookPk + 1);
  let pk = a0; for (let j = a0; j <= i; j++) if (S.H[j] > S.H[pk]) pk = j;
  const pkH = S.H[pk];
  let l0 = Infinity; for (let j = Math.max(0, pk - CT.legBack); j <= pk; j++) if (S.L[j] < l0) l0 = S.L[j];
  const leg = l0 > 0 ? pkH / l0 - 1 : 0, retr = pkH > l0 ? (pkH - c) / (pkH - l0) : 0, age = i - pk;
  const b0 = Math.max(0, i - CT.base + 1); let bh = 0, bl = Infinity, bhI = b0;
  for (let j = b0; j <= i; j++) { if (S.H[j] > bh) { bh = S.H[j]; bhI = j; } if (S.L[j] < bl) bl = S.L[j]; }
  // 2026-11-30-b local leg (48 bars): a fresh run under an older, higher 14-day peak is a trend, not a pullback
  const locLeg = bl > 0 ? bh / bl - 1 : 0, locAge = i - bhI, locRetr = bh > bl ? (bh - c) / (bh - bl) : 0;
  let prevH = 0; for (let j = Math.max(0, b0 - CT.base); j < b0; j++) if (S.H[j] > prevH) prevH = S.H[j];   // high of the 2 days before
  const locUp = locLeg >= 0.3 && locAge <= 6 && locRetr < 0.236 && bh > prevH * 1.1;
  const rng = bl > 0 ? bh / bl - 1 : 0;
  // breakout of a >= 12-bar-old ceiling with volume, in the last brkWin bars (earliest such bar wins)
  let brk = null;
  for (let b = i; b > i - CT.brkWin && b >= CT.base; b--) {
    let hh = 0, hj = -1; const vs = [];
    for (let j = b - CT.base; j < b; j++) { if (S.H[j] > hh) { hh = S.H[j]; hj = j; } vs.push(S.V[j]); }
    const vm = median(vs);
    if (S.C[b] > hh && vm > 0 && S.V[b] >= CT.brkVol * vm && b - hj >= CT.brkLvlAge) brk = { b, lvl: hh, volx: S.V[b] / vm, t: S.T[b] };
  }
  const vPrev = []; for (let j = Math.max(0, i - 2 - CT.base); j < i - 2; j++) vPrev.push(S.V[j]);
  const vm48 = median(vPrev), volx3 = vm48 > 0 ? (S.V[i] + S.V[i - 1] + S.V[i - 2]) / 3 / vm48 : 0;
  const pv = pivots(S, i);
  const ph2 = pv.hi.slice(-2), pl2 = pv.lo.slice(-2);
  const up = ph2.length === 2 && pl2.length === 2 && S.H[ph2[1]] > S.H[ph2[0]] && S.L[pl2[1]] > S.L[pl2[0]];
  const swingIdx = pv.lo.filter(j => j <= pk && j >= pk - 24).slice(-1)[0];
  let swing = swingIdx != null ? S.L[swingIdx] : null;
  if (swing == null && pk >= 6) { swing = Infinity; for (let j = pk - 6; j < pk; j++) if (S.L[j] < swing) swing = S.L[j]; }   // smooth leg: low of the 6 bars before the peak
  const bos = swing != null && age >= 1 && c < swing;
  const oNow = oi.length ? oiAt(oi, tClose) : null, oPk = oi.length ? oiAt(oi, S.T[pk] + H1) : null, o24 = oi.length ? oiAt(oi, tClose - 24 * H1) : null;
  const oiPk = oNow && oPk && oNow.t > oPk.t ? pctChg(oPk, oNow) : null, oi24 = pctChg(o24, oNow);
  const oiPkUsd = oNow && oPk && oNow.t > oPk.t ? pctUsd(oPk, oNow) : null, oi24Usd = pctUsd(o24, oNow);
  const oiOk = oiPk != null && (oiPk <= CT.oiConfirm || oiPk >= 1);

  let ph = 'NONE';
  if (brk && c > brk.lvl) ph = 'IGNITE';
  else if (locUp && age > 6) ph = 'TREND';   // 2026-11-30-b: run >= +30% in 2 days, >= 10% over the 2 days before
  else if (leg >= CT.bigLeg && retr >= 1.0) ph = 'DEAD';
  else if (leg >= CT.bigLeg && age >= 3 && age <= CT.gasiMaxAge && retr >= 0.236 && retr < 0.618 && bos && oiOk) ph = 'GASI';
  else if (leg >= CT.hugeLeg && age >= CT.newBaseAge && retr <= CT.newBaseRetrMax && (bh - bl) <= CT.newBaseRng * (pkH - l0)) ph = 'NEWBASE';
  else if (leg >= CT.bigLeg && retr < 0.236 && (age <= 6 || up)) ph = 'TREND';
  else if (leg >= CT.bigLeg && retr < 0.382) ph = 'PAUSE';
  else if (leg >= CT.bigLeg) ph = 'PULLBACK';
  else if (rng <= CT.baseRng) ph = (c >= bh - (bh - bl) * 0.1 && volx3 >= CT.wakeVol) ? 'WAKE' : 'BASE';
  return { ph, t: tClose, px: c, leg, retr, age, pkH, pkT: S.T[pk], l0, rng, bh, bl, brk, volx3, up, bos, swing, oiPk, oi24, oiPkUsd, oi24Usd };
}

// Hysteresis: FAST phases switch at once, the rest after CT.confirm checks in a row.
// st = { ph, since, pend: {ph, n} } -> returns { st, changed: bool, from }
export function step(st, r) {
  st = st || { ph: null, since: 0, pend: null };
  if (!r) return { st, changed: false };
  if (r.ph === st.ph) { st.pend = null; return { st, changed: false }; }
  // 2026-11-30-b: ГАСИ only ends a run (from ПАЛЕЊЕ / ТРЕНД / ПАУЗА), never a bounce inside ПОВРАТОК or a base
  if (r.ph === 'GASI' && st.ph && !['IGNITE', 'TREND', 'PAUSE'].includes(st.ph)) { st.pend = null; return { st, changed: false }; }
  if (!st.ph || FAST.has(r.ph)) { const from = st.ph; st.ph = r.ph; st.since = r.t; st.pend = null; return { st, changed: !!from, from }; }
  if (st.pend && st.pend.ph === r.ph) st.pend.n++; else st.pend = { ph: r.ph, n: 1 };
  const need = (st.ph === 'NEWBASE' || st.ph === 'BASE') ? CT.stickyConfirm : CT.confirm;
  if (st.pend.n >= need) { const from = st.ph; st.ph = r.ph; st.since = r.t; st.pend = null; return { st, changed: true, from }; }
  return { st, changed: false };
}

// Replay the last `bars` closed bars to seed a coin's history (no alerts).
export function replay(S, oi, bars = 336) {
  let st = null; const hist = [];
  for (let i = Math.max(60, S.n - bars); i < S.n; i++) {
    const r = phaseAt(S, oi, i); const s = step(st, r); st = s.st;
    if (r && (s.changed || hist.length === 0) && st.ph === r.ph) hist.push(ev(r, s.from));
  }
  return { st, hist, last: S.n ? phaseAt(S, oi, S.n - 1) : null };
}
export function ev(r, from) {
  return { t: r.t, from: from || null, ph: r.ph, px: r.px, leg: +r.leg.toFixed(3), retr: +r.retr.toFixed(3), oi24: r.oi24 == null ? null : +r.oi24.toFixed(1),
    oiPk: r.oiPk == null ? null : +r.oiPk.toFixed(1), oi24Usd: r.oi24Usd == null ? null : +r.oi24Usd.toFixed(1), oiPkUsd: r.oiPkUsd == null ? null : +r.oiPkUsd.toFixed(1), lvl: r.brk ? r.brk.lvl : null, volx: r.brk ? +r.brk.volx.toFixed(1) : null };
}

// Forward outcome of a transition on 1h klines starting after its bar close
export function forward(px, kl) {
  if (!(px > 0) || !kl || !kl.length) return null;
  const o = { up24: 0, dn24: 0, up72: 0, dn72: 0, end72: null, first: 'T' };
  kl.slice(0, 72).forEach((k, j) => {
    const hi = +k[2] / px - 1, lo = +k[3] / px - 1;
    if (o.first === 'T') { if (lo <= -0.15) o.first = 'L'; else if (hi >= 0.15) o.first = 'W'; }
    if (j < 24) { o.up24 = Math.max(o.up24, hi); o.dn24 = Math.min(o.dn24, lo); }
    o.up72 = Math.max(o.up72, hi); o.dn72 = Math.min(o.dn72, lo); o.end72 = +k[4] / px - 1;
  });
  for (const k of ['up24', 'dn24', 'up72', 'dn72', 'end72']) if (o[k] != null) o[k] = +o[k].toFixed(4);
  return o;
}
