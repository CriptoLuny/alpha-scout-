// 🔬 LAB (2026-12-29): which timeframe, and does shorting a broken pump work? Runs beside the bot, once. Public prices only: no Binance key, no orders.
// Three parts: 15m bars of 180 days (15m 30m 1h 4h), 5m bars of 45 days (is 5m worth it), daily bars of all coins (the big moves of weeks).
// From .env it reads the Telegram token alone, to send the result. node lab.mjs [days=180] [coins=200]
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
const F = 'https://fapi.binance.com/fapi/v1'; let used = 0;
async function get(p) { for (let n = 0; n < 4; n++) { try { const r = await fetch(F + p, { signal: AbortSignal.timeout(20000) }); used = +(r.headers.get('x-mbx-used-weight-1m') || 0);
  if (r.status === 418) throw Object.assign(new Error('Binance: блокирано, прекинувам'), { stop: true }); if (r.status === 429) { await sleep(90e3); continue; }
  if (used > 1000) await sleep(61e3 - Date.now() % 60e3); if (r.ok) return await r.json(); } catch (e) { if (e.stop) throw e; } await sleep(5000); } return null; }      // the bot shares this IP: never above ~40% of the limit
async function klines(sym, days, tf = '15m', Q = Q15) { const now = Math.floor(Date.now() / Q) * Q, out = []; for (let t = now - days * 24 * H; t < now; ) { const a = await get(`/klines?symbol=${encodeURIComponent(sym)}&interval=${tf}&startTime=${t}&limit=1500`); if (!Array.isArray(a)) return out; if (!a.length) break; for (const b of a) if (+b[0] < now) out.push([+b[0], +b[1], +b[2], +b[3], +b[4]]); t = +a.at(-1)[0] + Q; await sleep(700); if (a.length < 1500 && t >= now) break; } return out; }
async function tell(text) { try { const env = fs.readFileSync('/opt/ascout/.env', 'utf8'), tok = env.match(/^BOT_TOKEN=(.+)$/m)?.[1]?.trim(), chat = JSON.parse(fs.readFileSync('/opt/ascout/state.json', 'utf8')).chatId || env.match(/^CHAT_ID=(.+)$/m)?.[1]?.trim(); if (!tok || !chat) return;
  for (let i = 0; i < text.length; i += 3800) await fetch(`https://api.telegram.org/bot${tok}/sendMessage`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chat_id: chat, text: text.slice(i, i + 3800) }), signal: AbortSignal.timeout(20000) }); } catch { console.log('Telegram: не се прати, резултатот е во /tmp/lab.txt'); } }
async function main() {
  const days = +process.argv[2] || 180, max = +process.argv[3] || 200, info = await get('/exchangeInfo'), tick = await get('/ticker/24hr'); if (!info || !tick) throw new Error('Binance не одговара');
  const vol = Object.fromEntries(tick.map(t => [t.symbol, +t.quoteVolume])), all = info.symbols.filter(s => s.status === 'TRADING' && s.contractType === 'PERPETUAL' && s.quoteAsset === 'USDT' && (s.underlyingType || 'COIN') === 'COIN').map(s => s.symbol).sort((a, b) => (vol[b] || 0) - (vol[a] || 0)), S = all.slice(0, max);
  fs.writeFileSync('/tmp/lab.txt', ''); const out = async t => { fs.appendFileSync('/tmp/lab.txt', t + '\n\n'); console.log(t); await tell(t); };
  await tell(`🔬 Проверката почна: ${S.length} коини, ${days} дена. Трае околу ${Math.ceil((S.length * Math.ceil(days * 96 / 1500) * 1.2 + Math.min(100, S.length) * 9 * 1.2 + all.length * 0.7) / 60)} мин. Ботот работи нормално.`);
  const ev = []; let bars = 0, n = 0; for (const s of S) { const k = await klines(s, days); if (k.length > 1000) { for (const e of scan(s, k)) ev.push(e); bars += k.length; n++; } if (n % 20 === 0) console.log(n, s, ev.length, 'weight', used); }
  await out(report(ev, `${n} коини · ${days} дена · ${ev.length} трејда`));
  const e5 = []; n = 0; for (const s of S.slice(0, 100)) { const k = await klines(s, Math.min(45, days), '5m', Q5); if (k.length > 3000) { for (const e of scan(s, k, Math.random, T5, Q5)) e5.push(e); n++; } }
  await out(report(e5, `5m проба · ${n} коини · ${Math.min(45, days)} дена · ${e5.length} трејда`, T5));
  const eb = []; n = 0; for (const s of all) { const a = await get(`/klines?symbol=${encodeURIComponent(s)}&interval=1d&limit=1000`); await sleep(400); if (!Array.isArray(a) || a.length < 90) continue; for (const e of big(s, a.filter(b => +b[6] < Date.now()).map(b => [+b[0], +b[1], +b[2], +b[3], +b[4], +b[7]]))) eb.push(e); n++; }
  await out(reportBig(eb, `${n} коини · до 1000 дена · ${eb.length} трејда`)); await tell('🔬 Проверката заврши. Прати ги трите пораки на Claude.');
}
if (process.argv[1]?.endsWith('lab.mjs')) main().catch(async e => { console.error(e.message); await tell('🔬 Проверката застана: ' + e.message); process.exit(1); });
