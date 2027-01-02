// 💡 ИДЕЈА (30.12): the user's own eye, measured forward. PAPER ONLY: no key, no order, nothing here can trade.
// 200 coins and 180 days said that his indicators, their order and all of them together enter no better than chance. What a rule can not hold is what he sees himself,
// so: he says "/ideja magma long" at the moment he sees it, the price is written down, and the bot keeps the score. It can not be added afterwards.
// Every idea has a twin: the opposite side at the same moment with the same distance to the stop. If his eye reads direction, his side beats the twin.
export const HOURS = 72, UNDO = 5 * 60e3, GOAL = 30, COST = 0.12, TARGET = 2, MINUTE = 60e3;
const num = k => k.map(b => [+b[0], +b[1], +b[2], +b[3], +b[4], +b[5], +b[6]]);
export const fresh = () => ({ n: 0, undone: 0, list: [] });
// words after the command: "magma long 1h sl 3.26", "zatvori magma", "otkazi magma", or nothing
export function parse(s) {
  const w = String(s || '').trim().split(/\s+/).filter(Boolean); if (!w.length) return { act: 'show' };
  const coin = x => String(x || '').toUpperCase().replace(/\.P$/, '').replace(/USDT$/, ''), a = /^(zatvori|close|stop|stopiraj|затвори|стоп)$/i.test(w[0]) ? 'close' : /^(otka[zžж]i|cancel|откажи)$/i.test(w[0]) ? 'undo' : null;
  if (a) return { act: a, c: coin(w[1]) };
  // the coin first is as natural (31.12, "/ideja beat stop"): a closing word with nothing after it closes
  if (w.length === 2 && /^(zatvori|close|stop|stopiraj|kraj|izlez|затвори|стоп|крај|излез)$/i.test(w[1])) return { act: 'close', c: coin(w[0]) }; if (w.length === 2 && /^(otka[zžж]i|cancel|откажи)$/i.test(w[1])) return { act: 'undo', c: coin(w[0]) };
  const o = { act: 'new', c: coin(w[0]), side: null, tf: '15m', sl: 0, tp: 0 }; for (let i = 1; i < w.length; i++) { const x = w[i].toLowerCase(); if (/^(l|long|лонг)$/.test(x)) o.side = 'L'; else if (/^(s|short|шорт)$/.test(x)) o.side = 'S'; else if (/^(5m|15m|30m|1h|4h)$/.test(x)) o.tf = x; else if (/^(sl|сл|stop|стоп)$/.test(x)) { o.sl = +String(w[++i] || '').replace(',', '.') || -1; } else if (/^(tp|тп|cel|цел)$/.test(x)) { o.tp = +String(w[++i] || '').replace(',', '.') || -1; } else o.bad = w[i]; }
  if (!o.side && !o.bad && (o.sl || o.tp)) o.act = 'set';                                 // no side: move the SL or TP of the open one
  return o;
}
// no SL given: behind the last 12 bars and 0.2 ATR more, never nearer than 1 ATR. The same stop as in the study, so the two can be compared
export function autoSl(side, px, bars) { const k = num(bars).slice(-60); if (k.length < 20) return 0; let a = 0, n = 0; for (let i = Math.max(1, k.length - 14); i < k.length; i++) { a += Math.max(k[i][2] - k[i][3], Math.abs(k[i][2] - k[i - 1][4]), Math.abs(k[i][3] - k[i - 1][4])); n++; } a /= n;
  const z = k.slice(-12), d = side === 'L' ? 1 : -1, sw = d > 0 ? px - Math.min(...z.map(b => b[3])) : Math.max(...z.map(b => b[2])) - px, r = Math.min(px * 0.25, Math.max(px * 0.01, a, sw + 0.2 * a)); return px - d * r; }
