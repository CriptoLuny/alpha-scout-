// IGN SYNC engine (2026-12-01) - JS port of pine/IGN_SYNC.pine v2, shared by the scanner (index.html,
// classic <script>) and the Telegram bot (Node ESM side-effect import). Sets globalThis.IGS.
// Two scripts combined: (1) Mom DIV + CCI DIV  -> momentum event, (2) A/D (Chaikin) + OBV sync + CCI -> flow.
// BULL (IGN) = momentum DIVERGENCE, then (same bar or later) a flow event (OBV+A/D sync turns UP or CCI crosses 0),
// both inside the window, while sync is UP and CCI > 0 on the CLOSED bar; 4h also needs the previous closed 1D
// state "not against". BEAR (DMP) = mirror. Cooldown 6 bars per side. Closed bars only (caller drops the open bar).
// TRUTH HANA 25.11-01.12 (TradingView, v2): 4h IGN 27.11 01:00 at +0.3% from the divergence low, run to +70%;
// 1D IGN 29.11 (late). EVAA 4h IGN 26.11 09:00 in the base before 1.2 -> 19.3. JCT 1D DMP ~0.010 near the top.
(function () {
  const CFG = {
    len: 10, lbHL: 30, useBB: true, lenBB: 20, multBB: 2,
    cciLen: 20, lbL: 5, lbR: 5, rngMax: 60, rngMin: 5,
    syncLen: 12, syncLenD: 5, syncThr: 0.05,
    divOnly: true, flowAfter: true, win: 10, winD: 5, cool: 6, htfAgree: false,
  };
  const DAY = 86400000;

  function series(kl) {
    const n = kl.length, T = new Array(n), O = new Array(n), H = new Array(n), L = new Array(n), C = new Array(n), V = new Array(n);
    for (let i = 0; i < n; i++) { const k = kl[i]; T[i] = +k[0]; O[i] = +k[1]; H[i] = +k[2]; L[i] = +k[3]; C[i] = +k[4]; V[i] = +k[5] || 0; }
    return { n, T, O, H, L, C, V };
  }
  const isNum = v => typeof v === 'number' && isFinite(v);
  function highest(a, i, len) { if (i < len - 1) return NaN; let m = -Infinity; for (let j = i - len + 1; j <= i; j++) { if (!isNum(a[j])) return NaN; if (a[j] > m) m = a[j]; } return m; }
  function lowest(a, i, len) { if (i < len - 1) return NaN; let m = Infinity; for (let j = i - len + 1; j <= i; j++) { if (!isNum(a[j])) return NaN; if (a[j] < m) m = a[j]; } return m; }
  function smaAt(a, i, len) { if (i < len - 1) return NaN; let s = 0; for (let j = i - len + 1; j <= i; j++) { if (!isNum(a[j])) return NaN; s += a[j]; } return s / len; }
  function stdevAt(a, i, len, m) { if (!isNum(m)) return NaN; let q = 0; for (let j = i - len + 1; j <= i; j++) { const d = a[j] - m; q += d * d; } return Math.sqrt(q / len); }
  function cciArr(src, len) {
    const out = new Array(src.length).fill(NaN);
    for (let i = len - 1; i < src.length; i++) {
      const m = smaAt(src, i, len); if (!isNum(m)) continue;
      let md = 0; for (let j = i - len + 1; j <= i; j++) md += Math.abs(src[j] - m); md /= len;
      out[i] = md > 0 ? (src[i] - m) / (0.015 * md) : 0;
    }
    return out;
  }
  const xover = (a, b, i) => i > 0 && isNum(a[i]) && isNum(b[i]) && isNum(a[i - 1]) && isNum(b[i - 1]) && a[i] > b[i] && a[i - 1] <= b[i - 1];
  const xunder = (a, b, i) => i > 0 && isNum(a[i]) && isNum(b[i]) && isNum(a[i - 1]) && isNum(b[i - 1]) && a[i] < b[i] && a[i - 1] >= b[i - 1];

  // flow block: A/D (Chaikin), OBV, normalised window changes, sync state
  function flow(S, sLen, thr) {
    const n = S.n, ad = new Array(n), obv = new Array(n), up = new Array(n).fill(false), dn = new Array(n).fill(false);
    for (let i = 0; i < n; i++) {
      const rg = S.H[i] - S.L[i], clv = rg > 0 ? (2 * S.C[i] - S.L[i] - S.H[i]) / rg : 0;
      ad[i] = (i ? ad[i - 1] : 0) + clv * S.V[i];
      obv[i] = (i ? obv[i - 1] : 0) + (i ? Math.sign(S.C[i] - S.C[i - 1]) * S.V[i] : 0);
    }
    let vs = 0;
    for (let i = 0; i < n; i++) {
      vs += S.V[i]; if (i >= sLen) vs -= S.V[i - sLen];
      if (i < sLen || !(vs > 0)) continue;
      const on = (obv[i] - obv[i - sLen]) / vs, an = (ad[i] - ad[i - sLen]) / vs;
      up[i] = on > thr && an > thr; dn[i] = on < -thr && an < -thr;
    }
    return { ad, obv, up, dn };
  }

  // state per closed 1D bar: +1 (sync up and CCI > 0), -1 (mirror), 0
  function dayStates(kl1d, cfg) {
    const c = Object.assign({}, CFG, cfg || {}), S = series(kl1d), F = flow(S, c.syncLenD, c.syncThr), cci = cciArr(S.C, c.cciLen);
    const st = new Array(S.n).fill(0);
    for (let i = 0; i < S.n; i++) st[i] = F.up[i] && cci[i] > 0 ? 1 : F.dn[i] && cci[i] < 0 ? -1 : 0;
    return { T: S.T, st };
  }
  // value the Pine request.security(htf, fState()[1], lookahead_on) gives a lower-TF bar: the previous closed day
  function htfAt(D, t) {
    if (!D) return 0;
    const dayStart = Math.floor(t / DAY) * DAY;
    let v = 0; for (let j = 0; j < D.T.length; j++) { if (D.T[j] + DAY <= dayStart) v = D.st[j]; else break; }
    return v;
  }

  // full series -> signals. isDay: chart TF >= 1D (own sync window / event window, no HTF filter)
  function compute(kl, isDay, D, cfg) {
    const c = Object.assign({}, CFG, cfg || {}), S = series(kl), n = S.n;
    const sLen = isDay ? c.syncLenD : c.syncLen, wLen = isDay ? c.winD : c.win;
    if (n < Math.max(c.lbHL, c.lenBB, c.cciLen, sLen) + c.len + 10) return { S, sigs: [] };
    // momentum
    const mom = new Array(n).fill(NaN);
    for (let i = c.len; i < n; i++) mom[i] = S.C[i] - S.C[i - c.len];
    const mwm = new Array(n).fill(NaN);
    for (let i = 3; i < n; i++) if ([mom[i], mom[i - 1], mom[i - 2], mom[i - 3]].every(isNum)) mwm[i] = (mom[i - 3] + 2 * mom[i - 2] + 2 * mom[i - 1] + mom[i]) / 6;
    const bbLo = new Array(n).fill(NaN), bbHi = new Array(n).fill(NaN);
    for (let i = 0; i < n; i++) { const m = smaAt(mom, i, c.lenBB); if (!isNum(m)) continue; const d = c.multBB * stdevAt(mom, i, c.lenBB, m); bbLo[i] = m - d; bbHi[i] = m + d; }
    const hlc3 = S.C.map((x, i) => (S.H[i] + S.L[i] + x) / 3), cciD = cciArr(hlc3, c.cciLen), cci = cciArr(S.C, c.cciLen);
    const F = flow(S, sLen, c.syncThr), zero = new Array(n).fill(0);
    // pivots on the divergence CCI (left strict, right >=)
    const pl = new Array(n).fill(false), ph = new Array(n).fill(false);
    for (let i = c.lbL + c.lbR; i < n; i++) {
      const p = i - c.lbR, v = cciD[p]; if (!isNum(v)) continue;
      let lo = true, hi = true;
      for (let j = 1; j <= c.lbL; j++) { const w = cciD[p - j]; if (!isNum(w) || !(w > v)) lo = false; if (!isNum(w) || !(w < v)) hi = false; }
      for (let j = 1; j <= c.lbR; j++) { const w = cciD[p + j]; if (!isNum(w) || !(w >= v)) lo = false; if (!isNum(w) || !(w <= v)) hi = false; }
      pl[i] = lo; ph[i] = hi;
    }
    const evMB = new Array(n).fill(null), evMS = new Array(n).fill(null), evFB = new Array(n).fill(null), evFS = new Array(n).fill(null);
    let lastPL = -1, lastPH = -1;
    for (let i = 1; i < n; i++) {
      // momentum divergence
      const hh = highest(S.H, i, c.lbHL), ll = lowest(S.L, i, c.lbHL), mh = highest(mom, i, c.lbHL), ml = lowest(mom, i, c.lbHL);
      const rise = i >= 3 && isNum(mwm[i - 3]) && mwm[i] > mwm[i - 1] && mwm[i - 1] > mwm[i - 2] && mwm[i - 2] > mwm[i - 3];
      const fall = i >= 3 && isNum(mwm[i - 3]) && mwm[i] < mwm[i - 1] && mwm[i - 1] < mwm[i - 2] && mwm[i - 2] < mwm[i - 3];
      const chg = i >= 3 ? mwm[i] - mwm[i - 3] : NaN;
      const dl = isNum(ll) && isNum(ml) && S.L[i] <= ll && mom[i] > ml, dh = isNum(hh) && isNum(mh) && S.H[i] >= hh && mom[i] < mh;
      const mDivB = dl && (rise || chg > 0), mDivS = dh && (fall || chg < 0);
      // CCI regular divergence (confirmed lbR bars after the pivot)
      let cDivB = false, cDivS = false;
      if (pl[i]) {
        if (lastPL >= 0) { const bars = i - lastPL - 1, p = i - c.lbR, q = lastPL - c.lbR;
          cDivB = bars >= c.rngMin && bars <= c.rngMax && cciD[p] > cciD[q] && S.L[p] < S.L[q]; }
        lastPL = i;
      }
      if (ph[i]) {
        if (lastPH >= 0) { const bars = i - lastPH - 1, p = i - c.lbR, q = lastPH - c.lbR;
          cDivS = bars >= c.rngMin && bars <= c.rngMax && cciD[p] < cciD[q] && S.H[p] > S.H[q]; }
        lastPH = i;
      }
      const m0Up = xover(mom, zero, i), m0Dn = xunder(mom, zero, i);
      const bbB = c.useBB && xover(mom, bbLo, i), bbS = c.useBB && xunder(mom, bbHi, i);
      evMB[i] = mDivB ? 'Mom DIV' : cDivB ? 'CCI DIV' : (!c.divOnly && (m0Up ? 'Mom 0↑' : bbB ? 'Mom BB' : null)) || null;
      evMS[i] = mDivS ? 'Mom DIV' : cDivS ? 'CCI DIV' : (!c.divOnly && (m0Dn ? 'Mom 0↓' : bbS ? 'Mom BB' : null)) || null;
      evFB[i] = (F.up[i] && !F.up[i - 1]) ? 'sync UP' : xover(cci, zero, i) ? 'CCI↑0' : null;
      evFS[i] = (F.dn[i] && !F.dn[i - 1]) ? 'sync DOWN' : xunder(cci, zero, i) ? 'CCI↓0' : null;
    }
    const sigs = []; let lastB = -1e9, lastS = -1e9, iMB = -1, iMS = -1, iFB = -1, iFS = -1;
    for (let i = 0; i < n; i++) {
      if (evMB[i]) iMB = i; if (evMS[i]) iMS = i; if (evFB[i]) iFB = i; if (evFS[i]) iFS = i;
      const hs = isDay ? 0 : htfAt(D, S.T[i]);
      const htfB = isDay || !D || (c.htfAgree ? hs === 1 : hs >= 0), htfS = isDay || !D || (c.htfAgree ? hs === -1 : hs <= 0);
      const bMB = iMB < 0 ? 1e9 : i - iMB, bMS = iMS < 0 ? 1e9 : i - iMS, bFB = iFB < 0 ? 1e9 : i - iFB, bFS = iFS < 0 ? 1e9 : i - iFS;
      const bull = F.up[i] && cci[i] > 0 && bMB < wLen && bFB < wLen && (!c.flowAfter || bFB <= bMB) && htfB;
      const bear = F.dn[i] && cci[i] < 0 && bMS < wLen && bFS < wLen && (!c.flowAfter || bFS <= bMS) && htfS;
      const mk = (side, im, ifl, evm, evf) => {
        let inv = side === 'L' ? Infinity : -Infinity;
        for (let j = Math.max(0, im - c.lbR); j <= i; j++) inv = side === 'L' ? Math.min(inv, S.L[j]) : Math.max(inv, S.H[j]);
        return { i, t: S.T[i], side, px: S.C[i], inv, mom: { type: evm[im], t: S.T[im] }, flow: { type: evf[ifl], t: S.T[ifl] }, htf: isDay ? null : hs };
      };
      if (bull && i - lastB > c.cool) { sigs.push(mk('L', iMB, iFB, evMB, evFB)); lastB = i; }
      if (bear && i - lastS > c.cool) { sigs.push(mk('S', iMS, iFS, evMS, evFS)); lastS = i; }
    }
    return { S, sigs };
  }

  // one coin: closed 4h + closed/open 1D klines -> { h4, d1 } each with the signal on the LAST closed bar (or null)
  // and the most recent signal of the series (for row tags)
  function scan(kl4h, kl1d, now, cfg) {
    now = now || Date.now();
    const c4 = (kl4h || []).filter(k => +k[6] < now), c1 = (kl1d || []).filter(k => +k[6] < now);
    const D = c1.length >= 20 ? dayStates(c1, cfg) : null;
    const out = {};
    for (const [key, kl, isDay] of [['h4', c4, false], ['d1', c1, true]]) {
      if (kl.length < 60) { out[key] = null; continue; }
      const r = compute(kl, isDay, isDay ? null : D, cfg), last = r.S.n - 1, recent = r.sigs[r.sigs.length - 1] || null;
      out[key] = { lastBar: r.S.T[last], closeT: r.S.T[last] + (isDay ? DAY : 4 * 3600000), now: recent && recent.i === last ? recent : null, recent, barsAgo: recent ? last - recent.i : null };
    }
    out.d1state = D ? D.st[D.st.length - 1] : null;
    return out;
  }

  const api = { CFG, series, compute, dayStates, htfAt, scan, VER: '2026-12-01-a' };
  if (typeof globalThis !== 'undefined') globalThis.IGS = api;
})();