export function open(A, { c, side, tf, px, sl, tp, now }) {
  const d = side === 'L' ? 1 : -1, r = (px - sl) * d; if (!(px > 0)) return { err: 'нема цена' }; if (!(r > 0)) return { err: `SL мора да е ${d > 0 ? 'под' : 'над'} цената` }; if (r / px < 0.003) return { err: 'SL е преблиску (под 0.3%)' }; if (r / px > 0.5) return { err: 'SL е предалеку (над 50%)' };
  const tg = tp ? (tp - px) * d / r : TARGET; if (tp && !(tg > 0)) return { err: `TP мора да е ${d > 0 ? 'над' : 'под'} цената` }; if (tg < 0.1) return { err: 'TP е преблиску' };
  if (A.list.some(x => x.c === c && !x.end)) return { err: 'веќе има отворена идеја за овој коин' };
  const x = { id: ++A.n, c, side, tf, t: now, e: px, sl, r, last: (Math.floor(now / MINUTE) + 1) * MINUTE, me: { best: 0 }, tw: { best: 0 }, tg, tg0: tg, st: -1, end: 0 }; if (tp) x.fx = { best: 0 }; A.list.push(x); return { x };
}
const cost = x => COST / (x.r / x.e * 100);
// tg / st = the target and the stop in R. fx = the plain version, 2R or the first stop: it shows whether his own TP, SL and exits add anything
const lv = x => ({ tg: x.tg ?? TARGET, st: x.st ?? -1 });
function leg(x, o, d, b, tg = TARGET, st = -1) {                                                               // one 1m bar for one side: the stop first, then the target
  if (o.dead) return; const op = (b[1] - x.e) * d / x.r, wo = ((d > 0 ? b[3] : b[2]) - x.e) * d / x.r, be = ((d > 0 ? b[2] : b[3]) - x.e) * d / x.r;
  const had = o.R != null; if (!had && wo <= st) { o.R = Math.min(st, op) - cost(x); o.how = st >= 0 ? 'SL на влез или над' : 'SL'; } if (wo <= -1) o.dead = 1; else { o.best = Math.max(o.best, be); if (o.R == null && be >= tg) { o.R = tg - cost(x); o.how = 'цел'; } } if (!had && o.R != null) o.t = b[6]; }      // best runs on after the target, until the stop level: what holding longer would have given
// closed 1m bars in order. Returns true when HIS side has just finished
export function step(x, bars, now) {
  const d = x.side === 'L' ? 1 : -1, was = x.me.R != null; for (const b of num(bars)) { if (b[0] < x.last || b[6] >= now) continue; if (b[0] > x.last && b[0] - x.last > 5 * MINUTE) x.gap = true; x.last = b[0] + MINUTE; if (x.nx && b[0] >= x.nx.at) { x.tg = x.nx.tg; x.st = x.nx.st; delete x.nx; } const v = lv(x); leg(x, x.me, d, b, v.tg, v.st); leg(x, x.tw, -d, b, x.tg0 ?? TARGET); if (x.fx) leg(x, x.fx, d, b);
    if (b[6] - x.t >= HOURS * 3600e3) for (const [o, q] of [[x.me, d], [x.tw, -d], [x.fx, d]]) if (o) { o.dead = 1; if (o.R == null) { o.R = (b[4] - x.e) * q / x.r - cost(x); o.how = `${HOURS} ч`; o.t = b[6]; } } x.px = b[4]; }
  if (x.me.R != null && !x.end) x.end = x.me.t; return !was && x.me.R != null;
}
// move the TP or SL of an open idea. It counts from the next full minute: the minute already running must not fill it backwards
export function set(x, { sl, tp }, px, now) { const d = x.side === 'L' ? 1 : -1, R = p => (p - x.e) * d / x.r, v = x.nx || lv(x); if (x.me.R != null) return { err: 'веќе е завршена' }; if (!(px > 0)) return { err: 'нема цена' };
  if (tp && !((tp - px) * d > 0)) return { err: `TP мора да е ${d > 0 ? 'над' : 'под'} сегашната цена` }; if (sl && !((px - sl) * d > 0)) return { err: `SL мора да е ${d > 0 ? 'под' : 'над'} сегашната цена` }; if (sl && R(sl) < -1.0001) return { err: 'SL не се оддалечува од првиот, само се приближува' };      // a wider stop is how 1R becomes 9R
  x.fx ||= { ...x.me }; x.nx = { at: (Math.floor(now / MINUTE) + 1) * MINUTE, tg: tp ? R(tp) : v.tg, st: sl ? R(sl) : v.st }; return { x }; }
export const levels = x => { const v = x.nx || lv(x), d = x.side === 'L' ? 1 : -1; return { tp: x.e + d * v.tg * x.r, sl: x.e + d * v.st * x.r, tg: v.tg, st: v.st }; };
export function close(x, px, now) { if (x.me.R != null) return false; x.fx ||= { ...x.me }; x.me.R = (px - x.e) * (x.side === 'L' ? 1 : -1) / x.r - cost(x); x.me.how = 'рачно'; x.me.t = now; x.end = now; return true; }
export const live = A => A.list.filter(x => !x.me.dead || !x.tw.dead || (x.fx && !x.fx.dead));           // the twin, and how far the price goes, run on after his side is over
export function stats(A) {
  const z = A.list.filter(x => x.me.R != null), n = z.length; if (!n) return { n: 0 }; const avg = a => a.reduce((s, v) => s + v, 0) / a.length, R = z.map(x => x.me.R), both = z.filter(x => x.tw.R != null); let sd = 7; const rnd = () => (sd = sd * 16807 % 2147483647) / 2147483647;
  const boot = a => { const o = []; for (let q = 0; q < 1000; q++) { let s = 0; for (let i = 0; i < a.length; i++) s += a[Math.floor(rnd() * a.length)]; o.push(s / a.length); } o.sort((p, q) => p - q); return [o[50], o[949]]; };
  const m = z.map(x => x.me.best).sort((a, b) => a - b), s = { n, avg: avg(R), win: R.filter(v => v > 0).length / n, sum: R.reduce((a, b) => a + b, 0), best: m[Math.floor(n / 2)], fx: null, tw: both.length ? avg(both.map(x => x.tw.R)) : null }; if (z.some(x => x.fx)) { const f = z.filter(x => !x.fx || x.fx.R != null); if (f.length) s.fx = avg(f.map(x => x.fx ? x.fx.R : x.me.R)); } if (n >= 10) s.ci = boot(R); if (both.length >= 10) s.diff = boot(both.map(x => x.me.R - x.tw.R)); return s;
}
const sg = (v, k = 2) => (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(k) + 'R';
export function verdict(s) {
  if (s.n < GOAL) return `Уште ${GOAL - s.n} до првиот заклучок.`; const up = s.ci[0] > 0, dn = s.ci[1] < 0, eye = s.diff && s.diff[0] > 0;
  return up && eye ? '✅ Твоето око засега дава предност: и просекот и разликата со обратната страна се над нула. Прати му го ова на Claude.' : dn ? '❌ Просекот е под нула. Не тргувај вакви идеи со пари.' : 'Не е докажано. Не се разликува сигурно од случаен влез.';
}
export function report(A, esc, fp, now) {
  const nm = x => `${esc(x.c)} ${x.side === 'L' ? 'лонг' : 'шорт'}`, d = x => x.side === 'L' ? 1 : -1, op = A.list.filter(x => x.me.R == null), s = stats(A), dn = A.list.filter(x => x.me.R != null).slice(-5).reverse();
  let t = '💡 <b>ТВОИ ИДЕИ · ХАРТИЈА</b>'; if (op.length) t += '\n\nОтворени:\n' + op.map(x => `• ${nm(x)} од ${fp(x.e)}, SL ${fp(levels(x).sl)}, TP ${fp(levels(x).tp)}${x.px ? ` · сега ${sg((x.px - x.e) * d(x) / x.r, 1)}` : ''}`).join('\n');
  if (dn.length) t += '\n\nПоследни:\n' + dn.map(x => `• ${nm(x)} <b>${sg(x.me.R, 1)}</b> (${x.me.how})`).join('\n');
  if (!s.n) return t + (op.length ? '' : '\n\nНема уште.') + `\n\nКога гледаш сетап, веднаш: <code>/ideja magma long</code>\nСо свој стоп: <code>/ideja magma long sl 3.26 tp 5.5</code>\nПодоцна: <code>/ideja magma tp 5.5</code> · <code>/ideja magma sl 4.2</code>`;
  t += `\n\n<b>${s.n}/${GOAL}</b> · просек <b>${sg(s.avg)}</b> · добивка ${(s.win * 100).toFixed(0)}% · вкупно ${sg(s.sum, 1)}`; if (s.ci) t += `\n90% опсег ${sg(s.ci[0])} до ${sg(s.ci[1])}`; if (s.fx != null) t += `\nДа држеше секогаш до 2R или SL: ${sg(s.fx)}`; if (s.tw != null) t += `\nОбратната страна: ${sg(s.tw)}`; t += `\nНајдалеку во твоја корист (средина): ${sg(s.best, 1)}`; if (A.undone) t += `\nОткажани: ${A.undone}`;
  return t + '\n\n' + verdict(s) + '\nСо провизии, без пари.';
}
