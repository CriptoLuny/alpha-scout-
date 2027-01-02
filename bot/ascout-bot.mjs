// aSCOUT Telegram bot v2.1 (📒 signal log -> GitHub bot/log/events.json, /log; igsync.js optional: bot keeps running without it; 🟢 IGN SYNC / 🔴 DMP SYNC 4h+1D + /syncstats, ⚡ EARLY alarm off; 🧭 КОНТИНУИТЕТ: phase + story per coin, /story /ct /ctstats; 🔥⚡🧯 ALARM + /igstats trade-variant sims, B-flag split incl. TP1 1-2R, /why, /near, /nearstats, quiet hours) - runs the REAL aSCOUT page (GitHub Pages) in headless Chromium.
// Every build you commit is picked up on the next full scan: zero porting, same logic as the phone.
// Cycle per 15m bar:  close-PRE_MIN -> full scan (shortlist)  |  close+DELAY_SEC -> CLEAN15 on the
// just-closed bar -> A/B alerts (+ Setups v2 GO/WATCH gate via suGate).
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import * as CTM from './continuity.mjs';
import * as DOS from './dossier.mjs';   // 🔎 ДОСИЕ (2026-12-21)   // 🧭 КОНТИНУИТЕТ (2026-11-30)
// 🟢 IGN SYNC engine (2026-12-01), shared with index.html -> globalThis.IGS. Optional (v2.0.1): if igsync.js
// is missing/broken the bot keeps running (CLEAN15, ALARM, 🧭) and only IGN SYNC is off with a ⚠️ message.
let IGS = null, IGS_ERR = '';
try { await import('./igsync.js'); IGS = globalThis.IGS || null; if (!IGS) IGS_ERR = 'igsync.js не го постави IGS'; }
catch (e) { IGS_ERR = String(e && e.message || e).slice(0, 160); console.error('IGN SYNC off:', IGS_ERR); }
const IGS_WARN = () => `⚠️ IGN SYNC е исклучен: фали или е расипан <code>igsync.js</code> (${esc(IGS_ERR)}).\nПоправка на серверот:\n<code>curl -fsSL -o setup.sh https://raw.githubusercontent.com/CriptoLuny/alpha-scout-/main/bot/setup.sh &amp;&amp; bash setup.sh</code>`;

// 🛡 ЧУВАР + 📏 1R (2026-12-24). Optional like igsync: without guard.mjs the bot keeps running.
let GRD = null, GRD_ERR = '';
let PLN = null, TRD = null, TRD_ERR = '';
try { GRD = await import('./guard.mjs'); PLN = await import('./planner.mjs'); } catch (e) { GRD_ERR = String(e && e.message || e).slice(0, 160); console.error('guard off:', GRD_ERR); }
try { TRD = await import('./trader.mjs'); } catch (e) { TRD_ERR = String(e && e.message || e).slice(0, 160); console.error('trader off:', TRD_ERR); }
let AUT = null; try { AUT = await import('./auto.mjs'); } catch (e) { console.error('auto off:', e?.message); }   // 🤖 paper only
let IDE = null; try { IDE = await import('./idea.mjs'); } catch (e) { console.error('idea off:', e?.message); }   // 💡 paper only

// ---------- ENV ----------
const DIR = path.dirname(new URL(import.meta.url).pathname);
(function loadEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
})(path.join(DIR, '.env'));

const CFG = {
  token: process.env.BOT_TOKEN || '',
  chatId: process.env.CHAT_ID || '',
  pageUrl: process.env.PAGE_URL || 'https://criptoluny.github.io/alpha-scout-/',
  preMin: +(process.env.PRE_MIN || 7),            // full scan starts this many min before the close
  delaySec: +(process.env.DELAY_SEC || 15),       // CLEAN15 runs this many sec after the close
  cooldownMin: +(process.env.COOLDOWN_MIN || 60), // same coin+side silence
  scanTimeoutMin: +(process.env.SCAN_TIMEOUT_MIN || 12),
  trackBars: +(process.env.TRACK_BARS || 16),
  alarmReloadH: +(process.env.ALARM_RELOAD_H || 6),  // the ALARM tab keeps its 90-min ticker memory; reload only this often or on a new build     // forward window for 9/10 + A/B tracking (16 x 15m = 4h)
  quiet: process.env.QUIET ?? 'off',               // e.g. 01:00-08:30 (Europe/Skopje) = no alerts in that window
};
if (!CFG.token) { console.error('BOT_TOKEN missing in .env'); process.exit(1); }
const BAR = 15 * 60e3;

// ---------- STATE ----------
const STATE_FILE = path.join(DIR, 'state.json');
const state = Object.assign({ offset: 0, chatId: '', muteUntil: 0, strict: false, near: false, alarm: true, alarmBoth: false, igSent: {}, igLog: {}, igTrack: [], sent: {}, nearSent: {}, diag: [], track: [], trackSeen: {}, lastFull: null, lastClean: null, errNotified: false, ct: {}, ctEv: [], ctDay: '', ctOn: true, ctFavs: [], ctLast: 0, igsOn: true, igsMode: 'all', igsSent: {}, igsTrack: [], igsSkip: [], igsLast: null, earlyOn: false },
  (() => { try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); } catch { return {}; } })());
if (CFG.chatId) state.chatId = CFG.chatId;
if (state.quiet === undefined) state.quiet = /^off$/i.test(CFG.quiet) ? null : CFG.quiet;
const save = () => { try { fs.writeFileSync(STATE_FILE, JSON.stringify(state)); } catch (e) { console.error('state', e.message); } };

// ---------- 📒 SIGNAL LOG -> GitHub (bot v2.1, 2026-12-10) ----------
// Every signal the bot produces (CLEAN15 A/B, 🔥 ПАЛИ / RUN / ⚡ EARLY / 🧯 ГАСИ, 🟢 IGN / 🔴 DMP SYNC, 🧭 phase
// changes) is logged here, ALSO during /quiet, /mute and with /sync off (sent:false). After every 15m CLEAN15
// cycle the last LOG_HOURS (48h) + outcomes are committed as bot/log/events.json to the branch GH_BRANCH
// (default botlog, so main / GitHub Pages is not rebuilt every 15 min). Claude's scheduled digest reads:
//   https://raw.githubusercontent.com/CriptoLuny/alpha-scout-/botlog/bot/log/events.json
// .env: GH_TOKEN = fine-grained token, only repo alpha-scout-, permission Contents: Read and write.
const GH = {
  token: process.env.GH_TOKEN || '',
  repo: process.env.GH_REPO || 'CriptoLuny/alpha-scout-',
  branch: process.env.GH_BRANCH || 'botlog',
  file: process.env.GH_LOG_PATH || 'bot/log/events.json',
  hours: +(process.env.LOG_HOURS || 48),
};
const BOT_VER = '2.1';
const BUILD = '02.01-2';      // changed with every push: in the start message and in /trade, so an update that did not land is seen at once
if (!Array.isArray(state.evLog)) state.evLog = [];
if (!state.evSeen) state.evSeen = {};
if (!state.ghLog) state.ghLog = { last: 0, ok: 0, err: '', n: 0 };
let evDirty = false;
const r6 = v => (v == null || !isFinite(+v)) ? null : +(+v).toPrecision(6);
const skIso = ts => new Date(ts).toLocaleString('sv-SE', { timeZone: 'Europe/Skopje' }).slice(0, 16);   // 2026-12-10 08:05
function evlog(e) {
  const t = e.t || Date.now();
  state.evLog.push({ t, sk: skIso(t), ...e });
  const cut = Date.now() - 7 * 86400e3;
  state.evLog = state.evLog.filter(x => x.t >= cut).slice(-5000);
  evDirty = true;
}
// CLEAN15 rows repeat every bar while the setup lives: log a coin+side again only after COOLDOWN_MIN or on an upgrade
function evClean(rows, sent) {
  const now = Date.now();
  for (const x of rows) {
    const k = x.coin + ':' + x.side, p = state.evSeen[k];
    const better = p && ((p.grade === 'B' && x.grade === 'A') || (p.go !== 'GO' && x.go === 'GO'));
    if (p && now - p.ts < CFG.cooldownMin * 60e3 && !better) continue;
    state.evSeen[k] = { ts: now, grade: x.grade, go: x.go };
    evlog({ type: 'CLEAN15', t: x.closeT || now, coin: x.coin, side: x.side, grade: x.grade, go: x.go, mode: x.mode,
      entry: x.entry, et: x.et, sl: x.sl, slAtr: r6(x.slAtr), tp1: x.tp1, rr: r6(x.rr), tp2: x.tp2, lev: x.lev,
      trend: x.trend, votes: x.votes, loc: x.loc, score: x.score, alpha: !!x.alpha, fav: !!x.fav,
      flags: x.flags, why: x.why, sent: sent.has(x) });
  }
  for (const k in state.evSeen) if (now - state.evSeen[k].ts > 24 * 3600e3) delete state.evSeen[k];
}
function evAlarm(e, sent) {
  const base = { t: e.t || Date.now(), coin: e.coin, px: r6(e.pxN), score: e.score, chg24: r6(e.chg24), sent };
  if (e.kind === 'GASI') return evlog({ type: 'GASI', side: 'S', ...base, peak: r6(e.peakN), legLow: r6(e.legLowN), leg: r6(e.leg), dd: r6(e.dd), ddAtr: r6(e.ddAtr),
    retr: r6(e.retr), barsNoHigh: e.sp, taker: r6(e.taker), obvDiv: e.obvDiv, adDiv: e.adDiv, oiFromPeakPct: r6(e.oiChg), trapped: e.trapped, unwind: e.unwind,
    f236: r6(e.f236N), f382: r6(e.f382N), f5: r6(e.f5N) });
  const up = e.dir > 0;
  let lv = null;
  if (e.kind === 'RUN' && up && e.loN > 0 && e.pxN > e.loN) { const leg = e.pxN - e.loN; lv = { sl: r6(e.pxN + 0.236 * leg), tp1: r6(e.pxN - 0.382 * leg), tp2: r6(e.pxN - 0.5 * leg) }; }
  return evlog({ type: e.kind === 'IGNITE' ? 'PALI' : e.kind, side: up ? 'L' : 'S', ...base, phase: e.phase, d5: r6(e.d5), d15: r6(e.d15),
    baseLo: r6(e.loN), baseHi: r6(e.hiN), volX: r6(e.volX), barX: r6(e.barX), brk: r6(e.brk), oiPct: r6(e.oi), taker: r6(e.taker),
    obv: e.obv, ad: e.ad, chase: e.chase || '', shortPlan: lv });
}
function evOutcomes(cut) {
  const c15 = (state.track || []).filter(x => x.t0 >= cut && x.res && /^(A|B)/.test(x.gate)).map(x => ({ t: x.t0, sk: skIso(x.t0), coin: x.coin, side: x.side, gate: x.gate,
    entry: r6(x.entry), sl: r6(x.sl), tp1: r6(x.tp1), tp2: r6(x.tp2), res: x.res.res, tp2hit: !!x.res.tp2, R: x.res.R }));
  const alarms = (state.igTrack || []).filter(x => x.t >= cut && x.sims).map(x => {
    const z = x.sims.A || x.sims.R1 || x.sims.P;
    return { t: x.t, sk: skIso(x.t), type: x.kind === 'IGNITE' ? 'PALI' : x.kind, coin: x.coin, px: r6(x.px), sim: z ? { v: x.sims.A ? 'A' : x.sims.R1 ? 'R1' : 'P', res: z.res, tp2hit: !!z.tp2, R: z.R } : null,
      after4h: x.res && !x.res.na ? { up: r6(x.res.up4), dn: r6(x.res.dn4), end: r6(x.res.end4) } : null };
  });
  const sync = (state.igsTrack || []).filter(x => x.t >= cut && (x.m?.d1 || x.sim)).map(x => ({ t: x.t, sk: skIso(x.t), type: x.side === 'L' ? 'IGN' : 'DMP', tf: x.tf, coin: x.coin, px: r6(x.px),
    d1: x.m?.d1 ? { fav: r6(x.m.d1.fav), adv: r6(x.m.d1.adv), end: r6(x.m.d1.end) } : null, sim: x.done && x.sim ? { res: x.sim.res, R: x.sim.Rnet ?? null } : null }));
  const sum = a => ({ n: a.length, TP: a.filter(x => (x.res || x.sim?.res) === 'TP1').length, SL: a.filter(x => (x.res || x.sim?.res) === 'SL').length });
  return { clean15: c15, alarms, sync, summary: { clean15: sum(c15), alarms: sum(alarms.map(x => ({ res: x.sim?.res }))) } };
}
function evDoc() {
  const now = Date.now(), cut = now - GH.hours * 3600e3, ev = state.evLog.filter(x => x.t >= cut).sort((a, b) => b.t - a.t);
  const counts = {}; for (const x of ev) counts[x.type] = (counts[x.type] || 0) + 1;
  return {
    bot: 'aSCOUT @ascout_luni_bot', botVer: BOT_VER, scanner: state.lastFull ? { ver: state.lastFull.ver, code: state.lastFull.code, build: state.lastFull.build } : null,
    generated: new Date(now).toISOString(), generatedSk: skIso(now), tz: 'Europe/Skopje', windowH: GH.hours,
    settings: { alarm: !!state.alarm, sync: state.igsOn !== false, ct: state.ctOn !== false, quiet: state.quiet || null, strict: !!state.strict },
    note: 'sent=false: logged but not sent to Telegram (quiet/mute/off/cooldown). Prices are Binance USDT-M last. t = ms UTC, sk = Skopje time.',
    counts, events: ev, outcomes: evOutcomes(cut),
  };
}
let ghSha = null, ghBusy = false;
async function ghApi(method, p, body) {
  const r = await fetch(`https://api.github.com/repos/${GH.repo}${p}`, { method, signal: AbortSignal.timeout(20000),
    headers: { authorization: `Bearer ${GH.token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'ascout-bot', ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  return { status: r.status, j };
}
async function ghEnsureBranch() {
  const b = await ghApi('GET', `/git/ref/heads/${encodeURIComponent(GH.branch)}`);
  if (b.status === 200) return;
  const repo = await ghApi('GET', '');
  const def = repo.j?.default_branch || 'main', m = await ghApi('GET', `/git/ref/heads/${def}`);
  if (m.status !== 200) throw new Error(`GitHub ${m.status}: ${m.j?.message || 'нема пристап до репото'}`);
  const c = await ghApi('POST', '/git/refs', { ref: `refs/heads/${GH.branch}`, sha: m.j.object.sha });
  if (c.status !== 201) throw new Error(`GitHub branch ${c.status}: ${c.j?.message || ''}`);
  log('gh: branch created', GH.branch);
}
async function publishLog(force) {
  if (!GH.token || ghBusy || (!evDirty && !force && Date.now() - state.ghLog.last < 3600e3)) return null;
  ghBusy = true;
  try {
    const doc = evDoc(), content = Buffer.from(JSON.stringify(doc, null, 1)).toString('base64');
    for (let attempt = 0; attempt < 2; attempt++) {
      if (!ghSha) {
        const g = await ghApi('GET', `/contents/${GH.file}?ref=${encodeURIComponent(GH.branch)}`);
        if (g.status === 200) ghSha = g.j.sha;
        else if (g.status === 404) { await ghEnsureBranch(); ghSha = ''; }
        else throw new Error(`GitHub ${g.status}: ${g.j?.message || ''}`);
      }
      const p = await ghApi('PUT', `/contents/${GH.file}`, { message: `bot log ${doc.generatedSk} (${doc.events.length} ev)`, content, branch: GH.branch, ...(ghSha ? { sha: ghSha } : {}) });
      if (p.status === 200 || p.status === 201) {
        ghSha = p.j.content.sha; evDirty = false;
        state.ghLog = { last: Date.now(), ok: Date.now(), err: '', n: doc.events.length }; save();
        log('gh: log published', doc.events.length);
        return doc.events.length;
      }
      if (p.status === 409 || p.status === 422) { ghSha = null; continue; }   // stale sha -> refetch once
      throw new Error(`GitHub ${p.status}: ${p.j?.message || ''}`);
    }
    throw new Error('GitHub: sha конфликт');
  } catch (e) {
    const first = !state.ghLog.err;
    state.ghLog = { ...state.ghLog, last: Date.now(), err: String(e.message).slice(0, 160) }; save();
    log('gh', e.message);
    if (first && !inQuiet()) send('⚠️ 📒 Дневникот не се качи на GitHub: ' + esc(e.message) + '\nПровери GH_TOKEN во .env (Contents: Read and write за alpha-scout-) · /log');
    return null;
  } finally { ghBusy = false; }
}
const logStatus = () => !GH.token ? '📒 Дневник: само локално (нема GH_TOKEN во .env)'
  : `📒 Дневник → ${esc(GH.repo)}@${esc(GH.branch)} · ${state.ghLog.ok ? 'качен ' + hhmm(state.ghLog.ok) + ' · ' + state.ghLog.n + ' настани/' + GH.hours + 'h' : 'уште не е качен'}${state.ghLog.err ? '\n⚠️ ' + esc(state.ghLog.err) : ''}`;

// ---------- UTILS ----------
const sleep = ms => new Promise(r => setTimeout(r, Math.max(0, ms)));
const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const hhmm = (ts = Date.now()) => new Date(ts).toLocaleTimeString('mk-MK', { timeZone: 'Europe/Skopje', hour: '2-digit', minute: '2-digit' });
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
// quiet hours, local Europe/Skopje time, window may cross midnight
function skMin(ts = Date.now()) {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Skopje', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(ts);
  return +p.find(x => x.type === 'hour').value * 60 + +p.find(x => x.type === 'minute').value;
}
function parseQuiet(q) {
  const m = /^(\d{1,2}):?(\d{2})\s*-\s*(\d{1,2}):?(\d{2})$/.exec(String(q || '').trim());
  if (!m) return null;
  const a = +m[1] * 60 + +m[2], b = +m[3] * 60 + +m[4];
  return (a < 1440 && b < 1440 && a !== b) ? { a, b } : null;
}
function inQuiet(ts = Date.now()) {
  const w = parseQuiet(state.quiet); if (!w) return false;
  const t = skMin(ts);
  return w.a < w.b ? (t >= w.a && t < w.b) : (t >= w.a || t < w.b);
}
const withTimeout = (p, ms, what) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(what + ' timeout')), ms))]);

// one page job at a time (scan, clean, commands never overlap inside the page)
let queue = Promise.resolve(), queueLen = 0;
function job(fn) {
  queueLen++;
  const p = queue.then(fn, fn).finally(() => queueLen--);
  queue = p.catch(() => {});
  return p;
}

// ---------- BROWSER ----------
let ctx = null, page = null, apage = null, pageInfo = null, ctxAlive = false;
let pageOk = false;   // 2026-12-24: the scanner is really loaded in `page`. A failed load leaves a blank tab, and scans on it gave "S is not defined".
function hookPage(p, tag) {
  p.on('dialog', d => d.dismiss().catch(() => {}));
  p.on('pageerror', e => log(tag + ' pageerror', e.message));
  p.on('crash', () => { log(tag + ' crash'); if (p === page) page = null; if (p === apage) apage = null; });
}
async function ensureBrowser() {
  if (!ctx || !ctxAlive) {
    try { await ctx?.close(); } catch {}
    ctx = await chromium.launchPersistentContext(path.join(DIR, 'profile'), {
      headless: true, locale: 'mk-MK', timezoneId: 'Europe/Skopje', viewport: { width: 430, height: 900 },
      args: ['--disable-dev-shm-usage', '--no-sandbox'],
    });
    ctxAlive = true; page = null; apage = null;
    ctx.on('close', () => { ctxAlive = false; page = null; apage = null; });
    const first = ctx.pages()[0];
    if (first) { page = first; hookPage(page, 'main'); }
  }
  if (!page || page.isClosed()) { page = await ctx.newPage(); hookPage(page, 'main'); }
}
async function loadPage() {
  pageOk = false;
  await ensureBrowser();
  await page.goto(CFG.pageUrl + (CFG.pageUrl.includes('?') ? '&' : '?') + 'bot=' + Date.now(), { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => typeof doScan === 'function' && typeof evalClean15 === 'function' && typeof suGate === 'function', null, { timeout: 60000 });
  pageInfo = await page.evaluate(() => {
    startBuildClean = function () {};   // the bot drives CLEAN15 itself, on the closed bar
    S.tf = '15m'; S.filters.clear(); S.srch = ''; S.srchList = []; S.abort = false;
    if (typeof IGA === 'object') IGA.on = false;   // ALARM runs only in its own tab (not reloaded every bar)
    return { ver: APP_VER, code: APP_CODENAME, build: APP_BUILD };
  });
  pageOk = true;
}
async function inPage(fn, arg) {
  if (!page || !pageOk) await loadPage();
  try { return await page.evaluate(fn, arg); }
  catch (e) { if (/closed|crash|Target|detached/i.test(e.message)) { page = null; await loadPage(); return page.evaluate(fn, arg); } throw e; }
}

// ---------- SCANS ----------
async function fullScan() {
  const t0 = Date.now();
  await loadPage();   // fresh page every bar = always your latest commit
  const r = await withTimeout(inPage(async () => { await doScan(); return { n: S.signals.length, uni: Object.keys(_tMap).length }; }), CFG.scanTimeoutMin * 60e3, 'full scan');
  if (!r.n) throw new Error('scan returned 0 signals (Binance API?)');
  state.lastFull = { ts: Date.now(), dur: Date.now() - t0, ...r, ...pageInfo };
  try { state.ctFavs = await page.evaluate(() => (typeof S === 'object' && S.favorites) ? [...S.favorites] : []); } catch {}
  try { state.lastTop = await page.evaluate(() => (typeof S === 'object' && Array.isArray(S.signals)) ? S.signals.slice().sort((a, b) => (b.score || 0) - (a.score || 0)).slice(0, 30).map(x => x.coin) : []); } catch {}   // 🔎 2026-12-21
  try { const rg = await page.evaluate(() => (typeof REG === 'object' && REG.breadth != null) ? { b: REG.breadth, ts: REG.ts || Date.now() } : null); if (rg) state.ctReg = { ...rg, at: Date.now() }; } catch {}   // 2026-12-07 for /ctstats OFF/ON
  try { state.igsSkip = await page.evaluate(() => Object.keys(_tMap).filter(c => (typeof isTradFi === 'function' && isTradFi(c)) || (typeof blockReason === 'function' && blockReason(c)))); } catch {}
  save();
  try { const mk = await page.evaluate(() => typeof _ignMkt === 'object' ? _ignMkt : null); if (mk && apage && !apage.isClosed()) await apage.evaluate(m => { _ignMkt = m; }, mk); } catch {}
  log('full', state.lastFull);
  return r;
}

async function cleanCycle() {
  const t0 = Date.now();
  if (!state.lastFull || !page || !pageOk) await fullScan();
  const r = await withTimeout(inPage(async () => {
    S.abort = false;
    await buildClean();
  const f = x => x == null ? '—' : fmt(x);
  const rows = [];
  for (const r of Object.values(_clean)) {
    if (r.grade === 'WAIT') continue;
    const L = r.best === 'L', sd = L ? r.L : r.S, g = suGate(r, L ? 'bull' : 'bear');
    const sig = S.signals.find(s => s.coin === r.coin);
    rows.push({ coin: r.coin, grade: r.grade, side: r.best, mode: sd.mode, entry: f(sd.entry), et: sd.entryType, sl: f(sd.sl), slAtr: sd.slAtr,
      tp1: f(sd.tp1), rr: sd.rr, tp2: f(sd.tp2), entryN: sd.entry, slN: sd.sl, tpN: [sd.tp1, sd.tp2], lev: sd.maxLev, flags: sd.flags || [], go: g.status, why: g.why || [],
      trend: r.st?.trend || '', votes: r.st?.votes ?? '', loc: r.st?.loc || '', closeT: r.barT + 15 * 60e3,
      score: sig?.score ?? null, alpha: isAlpha(r.coin), fav: isFav(r.coin) });
  }
  // gate diagnostics for every evaluated coin and side (WAIT included)
  const diag = [];
  for (const r of Object.values(_clean)) {
    for (const sd of [r.L, r.S]) {
      if (!sd || !sd.gates) continue;
      diag.push({ coin: r.coin, side: sd.dir === 'long' ? 'L' : 'S', mode: sd.mode || null, closeT: r.barT + 15 * 60e3,
        entry: sd.entry ?? null, et: sd.entryType || null, sl: sd.sl ?? null, tp1: sd.tp1 ?? null, tp2: sd.tp2 ?? null,
        rr: sd.rr ?? null, nflags: (sd.flags || []).length, flags: (sd.flags || []).map(f => String(f).slice(0, 60)),
        ok: sd.gates.map(g => g.ok ? 1 : 0),
        na: sd.gates.filter(g => /n\/a/.test(g.note || '')).map(g => g.id),
        fails: sd.gates.filter(g => !g.ok).map(g => ({ id: g.id, note: String(g.note || '').slice(0, 70) })) });
    }
  }
  return { rows, k: cleanCounts(), diag };
  }), 5 * 60e3, 'CLEAN15');
  r.rows.sort((a, b) => (a.go === 'GO' ? 0 : 1) - (b.go === 'GO' ? 0 : 1) || a.grade.localeCompare(b.grade) || b.rr - a.rr);
  state.lastClean = { ts: Date.now(), dur: Date.now() - t0, ...r.k };
  recordDiag(r);
  save();
  log('clean', state.lastClean);
  return r;
}

// ---------- DIAGNOSTICS ----------
const GNAME = ['Тренд 1h', 'Локација', 'Тригер', 'OI◆', 'CVD/Taker', 'Моментум', 'Компресија', 'Crowding', 'Ризик', 'Замка'];
function recordDiag(r) {
  lastDiag = {}; lastDiagT = Date.now(); for (const d of r.diag || []) (lastDiag[d.coin] ||= {})[d.side] = { n: d.ok.reduce((a, b) => a + b, 0), fails: d.ok.map((v, i) => v ? 0 : i + 1).filter(Boolean), flags: d.flags, mode: d.mode || '' };
  const closeT = r.rows[0]?.closeT || Math.floor(Date.now() / BAR) * BAR;
  const fail = Array(10).fill(0), single = Array(10).fill(0), na = Array(10).fill(0), pc = Array(11).fill(0);
  const near = [];
  for (const d of r.diag || []) {
    const pass = d.ok.reduce((a, b) => a + b, 0);
    pc[pass]++;
    d.ok.forEach((v, j) => { if (!v) fail[j]++; });
    d.na.forEach(id => { const j = +id.slice(1) - 1; if (j >= 0 && j < 10) na[j]++; });
    if (pass === 9) single[d.ok.indexOf(0)]++;
    if (pass >= 8) near.push({ coin: d.coin, side: d.side, mode: d.mode, pass, fails: d.fails });
  }
  near.sort((a, b) => b.pass - a.pass);
  // forward tracking: every 9/10 and every A/B side with a complete geometry
  const now = Date.now();
  for (const d of r.diag || []) {
    const pass = d.ok.reduce((a, b) => a + b, 0);
    if (pass < 9 || d.entry == null || d.sl == null || d.tp1 == null) continue;
    const L = d.side === 'L';
    if (L ? !(d.sl < d.entry && d.tp1 > d.entry) : !(d.sl > d.entry && d.tp1 < d.entry)) continue;
    const k = d.coin + ':' + d.side, p = state.trackSeen[k];
    if (p && now - p < CFG.cooldownMin * 60e3) continue;
    state.trackSeen[k] = now;
    const softFlush = (d.flags || []).some(f => /мал flush/i.test(f));
    const tp1only = (d.flags || []).some(f => /без TP2/i.test(f));   // scanner 2026-11-26-a: SWEEP TP1 1-2R without TP2 >= 2R
    const gate = pass === 10 ? (d.nflags ? (softFlush ? 'B·мал flush' : tp1only ? 'B·TP1 1-2R' : 'B') : 'A') : d.fails[0].id;
    state.track.push({ coin: d.coin, side: d.side, mode: d.mode || '—', gate, note: pass === 10 ? '' : d.fails[0].note,
      t0: d.closeT, entry: d.entry, et: d.et, sl: d.sl, tp1: d.tp1, tp2: d.tp2, rr: d.rr, res: null });
  }
  for (const k in state.trackSeen) if (now - state.trackSeen[k] > 24 * 3600e3) delete state.trackSeen[k];
  state.track = state.track.filter(x => now - x.t0 < 7 * 24 * 3600e3);
  state.diag.push({ t: closeT, n: (r.diag || []).length, A: r.k.A, B: r.k.B, fail, single, na, pc, near: near.slice(0, 12) });
  const cut = Date.now() - 72 * 3600e3;
  state.diag = state.diag.filter(x => x.t >= cut);
  r.near9 = near.filter(x => x.pass === 9);
}
function whyReport(hours) {
  const cut = Date.now() - hours * 3600e3, D = state.diag.filter(x => x.t >= cut);
  if (!D.length) return 'Уште нема податоци. Дијагнозата собира од ажурирањето наваму (секоја 15m свеќа).';
  const fail = Array(10).fill(0), single = Array(10).fill(0), na = Array(10).fill(0), pc = Array(11).fill(0);
  let n = 0, A = 0, B = 0; const near = [];
  for (const x of D) {
    n += x.n; A += x.A; B += x.B;
    x.fail.forEach((v, j) => fail[j] += v); x.single.forEach((v, j) => single[j] += v);
    x.na.forEach((v, j) => na[j] += v); (x.pc || []).forEach((v, j) => pc[j] += v);
    x.near.forEach(z => near.push({ ...z, t: x.t }));
  }
  const pct = v => n ? Math.round(v / n * 100) : 0;
  const order = [...Array(10).keys()].sort((a, b) => fail[b] - fail[a]);
  let t = `<b>🔎 CLEAN15 дијагноза · ${hours}h</b>\n${D.length} свеќи · ${n} проверки (коин×страна) · A${A} B${B}\n\n`;
  t += '<b>Колку често паѓа секој гејт</b>\n' + order.map(j => `G${j + 1} ${GNAME[j]} ${pct(fail[j])}%`).join('\n');
  t += '\n\n<b>Колку гејтови поминуваат</b>\n' + [10, 9, 8, 7, 6].map(k => `${k}/10: ${pc[k]}`).join(' · ') + ` · ≤5: ${pc.slice(0, 6).reduce((a, b) => a + b, 0)}`;
  const sg = order.filter(j => single[j]).map(j => `G${j + 1}×${single[j]}`);
  t += '\n\n<b>9/10 — единствен блокер</b>\n' + (sg.length ? sg.join(' · ') : 'нема');
  const nas = [...Array(10).keys()].filter(j => na[j]).map(j => `G${j + 1} ${pct(na[j])}%`);
  t += '\n\n<b>Податоци n/a</b> ' + (nas.length ? '⚠️ ' + nas.join(' · ') : '✅ нема');
  const top = near.filter(z => z.pass === 9).sort((a, b) => b.t - a.t).slice(0, 8);
  if (top.length) t += '\n\n<b>Најблиску (9/10)</b>\n' + top.map(z =>
    `${hhmm(z.t)} ${esc(z.coin)} ${z.side === 'L' ? '▲' : '▼'} ✗${esc(z.fails[0].id)} ${esc(z.fails[0].note)}`).join('\n');
  return t;
}
function nearCard(z) {
  return `👀 9/10 · ${esc(z.coin)}.P ${z.side === 'L' ? '▲ LONG' : '▼ SHORT'}${z.mode ? ' · ' + esc(z.mode) : ''}\n✗ ${esc(z.fails[0].id)} ${esc(z.fails[0].note)}`;
}

// ---------- FORWARD TRACKING ----------
async function bklines(sym, start, limit) {
  try {
    const r = await fetch(`https://fapi.binance.com/fapi/v1/klines?symbol=${sym}&interval=15m&startTime=${start}&limit=${limit}`, { signal: AbortSignal.timeout(10000) });
    return r.ok ? await r.json() : null;
  } catch { return null; }
}
// first touch inside the window; a bar that touches both SL and TP counts as SL (conservative)
function judge(x, kl) {
  const L = x.side === 'L', risk = Math.abs(x.entry - x.sl);
  let filled = x.et !== 'LIMIT', res = 'NONE', tp2 = false, mfe = 0, mae = 0, last = null;
  for (const k of kl) {
    const hi = +k[2], lo = +k[3], cl = +k[4];
    if (!filled) { if (L ? lo <= x.entry : hi >= x.entry) filled = true; else continue; }
    mfe = Math.max(mfe, (L ? hi - x.entry : x.entry - lo) / risk);
    mae = Math.max(mae, (L ? x.entry - lo : hi - x.entry) / risk);
    last = cl;
    const hitSL = L ? lo <= x.sl : hi >= x.sl, hitTP1 = L ? hi >= x.tp1 : lo <= x.tp1;
    const hitTP2 = x.tp2 != null && (L ? hi >= x.tp2 : lo <= x.tp2);
    if (res === 'NONE') { if (hitSL) { res = 'SL'; break; } if (hitTP1) { res = 'TP1'; if (hitTP2) { tp2 = true; break; } continue; } }
    if (res === 'TP1') { if (hitTP2) { tp2 = true; break; } if (L ? lo <= x.entry : hi >= x.entry) break; }   // back to BE after TP1
  }
  if (!filled) return { res: 'NOFILL', tp2: false, mfe: 0, mae: 0, R: 0 };
  const endR = last == null ? 0 : (L ? last - x.entry : x.entry - last) / risk;
  // 50% at TP1, the rest at TP2 or back at the entry. Until 29.12 a TP2 counted for the whole position AND a TP1 for the whole position: too good
  const r1 = Math.abs(x.tp1 - x.entry) / risk, R = res === 'SL' ? -1 : res === 'TP1' ? (r1 + (tp2 ? Math.abs(x.tp2 - x.entry) / risk : 0)) / 2 : endR;
  return { res, tp2, mfe: +mfe.toFixed(2), mae: +mae.toFixed(2), R: +R.toFixed(2) };
}
let tracking = false;
async function resolveTracks() {
  if (tracking) return; tracking = true;
  try {
    const due = state.track.filter(x => !x.res && Date.now() >= x.t0 + CFG.trackBars * BAR + 60e3).slice(0, 40);
    for (const x of due) {
      const kl = await bklines(x.coin + 'USDT', x.t0, CFG.trackBars);
      if (!kl) continue;
      if (!kl.length) { x.res = { res: 'NODATA', R: 0 }; continue; }
      x.res = judge(x, kl);
      await sleep(150);
    }
    if (due.length) save();
  } finally { tracking = false; }
}
function nearStats(hours) {
  const cut = Date.now() - hours * 3600e3;
  const T = state.track.filter(x => x.t0 >= cut && x.res && x.res.res !== 'NODATA');
  const open = state.track.filter(x => x.t0 >= cut && !x.res).length;
  if (!T.length) return `Уште нема завршени случаи (${open} се следат). Секој 9/10 и A/B се проценува ${CFG.trackBars * 15 / 60}h по свеќата.`;
  const g = {};
  for (const x of T) {
    const key = /^(A|B)/.test(x.gate) ? '✅' + x.gate + '·' + x.mode : x.gate + '·' + x.mode;
    (g[key] ||= []).push(x);
  }
  const keys = Object.keys(g).sort((a, b) => g[b].length - g[a].length);
  let t = `<b>📊 Следење 9/10 и A/B · ${hours}h</b>\n${T.length} завршени · ${open} отворени · прозорец ${CFG.trackBars * 15 / 60}h · SL и TP во иста свеќа = SL\n`;
  for (const k of keys) {
    const a = g[k], sl = a.filter(x => x.res.res === 'SL').length, tp = a.filter(x => x.res.res === 'TP1').length;
    const tp2 = a.filter(x => x.res.tp2).length, none = a.filter(x => x.res.res === 'NONE').length, nf = a.filter(x => x.res.res === 'NOFILL').length;
    const filled = a.filter(x => x.res.res !== 'NOFILL'), exp = filled.length ? filled.reduce((s, x) => s + x.res.R, 0) / filled.length : 0;
    const dec = sl + tp;
    let v = 'премалку примери';
    if (dec >= 8) v = k.startsWith('✅') ? (exp > 0 ? 'сетапот носи ✅' : 'сетапот губи ❌')
      : exp > 0.2 ? 'гејтот ЧИНИ ❌ (блокира добитници)' : exp < -0.2 ? 'гејтот ШТИТИ ✅' : 'неутрално ➖';
    t += `\n<b>${esc(k)}</b> · ${a.length}\nSL прв ${sl} · TP1 прв ${tp}${tp2 ? ' (TP2 ' + tp2 + ')' : ''} · ништо ${none}${nf ? ' · непополнет ' + nf : ''}\nПросек ${exp >= 0 ? '+' : ''}${exp.toFixed(2)}R → ${v}\n`;
  }
  const last = [...T].sort((a, b) => b.t0 - a.t0).slice(0, 8);
  t += '\n<b>Последни</b>\n' + last.map(x => `${hhmm(x.t0)} ${esc(x.coin)} ${x.side === 'L' ? '▲' : '▼'} ${esc(x.gate)}·${esc(x.mode)} → ${x.res.res}${x.res.tp2 ? '+TP2' : ''} ${x.res.R >= 0 ? '+' : ''}${x.res.R}R`).join('\n');
  return t;
}

// ---------- FORMAT ----------
// 📏 "1R = $1.28 → отвори 11.3 USDT" (needs /risk)
const usd = v => (v < 0 ? '−$' : '$') + Math.abs(v).toFixed(2);
function sizeTxt(entry, sl, from = '') {
  const R = GRD ? GRD.oneR(state.risk) : 0, z = R ? GRD.sizeFor(entry, sl, R) : null;
  if (!z) return '';
  return `📏 1R = ${usd(R)} → отвори <b>${z.usdt.toFixed(1)} USDT</b>${from}${z.small ? ' ⚠ под минимумот на Binance (~5 USDT)' : ''}`;
}
function card(x) {
  const L = x.side === 'L';
  const tags = [x.alpha ? '🅐' : '', x.fav ? '⭐' : ''].filter(Boolean).join('');
  let t = `✅${x.grade} ${L ? '▲ LONG' : '▼ SHORT'} · <b>${esc(x.coin)}.P</b> · ${x.go === 'GO' ? '🟢GO' : '👁WATCH'}\n` +
    `${esc(x.mode)} · E <b>${esc(x.entry)}</b> ${esc(x.et)}\n` +
    `SL ${esc(x.sl)} (${(+x.slAtr).toFixed(1)}ATR) · TP1 ${esc(x.tp1)} (${(+x.rr).toFixed(1)}R) · TP2 ${esc(x.tp2)} · ≤${x.lev}x\n` +
    `📐 ${esc(x.trend)} ${x.votes > 0 ? '+' : ''}${esc(x.votes)} · ${esc(x.loc)}${x.score != null ? ' · S' + x.score : ''} ${tags}`;
  const sz = sizeTxt(x.entryN, x.slN); if (sz) t += '\n' + sz;
  if (x.flags.length) t += `\n🚩 ${esc(x.flags.join(' · '))}`;
  if (weakC15(x)) t += '\nℹ Слаб вид (мал flush): досега −0.39R во просек. Само информација.';
  if (x.go !== 'GO' && x.why.length) t += `\n⛔ ${esc(x.why.join(' · '))}`;
  t += '\n' + binLinks(x.coin, { label: 'C15' + x.grade, side: L ? 'L' : 'S', t: x.closeT || x.t0 || Date.now() }, x.slN > 0 ? { side: x.side, e: x.entryN, sl: x.slN, tp: x.tpN } : null);
  return t;
}
const head = r => `<b>αSCOUT ${esc(state.lastFull?.ver || '')} ${esc(state.lastFull?.code || '')}</b> · 15m ${hhmm(r.rows[0]?.closeT || Date.now())} · A${r.k.A} B${r.k.B} / ${r.k.n}`;

function fresh(rows) {
  const now = Date.now(), out = [];
  for (const x of rows) {
    if (state.strict && x.go !== 'GO') continue;
    const k = x.coin + ':' + x.side, p = state.sent[k];
    const better = p && ((p.grade === 'B' && x.grade === 'A') || (p.go !== 'GO' && x.go === 'GO'));
    if (p && now - p.ts < CFG.cooldownMin * 60e3 && !better) continue;
    state.sent[k] = { ts: now, grade: x.grade, go: x.go }; out.push(x);
  }
  for (const k in state.sent) if (now - state.sent[k].ts > 24 * 3600e3) delete state.sent[k];
  return out;
}

// ---------- 🔥 ALARM (the page's own IGNITION ALARM, in a second tab) ----------
let aInfo = null, aLoadedAt = 0, aBusy = false, aLastSweep = 0;
async function loadAlarmPage() {
  await ensureBrowser();
  if (!apage || apage.isClosed()) { apage = await ctx.newPage(); hookPage(apage, 'alarm'); }
  await apage.goto(CFG.pageUrl + (CFG.pageUrl.includes('?') ? '&' : '?') + 'alarm=' + Date.now(), { waitUntil: 'domcontentloaded', timeout: 60000 });
  await apage.waitForFunction(() => typeof igSweep === 'function' && typeof IGA === 'object' && typeof igShow === 'function', null, { timeout: 60000 });
  aInfo = await apage.evaluate((both) => {
    IGA.on = true; IGA.both = both; IGA.mute = true; IGA.notif = false;
    window.__igQ = [];
    const orig = igShow;
    igShow = function (list, isStatus) {   // igSweep calls igShow(ev,false) for every new 🔥 / ⚡ event
      try {
        if (!isStatus) (list || []).forEach(r => {
          const g = r.g || {}, ch = (typeof chaseInfo === 'function') ? chaseInfo(r.chg24) : null;
          window.__igQ.push({ kind: g.phase === 'EARLY' ? 'EARLY' : g.phase === 'RUN' ? 'RUN' : 'IGNITE', coin: r.coin, d5: r.d5, d15: r.d15, chg24: r.chg24, t: r.t,
            px: fmt(r.px), lo: fmt(g.baseLo), hi: fmt(g.baseHi), pxN: r.px, loN: g.baseLo, hiN: g.baseHi,
            phase: g.phase, score: g.score, dir: g.dir, volX: g.volX, barX: g.barX, lastX: g.lastX, brk: g.brk, mv: g.mv, oi: g.oi, taker: g.taker,
            obv: !!g.obvOk, ad: !!g.adOk, chase: ch ? ch.tag : '' });
        });
      } catch (e) {}
      return orig.apply(this, arguments);
    };
    if (typeof gaShow === 'function') {   // 🧯 ГАСИ (scanner 2026-11-09-a+)
      const og = gaShow;
      gaShow = function (list) {
        try {
          (list || []).forEach(r => {
            const g = r.g || {};
            window.__igQ.push({ kind: 'GASI', coin: r.coin, t: r.t, chg24: r.chg24, px: fmt(r.px), pxN: r.px, score: g.score,
              peak: fmt(g.peak), peakN: g.peak, legLowN: g.legLow, leg: g.leg, dd: g.dd, ddAtr: g.ddAtr, retr: g.retr, sp: g.sp, taker: g.taker,
              obvDiv: !!g.obvDiv, adDiv: !!g.adDiv, oiChg: g.oiChg, trapped: !!g.trapped, unwind: !!g.unwind, mom: !!g.mom, wick: g.wick,
              f236: fmt(g.f236), f382: fmt(g.f382), f5: fmt(g.f5), f236N: g.f236, f382N: g.f382, f5N: g.f5 });
          });
        } catch (e) {}
        return og.apply(this, arguments);
      };
    }
    _igLast = 0;
    return { build: APP_BUILD, gasi: typeof gaShow === 'function' };
  }, !!state.alarmBoth);
  aLoadedAt = Date.now(); aLastSweep = 0;
  log('alarm tab loaded', aInfo);
}
const pc = v => v == null ? '—' : (v >= 0 ? '+' : '') + (v * 100).toFixed(1) + '%';
const fp = p => !(p > 0) ? '—' : p >= 1000 ? p.toFixed(1) : p >= 1 ? p.toFixed(4) : p >= 0.01 ? p.toFixed(5) : p.toPrecision(4);
// 2026-11-27-b: 📈 link opens charts.html on 15m with this alarm drawn as a marker on its bar (label~L|S~ms)
const chartUrl = (c, label, side, ms) => CFG.pageUrl.replace(/\/?$/, '/') + 'charts.html?tf=15m&s=' + encodeURIComponent(c + 'USDT') +
  (ms > 0 ? '&mk=' + encodeURIComponent(label + '~' + side + '~' + Math.round(ms)) : '');
// 📐 2026-12-24: #pl= draws entry / SL / TP on charts.html. After the #, so the web server never gets the numbers. T = open position, P = plan.
const plHash = z => z && z.e > 0 ? '#pl=' + encodeURIComponent([z.open ? 'T' : 'P', z.side, +(+z.e).toPrecision(7), z.sl > 0 ? +(+z.sl).toPrecision(7) : '', (z.tp || []).filter(v => v > 0).map(v => +(+v).toPrecision(7)).join(','), Math.round(z.t || Date.now())].join('~')) : '';
// href is HTML-escaped (&amp;) and the label is a plain ASCII code (charts.html turns it back into the emoji label):
// a raw '&' and emoji in the href made the link unclickable in Telegram Desktop/Web
const binLinks = (c, mk, pl) => `<a href="${esc(chartUrl(c, mk?.label || '', mk?.side || 'L', mk?.t || 0) + plHash(pl))}">📈 Графикон${pl ? ' 📐' : ''}</a> · <a href="https://www.binance.com/en/futures/${c}USDT">Binance</a> · <a href="https://app.binance.com/en/futures/${c}USDT">📱 App</a> · <a href="${esc(LEGEND_URL + '?symbol=' + c + 'USDT&exchange=Binance')}">🧭 Legend</a>`;
// 2026-12-10: CoinGlass link -> BigT's Legend workspace on the coin (coinglass.com/tv retires 31.12.2026)
const LEGEND_URL = process.env.LEGEND_URL || 'https://legend.coinglass.com/chart/uHuDlgcx';
// 2026-11-28: '📱 App' = Binance universal link (app.binance.com): opens the Binance app on a phone that has it, the web on a PC
function leadTxt(e) {
  const L = state.igLog[e.coin]?.first;
  if (!L || !(L.px > 0) || !(e.pxN > 0)) return '';
  const mins = Math.round((e.t - L.t) / 60000);
  return mins >= 3 ? `\n👀 прв кандидат ${hhmm(L.t)} (${L.ph || '—'}) · ${mins} мин · цена од тогаш ${pc(e.pxN / L.px - 1)}` : '';
}
function igMsg(e) {
  if (e.kind === 'GASI') {
    const yn = b => b ? '✔' : '✗';
    return `🧯 <b>ГАСИ · ${esc(e.coin)}.P · ${e.score}</b>\n` +
      `PX ${esc(e.px)} · врв ${esc(e.peak)} (${pc(-e.dd)}, −${(+e.ddAtr).toFixed(1)} ATR) · 24h ${(+e.chg24 >= 0 ? '+' : '') + (+e.chg24).toFixed(1)}%\n` +
      `потег ${pc(e.leg)} · ${e.sp} свеќи без нов врв · retrace ${(e.retr * 100).toFixed(0)}% · taker ${(e.taker * 100).toFixed(0)}%B\n` +
      `OBV↓ ${yn(e.obvDiv)} A/D↓ ${yn(e.adDiv)} · OI од врвот ${e.oiChg == null ? 'n/a' : (e.oiChg >= 0 ? '+' : '') + (+e.oiChg).toFixed(1) + '%'}${e.trapped ? ' (заробени лонгови)' : e.unwind ? ' (squeeze се одмотува)' : ''} · мом ${yn(e.mom)} · фитил ${yn(e.wick >= 0.5)}\n` +
      `➡ Крај на тренд: без нов лонг / заштити профит. Шорт само по план: ретест .236 ${esc(e.f236)}, SL над ${esc(e.peak)}, цели .382 ${esc(e.f382)} / .5 ${esc(e.f5)}\n` + binLinks(e.coin, { label: 'GASI', side: 'S', t: e.t || Date.now() });
  }
  const up = e.dir > 0, run = e.kind === 'RUN', early = e.kind === 'EARLY';
  // v1.7 plan texts from /igstats 240h: after 🔥 the median 4h close is -3%, a .618 pull-back long hit TP 1 of 19;
  // RUN shorts went 4/4 to TP2 (small n) -> RUN is shown as a short candidate with its levels.
  let runLv = '';
  if (run && up && e.loN > 0 && e.pxN > e.loN) { const leg = e.pxN - e.loN; runLv = ` · SL ${fp(e.pxN + 0.236 * leg)} · цели ${fp(e.pxN - 0.382 * leg)} / ${fp(e.pxN - 0.5 * leg)}`; }
  const plan = early ? '➡ Рано, непотврдено. Не е лонг: влез само со ✅ CLEAN15'
    : run ? (up ? '⚠ RUN: не брзај по него. Кандидат за ШОРТ по план' + runLv + ' (мал број примери)' : '⚠ RUN надолу: не брзај, шорт само по план')
    : up ? '➡ Не е лонг: по 🔥 цената во медијана паѓа, а .618 не држи. Влез само со ✅ CLEAN15 или чекај 🧯 ГАСИ' : '➡ Паѓа со волумен: провери дали е дамп/ликвидации, шорт само по план';
  const head = early ? `⚡ <b>РАНО ПАЛЕЊЕ · ${esc(e.coin)}.P ${up ? '▲' : '▼'} EARLY ${e.score}</b>` : `🔥 <b>${run ? 'RUN' : 'ПАЛЕЊЕ'} · ${esc(e.coin)}.P ${up ? '▲' : '▼'} ${esc(e.phase)} ${e.score}</b>`;
  return head + '\n' +
    `PX ${esc(e.px)} · 5m ${pc(e.d5)} · 15m ${pc(e.d15)} · 24h ${(+e.chg24 >= 0 ? '+' : '') + (+e.chg24).toFixed(1)}%\n` +
    `vol ×${(+e.volX).toFixed(1)} (bar ×${(+e.barX).toFixed(0)}${early && e.lastX != null ? ', последна ×' + (+e.lastX).toFixed(0) : ''}) · пробив ${pc(e.brk)} · OI◆ ${e.oi == null ? 'n/a' : (e.oi >= 0 ? '+' : '') + (+e.oi).toFixed(1) + '%'} · taker ${(e.taker * 100).toFixed(0)}%B · OBV ${e.obv ? '✔' : '✗'} A/D ${e.ad ? '✔' : '✗'}\n` +
    `база ${esc(e.lo)}–${esc(e.hi)}${e.chase ? ' · ⚠' + esc(e.chase) : ''}${leadTxt(e)}\n${plan}\n` + binLinks(e.coin, { label: early ? 'EARLY' : run ? 'RUN' : 'PALI', side: up ? 'L' : 'S', t: e.t || Date.now() });
}
// candidate log: first time each coin shows up in the ALARM sweep (any phase) -> how early could we have known
function logCands(cands, t) {
  for (const r of cands) {
    const L = state.igLog[r.c];
    if (!L || t - L.last > 6 * 3600e3) state.igLog[r.c] = { first: { t, px: r.px, ph: r.ph || '', sc: r.sc }, ph: {}, last: t };
    const M = state.igLog[r.c]; M.last = t;
    if (r.ph && !M.ph[r.ph]) M.ph[r.ph] = { t, px: r.px, sc: r.sc };
  }
  for (const k in state.igLog) if (t - state.igLog[k].last > 24 * 3600e3) delete state.igLog[k];
}
function trackAlarm(e) {
  const L = state.igLog[e.coin];
  state.igTrack.push({ kind: e.kind, coin: e.coin, t: e.t || Date.now(), px: e.pxN, score: e.score, lo: e.loN ?? null,
    peak: e.peakN ?? null, legLow: e.legLowN ?? null, f382: e.f382N ?? null, f5: e.f5N ?? null,
    first: L?.first ? { t: L.first.t, px: L.first.px, ph: L.first.ph } : null, res: null });
  state.igTrack = state.igTrack.filter(x => Date.now() - x.t < 10 * 24 * 3600e3);
  ctWatch(e.coin, e.kind === 'GASI' ? '🧯' : e.kind === 'EARLY' ? '⚡' : '🔥', e.t || Date.now());
}
async function alarmPoll() {
  if (aBusy) return; aBusy = true;
  try {
    if (!state.alarm || !state.chatId) {
      if (apage && !apage.isClosed()) await apage.evaluate(() => { IGA.on = false; }).catch(() => {});
      return;
    }
    const stale = Date.now() - aLoadedAt > CFG.alarmReloadH * 3600e3;
    const newBuild = state.lastFull?.build && aInfo?.build && aInfo.build !== state.lastFull.build;
    if (!apage || apage.isClosed() || stale || newBuild) { await loadAlarmPage(); return; }
    const snap = await apage.evaluate((since) => {
      IGA.on = true;
      const out = { ev: (window.__igQ || []).splice(0), last: _igLast, cands: null };
      if (_igLast && _igLast !== since) out.cands = (_igRes || []).map(r => ({ c: r.coin, ph: r.g && r.g.phase, sc: r.g && r.g.score, px: r.px }));
      return out;
    }, aLastSweep);
    if (snap.cands) { aLastSweep = snap.last; logCands(snap.cands, snap.last); }
    const ev = snap.ev.filter(e => e.kind !== 'EARLY' || state.earlyOn);   // 2026-12-01: ⚡ EARLY off by default (/alarm early)
    if (!ev.length) { if (snap.cands) save(); return; }
    const now = Date.now(), key = e => e.coin + '#' + (e.kind === 'EARLY' ? 'E' : e.kind === 'GASI' ? 'G' : 'I');
    const out = ev.filter(e => !(state.igSent[key(e)] && now - state.igSent[key(e)] < 4 * 3600e3));
    const aSend = !(inQuiet() || now < state.muteUntil);
    out.forEach((e, i) => { state.igSent[key(e)] = now; trackAlarm(e); evAlarm(e, aSend && i < 5); });
    for (const k in state.igSent) if (now - state.igSent[k] > 24 * 3600e3) delete state.igSent[k];
    save();
    if (!out.length || inQuiet() || now < state.muteUntil) return;
    await sendSug(out.slice(0, 5).map(igMsg).join('\n\n'), out.slice(0, 5).map(e => ({ coin: e.coin, side: e.kind === 'GASI' ? 'S' : '' })));
  } catch (e) {
    log('alarm', e.message);
    if (/closed|crash|Target|detached/i.test(e.message)) apage = null;
  } finally { aBusy = false; }
}
async function alarmStatus() {
  if (!state.alarm) return '🔥 ALARM: OFF';
  if (!apage || apage.isClosed()) return '🔥 ALARM: ON · се вчитува';
  try {
    const a = await apage.evaluate(() => ({ last: _igLast, cand: _igCand, warm: _igSnaps.length ? Date.now() - _igSnaps[0].t < 15 * 60000 : true, ga: typeof _gaRes !== 'undefined' ? _gaRes.length : null }));
    return `🔥 ALARM: ON${state.alarmBoth ? ' ▲▼' : ' ▲'} · проверка ${a.last ? hhmm(a.last) : '—'} · кандидати ${a.cand}${a.ga != null ? ' · 🧯 следи ' + a.ga : ''}${a.warm ? ' · ⏳ загревање' : ''}`;
  } catch { return '🔥 ALARM: ON · ?'; }
}
// ---------- /igstats: what happened after each 🔥 ⚡ 🧯 (15m bars from Binance, 1h and 4h) ----------
function igJudge(x, kl) {
  const at = h => kl.slice(0, h * 4);
  const mx = (a, f) => a.length ? Math.max(...a.map(f)) : null, mn = (a, f) => a.length ? Math.min(...a.map(f)) : null;
  const k1 = at(1), k4 = at(4), up1 = mx(k1, k => +k[2]), up4 = mx(k4, k => +k[2]), dn1 = mn(k1, k => +k[3]), dn4 = mn(k4, k => +k[3]);
  const r = { up1: up1 / x.px - 1, up4: up4 / x.px - 1, dn1: dn1 / x.px - 1, dn4: dn4 / x.px - 1, end4: +k4[k4.length - 1][4] / x.px - 1 };
  if (x.kind === 'GASI') {
    r.newHi = x.peak != null && up4 > x.peak;
    r.hit382 = x.f382 != null && dn4 <= x.f382; r.hit5 = x.f5 != null && dn4 <= x.f5;
  } else if (x.lo != null) {   // pull-back to .5/.618 of the leg base low -> highest high after the alarm, AFTER that high
    let hi = x.px, iHi = -1; k4.forEach((k, i) => { if (+k[2] > hi) { hi = +k[2]; iHi = i; } });
    const after = k4.slice(iHi + 1), lowAfter = after.length ? Math.min(...after.map(k => +k[3])) : Infinity;
    r.pb5 = lowAfter <= hi - 0.5 * (hi - x.lo); r.pb618 = lowAfter <= hi - 0.618 * (hi - x.lo);
  }
  return r;
}
// 2026-11-10 v1.6: does the alarm make money as a TRADE? 8h window (32 x 15m), first touch, SL+TP same bar = SL.
//  🧯 ГАСИ short: entry = alarm price, SL just over the peak, TP1 .382, TP2 .5 of the leg.
//  🔥 RUN short: leg = base low -> alarm price; SL alarm + .236 leg, TP1 alarm - .382 leg, TP2 - .5 leg.
//  🔥 IGNITE / ⚡ EARLY pull-back long: limit at .618 of base low -> running high after the alarm,
//     SL at .786, TP1 = that high (≈ 3.7R). NOFILL when .618 never comes inside the 8h.
const IG_SIM_BARS = 32;
function simPullback(x, kl) {
  let hi = x.px; const lo = x.lo;
  if (!(lo > 0 && lo < hi)) return null;
  for (let i = 0; i < kl.length; i++) {
    const H = +kl[i][2], L = +kl[i][3], leg = hi - lo, lvl = hi - 0.618 * leg;
    if (L <= lvl) {
      const sl = hi - 0.786 * leg, t = { side: 'L', entry: lvl, sl, tp1: hi, tp2: null, et: 'MKT', rr: (hi - lvl) / (lvl - sl) };
      if (L <= sl) return { res: 'SL', tp2: false, R: -1, entry: lvl };
      return { ...judge(t, kl.slice(i + 1)), entry: lvl };
    }
    if (H > hi) hi = H;
  }
  return { res: 'NOFILL', tp2: false, R: 0 };
}
function simShort(entry, sl, tp1, tp2, kl, et = 'MKT') {
  if (!(sl > entry)) return null;
  if (!(tp1 < entry)) { if (tp2 != null && tp2 < entry) { tp1 = tp2; tp2 = null; } else return null; }
  if (tp2 != null && !(tp2 < tp1)) tp2 = null;
  const t = { side: 'S', entry, sl, tp1, tp2, et, rr: (entry - tp1) / (sl - entry) };
  return judge(t, kl);
}
// v1.7: several trade geometries per alarm, so the one that turns the hit-rate into R can be picked from data
const SIM_VARIANTS = {
  GASI: [['A', 'маркет · SL врв · TP .382/.5'], ['B', 'маркет · SL врв · TP .5/.618'], ['C', 'лимит ретест .236 · SL врв · TP .5/.618'], ['D', 'маркет · SL ½ до врвот · TP .382/.5']],
  RUN: [['R1', 'маркет · SL +.236 · TP −.382/−.5'], ['R2', 'маркет · SL +.382 · TP −.5/−.618']],
  IGNITE: [['P', 'лимит .618 · SL .786 · TP врв']],
  EARLY: [['P', 'лимит .618 · SL .786 · TP врв']],
};
function igSims(x, kl) {
  const o = {};
  if (x.kind === 'GASI') {
    if (!(x.peak > 0 && x.legLow > 0 && x.peak > x.legLow)) return o;
    const leg = x.peak - x.legLow, f = r => x.peak - r * leg, slP = x.peak * 1.003;
    o.A = simShort(x.px, slP, f(0.382), f(0.5), kl);
    o.B = simShort(x.px, slP, f(0.5), f(0.618), kl);
    o.C = x.px >= f(0.236) ? simShort(x.px, slP, f(0.5), f(0.618), kl) : simShort(f(0.236), slP, f(0.5), f(0.618), kl, 'LIMIT');
    o.D = simShort(x.px, x.px + 0.5 * (x.peak - x.px), f(0.382), f(0.5), kl);
  } else if (x.kind === 'RUN') {
    if (!(x.lo > 0 && x.lo < x.px)) return o;
    const leg = x.px - x.lo;
    o.R1 = simShort(x.px, x.px + 0.236 * leg, x.px - 0.382 * leg, x.px - 0.5 * leg, kl);
    o.R2 = simShort(x.px, x.px + 0.382 * leg, x.px - 0.5 * leg, x.px - 0.618 * leg, kl);
  } else o.P = simPullback(x, kl);
  return o;
}
let igResolving = false;
async function resolveIg() {
  if (igResolving) return; igResolving = true;
  try {
    const now = Date.now();
    const due = state.igTrack.filter(x => x.px > 0 && ((!x.res && now >= x.t + 4 * 3600e3 + 60e3) || (x.sims === undefined && now >= x.t + IG_SIM_BARS * BAR + 60e3))).slice(0, 40);
    for (const x of due) {
      const kl = await bklines(x.coin + 'USDT', Math.floor(x.t / BAR) * BAR, IG_SIM_BARS + 1);
      if (!kl) continue;
      const k = kl.filter(r => +r[6] > x.t);
      if (!x.res && now >= x.t + 4 * 3600e3 + 60e3) { const k4 = k.slice(0, 16); x.res = k4.length >= 4 ? igJudge(x, k4) : { na: true }; }
      if (x.sims === undefined && now >= x.t + IG_SIM_BARS * BAR + 60e3) { x.sims = k.length >= 8 ? igSims(x, k.slice(0, IG_SIM_BARS)) : {}; delete x.sim; }
      await sleep(150);
    }
    if (due.length) save();
  } finally { igResolving = false; }
}
function igStats(hours) {
  const cut = Date.now() - hours * 3600e3, T = state.igTrack.filter(x => x.t >= cut), done = T.filter(x => x.res && !x.res.na);
  if (!T.length) return 'Уште нема аларми во овој период.';
  const med = a => { const v = a.filter(x => x != null && isFinite(x)).sort((p, q) => p - q); return v.length ? v[Math.floor(v.length / 2)] : null; };
  const cnt = k => T.filter(x => x.kind === k).length;
  let t = `<b>🔥 ALARM следење · ${hours}h</b>\n⚡ EARLY ${cnt('EARLY')} · 🔥 IGNITE ${cnt('IGNITE')} · RUN ${cnt('RUN')} · 🧯 ГАСИ ${cnt('GASI')} · завршени ${done.length} (4h)\n`;
  for (const g of [['EARLY', '⚡ EARLY'], ['IGNITE', '🔥 IGNITE'], ['RUN', '🔥 RUN']]) {
    const a = done.filter(x => x.kind === g[0]); if (!a.length) continue;
    t += `\n<b>${g[1]}</b> · ${a.length}\nпо алармот: макс раст 1h ${pc(med(a.map(x => x.res.up1)))} / 4h ${pc(med(a.map(x => x.res.up4)))} · макс пад 4h ${pc(med(a.map(x => x.res.dn4)))} · крај 4h ${pc(med(a.map(x => x.res.end4)))} (медијани)\n` +
      `повлекување по врвот: до .5 ${a.filter(x => x.res.pb5).length}/${a.length} · до .618 ${a.filter(x => x.res.pb618).length}/${a.length}\n`;
  }
  const G = done.filter(x => x.kind === 'GASI');
  if (G.length) t += `\n<b>🧯 ГАСИ</b> · ${G.length}\nпо алармот: макс пад 4h ${pc(med(G.map(x => x.res.dn4)))} · макс раст 4h ${pc(med(G.map(x => x.res.up4)))} · крај 4h ${pc(med(G.map(x => x.res.end4)))}\nнов врв (squeeze) ${G.filter(x => x.res.newHi).length}/${G.length} · до .382 ${G.filter(x => x.res.hit382).length}/${G.length} · до .5 ${G.filter(x => x.res.hit5).length}/${G.length}\n`;
  const S = T.filter(x => x.sims);
  if (S.length) {
    t += `\n<b>💰 Трејд симулација · 8h</b> (SL и TP во иста свеќа = SL)\n`;
    for (const [kind, title] of [['GASI', '🧯 ГАСИ шорт'], ['RUN', '🔥 RUN шорт'], ['IGNITE', '🔥 IGNITE лонг'], ['EARLY', '⚡ EARLY лонг']]) {
      const a = S.filter(x => x.kind === kind); if (!a.length) continue;
      t += `<b>${title}</b>\n`;
      for (const [v, desc] of SIM_VARIANTS[kind]) {
        const r = a.map(x => x.sims[v]).filter(z => z && z.res); if (!r.length) continue;
        const sl = r.filter(z => z.res === 'SL').length, tp = r.filter(z => z.res === 'TP1').length, tp2 = r.filter(z => z.tp2).length;
        const none = r.filter(z => z.res === 'NONE').length, nf = r.filter(z => z.res === 'NOFILL').length;
        const fl = r.filter(z => z.res !== 'NOFILL'), exp = fl.length ? fl.reduce((q, z) => q + z.R, 0) / fl.length : 0;
        const vd = sl + tp >= 8 ? (exp > 0.2 ? '✅' : exp < -0.2 ? '❌' : '➖') : '·';
        t += `${v} ${desc}\n   SL ${sl} · TP1 ${tp}${tp2 ? ' (TP2 ' + tp2 + ')' : ''} · ништо ${none}${nf ? ' · непоп. ' + nf : ''} → ${exp >= 0 ? '+' : ''}${exp.toFixed(2)}R ${vd}\n`;
      }
    }
    t += '✅ ≥ +0.2R · ➖ неутрално · ❌ ≤ −0.2R · «·» под 8 решени\n';
  }
  const L = T.filter(x => x.kind !== 'GASI' && x.first && x.first.px > 0);
  if (L.length) t += `\n<b>Доцнење</b> (прв кандидат → аларм): медијана ${Math.round(med(L.map(x => (x.t - x.first.t) / 60000)))} мин · цена ${pc(med(L.map(x => x.px / x.first.px - 1)))}\n`;
  t += '\n<b>Последни</b>\n' + [...T].sort((a, b) => b.t - a.t).slice(0, 10).map(x => {
    const ic = x.kind === 'GASI' ? '🧯' : x.kind === 'EARLY' ? '⚡' : '🔥', r = x.res;
    const res = !r ? 'отворено' : r.na ? 'n/a' : x.kind === 'GASI' ? `4h ${pc(r.dn4)} / ${pc(r.up4)}${r.newHi ? ' ⚠нов врв' : ''}${r.hit5 ? ' .5✔' : r.hit382 ? ' .382✔' : ''}`
      : `4h ${pc(r.up4)} / ${pc(r.dn4)}${r.pb618 ? ' .618✔' : r.pb5 ? ' .5✔' : ''}`;
    const lead = x.first && x.kind !== 'GASI' ? ` · прв ${hhmm(x.first.t)} ${pc(x.px / x.first.px - 1)}` : '';
    const z = x.sims ? (x.sims.A || x.sims.R1 || x.sims.P) : null;
    const sim = z && z.res ? ` · трејд ${z.res === 'NOFILL' ? 'непоп.' : (z.R >= 0 ? '+' : '') + z.R + 'R'}` : '';
    return `${hhmm(x.t)} ${ic} ${esc(x.coin)} ${x.score}${lead} · ${res}${sim}`;
  }).join('\n');
  return t;
}

// ---------- 🧭 КОНТИНУИТЕТ (2026-11-30) ----------
// Watch list = coins with a 🔥⚡🧯 alarm, |24h| >= 20% (vol >= 3M) or ⭐ FAV; kept 30 days after the last
// trigger (FAV always), max CT_MAX. Every hour after the 1h close: 1h klines (500) + openInterestHist 1h (500)
// per coin straight from Binance -> continuity.mjs phase -> history. New coin = 14-day replay (silent).
// Message only on a live transition INTO 🔥 ПАЛЕЊЕ / 🧯 ГАСИ / ⚡ НОВА БАЗА (1x / 12h per coin+phase),
// a board every day at 09:05, /story /ct /ctstats on demand. Live transitions are scored 72h forward.
const FAPI = 'https://fapi.binance.com/fapi/v1', FDATA = 'https://fapi.binance.com/futures/data';
const CT_MAX = 120, CT_KEEP = 30 * 86400e3;
const CT_STABLE = new Set(['USDC', 'FDUSD', 'TUSD', 'USDP', 'DAI', 'BUSD', 'USDE', 'RLUSD', 'PYUSD', 'USD1', 'XUSD']);
const CT_PLAN = {
  IGNITE: '➡ Пробив од база. Не брзај: влез само со ✅ CLEAN15; по ден ≥ +20% важи CHASE.',
  GASI: '➡ Потврден крај на потегот (1h структура + OI). Без нов лонг; шорт само по план (SL над врвот).',
  NEWBASE: '➡ По голем потег коинот се смирува во база. Следи пробив на горната граница. Набљудување, не е влез.',
};
async function bget(url, ms = 10000) {
  try { const r = await fetch(url, { signal: AbortSignal.timeout(ms) }); return r.ok ? await r.json() : null; } catch { return null; }
}
const pcs = v => v == null ? 'n/a' : (v >= 0 ? '+' : '') + (+v).toFixed(1) + '%';
// 2026-12-07: OI in coins AND in USD (EVAA -97%: coins +207% from the peak, USD side collapsed)
const oiTxt = (c, u) => `◆ ${pcs(c)} / $ ${pcs(u)}`;
const ctRegNow = () => { const r = state.ctReg; if (!r || Date.now() - r.at > 3 * 3600e3) return null; return r.b >= 0.6 ? 'ON' : r.b <= 0.3 ? 'OFF' : 'MID'; };
const dm = t => { const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Skopje', day: '2-digit', month: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(t);
  const g = k => p.find(x => x.type === k)?.value || ''; return `${g('day')}.${g('month')} ${g('hour')}h`; };
function ctWatch(coin, why, t = Date.now()) {
  if (!coin || CT_STABLE.has(coin)) return;
  const w = state.ct[coin] || (state.ct[coin] = { added: Date.now(), why: [], st: null, hist: [], last: null, lastBar: 0, lastTrig: 0, sent: {} });
  w.lastTrig = Math.max(w.lastTrig || 0, t);
  if (!w.why.includes(why)) w.why = [...w.why, why].slice(-6);
}
// one coin: seed (replay) or advance over the new closed bars; returns live alerts
async function ctEvalCoin(c, now = Date.now()) {
  const w = state.ct[c]; if (!w) return [];
  const kl = await bget(`${FAPI}/klines?symbol=${c}USDT&interval=1h&limit=500`);
  if (!kl || kl.length < 80) { w.err = kl ? 'кратка историја' : 'нема податоци'; return []; }
  const closed = kl.filter(k => +k[6] < now);
  const od = await bget(`${FDATA}/openInterestHist?symbol=${c}USDT&period=1h&limit=500`);
  const S = CTM.series(closed), O = CTM.oiSeries(od), out = [];
  delete w.err;
  if (!w.st) {
    const r = CTM.replay(S, O, 336);
    w.st = r.st; w.hist = r.hist.map(h => ({ ...h, seed: 1 }));
    w.last = r.last ? CTM.ev(r.last, null) : null; w.lastR = r.last;
  } else {
    let i0 = S.T.findIndex(t => t > w.lastBar); if (i0 < 0) i0 = S.n;
    for (let i = Math.max(i0, S.n - 24); i < S.n; i++) {
      const r = CTM.phaseAt(S, O, i), s = CTM.step(w.st, r); w.st = s.st;
      if (s.changed) {
        const e = CTM.ev(r, s.from); w.hist.push(e);
        state.ctEv.push({ coin: c, ...e, reg: ctRegNow(), res: null });
        if (CTM.ALERT.has(e.ph) && i === S.n - 1) out.push({ c, e, r });
      }
      if (i === S.n - 1 && r) { w.last = CTM.ev(r, null); w.lastR = r; }
    }
  }
  w.lastBar = S.T[S.n - 1]; w.hist = w.hist.slice(-30);
  if (w.lastR) w.lastR = { leg: w.lastR.leg, retr: w.lastR.retr, age: w.lastR.age, pkH: w.lastR.pkH, pkT: w.lastR.pkT, l0: w.lastR.l0, bh: w.lastR.bh, bl: w.lastR.bl, px: w.lastR.px,
    oi24: w.lastR.oi24, oiPk: w.lastR.oiPk, oi24Usd: w.lastR.oi24Usd, oiPkUsd: w.lastR.oiPkUsd, brk: w.lastR.brk ? { lvl: w.lastR.brk.lvl, volx: w.lastR.brk.volx } : null };
  return out;
}
function ctMsg({ c, e, r }) {
  const w = state.ct[c], story = w.hist.filter(h => h.ph !== 'NONE').slice(-7).map(h => `${dm(h.t)} ${CTM.PH[h.ph]}`).join(' → ');
  return [
    `🧭 <b>${esc(c)}.P · ${e.from ? CTM.PH[e.from] + ' → ' : ''}${CTM.PH[e.ph]}</b>${(state.ctFavs || []).includes(c) ? ' ⭐' : ''}`,
    `PX ${fp(r.px)}${r.brk ? ` · пробив ${fp(r.brk.lvl)} (vol ×${r.brk.volx.toFixed(1)})` : ''} · OI 24h ${oiTxt(r.oi24, r.oi24Usd)}${r.oiPk != null ? ` · од врвот ${oiTxt(r.oiPk, r.oiPkUsd)}` : ''}`,
    `потег 14д ${pc(r.leg)} (${fp(r.l0)} → ${fp(r.pkH)}, ${dm(r.pkT)}) · повраток ${(r.retr * 100).toFixed(0)}%${e.ph === 'NEWBASE' ? ` · база ${fp(r.bl)}–${fp(r.bh)}` : ''}`,
    `историја: ${story}`,
    CT_PLAN[e.ph] || '',
    binLinks(c),
  ].filter(Boolean).join('\n');
}
function ctBoard() {
  const C = Object.keys(state.ct); if (!C.length) return '🧭 Уште нема следени коини.';
  const fav = new Set(state.ctFavs || []), by = {};
  for (const c of C) { const ph = state.ct[c].st?.ph || 'NONE'; (by[ph] = by[ph] || []).push(c); }
  let t = `<b>🧭 КОНТИНУИТЕТ</b> · ${C.length} коини · ${state.ctLast ? 'проверка ' + hhmm(state.ctLast) : '—'}\n`;
  for (const ph of [...CTM.ORDER, 'NONE']) {
    const a = by[ph]; if (!a?.length) continue;
    a.sort((x, y) => (state.ct[y].st?.since || 0) - (state.ct[x].st?.since || 0));
    t += `\n${CTM.PH[ph]} (${a.length}): ` + a.slice(0, 25).map(c => esc(c) + (fav.has(c) ? '⭐' : '')).join(', ') + (a.length > 25 ? ' …' : '');
  }
  return t + '\n\n/story XYZ — историја на коин · /ctstats — што следи по секоја фаза';
}
function ctStory(c) {
  const w = state.ct[c]; if (!w) return null;
  const r = w.lastR, st = w.st;
  let t = `🧭 <b>${esc(c)}.P · ${st ? CTM.PH[st.ph] : '—'}</b>${st?.since ? ' од ' + dm(st.since) : ''}${st?.pend ? ` · можна ${CTM.PH[st.pend.ph]} (${st.pend.n}/${CTM.CT.confirm})` : ''}\n`;
  if (w.err) t += `⚠ ${esc(w.err)}\n`;
  if (r) t += `PX ${fp(r.px)} · потег 14д ${pc(r.leg)} (${fp(r.l0)} → ${fp(r.pkH)}, ${dm(r.pkT)}) · повраток ${(r.retr * 100).toFixed(0)}% · OI 24h ${oiTxt(r.oi24, r.oi24Usd)} · од врвот ${oiTxt(r.oiPk, r.oiPkUsd)}\n`;
  t += `следен од ${dm(w.added)} · причина ${esc(w.why.join(' '))}\n\n<b>Историја</b> (1h, Skopje)\n`;
  t += w.hist.filter(h => h.ph !== 'NONE').slice(-15).map(h => `${dm(h.t)} ${CTM.PH[h.ph]} @ ${fp(h.px)} · повраток ${(h.retr * 100).toFixed(0)}% · OI24 ${h.oi24Usd != null ? oiTxt(h.oi24, h.oi24Usd) : pcs(h.oi24)}${h.lvl ? ' · пробив ' + fp(h.lvl) : ''}`).join('\n');
  return t + '\n' + binLinks(c);
}
let ctResolving = false;
async function ctResolve() {
  if (ctResolving) return; ctResolving = true;
  try {
    const now = Date.now(), due = state.ctEv.filter(x => !x.res && now >= x.t + 72 * 3600e3 + 300e3).slice(0, 40);
    for (const x of due) {
      const kl = await bget(`${FAPI}/klines?symbol=${x.coin}USDT&interval=1h&startTime=${x.t}&limit=72`);
      if (!kl) continue;
      x.res = CTM.forward(x.px, kl) || { na: true };
      await sleep(120);
    }
    if (due.length) save();
  } finally { ctResolving = false; }
}
function ctStats(days) {
  // 2026-12-07: every phase is compared with the market of the SAME hours. Baseline of one transition =
  // median 72h end of all other coins' finished transitions within ±6h of it (>= 5 of them). In a week the
  // market fell -15.5% every phase ended red; "vs пазар" is what is left after that. OFF/ON = breadth20 of
  // the scanner at the transition (logged from 07.12; older ones have none).
  const cut = Date.now() - days * 86400e3, E = state.ctEv.filter(x => x.t >= cut), D = E.filter(x => x.res && !x.res.na);
  if (!E.length) return '🧭 Уште нема живи промени на фаза (историјата од почетното пуштање не се брои).';
  const med = a => { const v = a.filter(x => x != null && isFinite(x)).sort((p, q) => p - q); return v.length ? v[Math.floor(v.length / 2)] : null; };
  const W = 6 * 3600e3, byT = D.slice().sort((p, q) => p.t - q.t);
  for (const x of D) {
    const o = []; for (const y of byT) { if (y.t < x.t - W) continue; if (y.t > x.t + W) break; if (y.coin !== x.coin) o.push(y.res.end72); }
    x.base = o.length >= 5 ? med(o) : null; x.rel = x.base == null ? null : x.res.end72 - x.base;
  }
  const B = D.filter(x => x.base != null);
  let t = `<b>🧭 Што следи по фазата · ${days}д</b>\nпромени ${E.length} · завршени 72h ${D.length} · со пазар ${B.length}\n`;
  t += `<i>пазар = медијана на сите следени коини во истите часови (±6h): крај 72h ${pc(med(B.map(x => x.base)))}</i>\n<i>Δ = крај на коинот − пазар (медијана) · подобро = % над пазарот · прво ±15%</i>\n`;
  const regs = a => { const k = ['OFF', 'MID', 'ON'].map(r => { const g = a.filter(x => x.reg === r && x.rel != null); return g.length ? `${r} ${g.length}: Δ ${pc(med(g.map(x => x.rel)))}` : ''; }).filter(Boolean); const na = a.filter(x => !x.reg).length; return k.length ? `режим: ${k.join(' · ')}${na ? ` · без режим ${na}` : ''}\n` : ''; };
  const row = (name, a) => {
    if (!a.length) return '';
    const r = a.filter(x => x.rel != null), better = r.length ? Math.round(100 * r.filter(x => x.rel > 0).length / r.length) : null;
    return `\n<b>${name}</b> · ${a.length}\n72h ${pc(med(a.map(x => x.res.up72)))} / ${pc(med(a.map(x => x.res.dn72)))} · крај ${pc(med(a.map(x => x.res.end72)))} · +15% прво ${a.filter(x => x.res.first === 'W').length} / −15% прво ${a.filter(x => x.res.first === 'L').length}\n`
      + (r.length ? `<b>vs пазар: Δ ${pc(med(r.map(x => x.rel)))} · подобро ${better}%</b> (n ${r.length})\n` : '') + regs(a);
  };
  for (const ph of CTM.ORDER) t += row(CTM.PH[ph], D.filter(x => x.ph === ph));
  t += row('⚡ НОВА БАЗА → 🔥 ПАЛЕЊЕ', D.filter(x => x.from === 'NEWBASE' && x.ph === 'IGNITE'));
  return t + (D.length < 30 ? '\n⚠ Под 30 завршени: анегдоти, не статистика.' : '\n⚠ Една недела = еден пазар. Δ вреди кога ќе има неколку недели и двата режима.');
}
let ctBusy = false;
async function ctCycle() {
  if (ctBusy) return; ctBusy = true;
  try {
    const now = Date.now();
    const tk = await bget(`${FAPI}/ticker/24hr`);
    if (Array.isArray(tk)) for (const x of tk) {
      if (!x.symbol?.endsWith('USDT') || x.symbol.includes('_')) continue;
      if (Math.abs(+x.priceChangePercent) >= 20 && +x.quoteVolume >= 3e6) ctWatch(x.symbol.slice(0, -4), +x.priceChangePercent > 0 ? '24h▲' : '24h▼');
    }
    const fav = new Set(state.ctFavs || []);
    fav.forEach(c => ctWatch(c, '⭐'));
    for (const c in state.ct) if (!fav.has(c) && now - (state.ct[c].lastTrig || state.ct[c].added) > CT_KEEP) delete state.ct[c];
    const coins = Object.keys(state.ct).sort((a, b) => (fav.has(b) - fav.has(a)) || ((state.ct[b].lastTrig || 0) - (state.ct[a].lastTrig || 0))).slice(0, CT_MAX);
    const alerts = [];
    for (const c of coins) { try { alerts.push(...await ctEvalCoin(c, now)); } catch (e) { log('ct', c, e.message); } await sleep(120); }
    state.ctEv = state.ctEv.filter(x => now - x.t < 60 * 86400e3).slice(-4000);
    state.ctLast = now;
    const out = alerts.filter(a => { const w = state.ct[a.c], k = a.e.ph; if (w.sent[k] && now - w.sent[k] < 12 * 3600e3) return false; w.sent[k] = now; return true; });
    const cSend = state.ctOn !== false && !inQuiet() && now >= state.muteUntil;
    out.forEach(({ c, e, r }, i) => evlog({ type: 'CT', t: e.t || now, coin: c, phase: e.ph, from: e.from || null, px: r6(r.px), brkLvl: r6(r.brk?.lvl), brkVolX: r6(r.brk?.volx),
      oi24Pct: r6(r.oi24), oi24UsdPct: r6(r.oi24Usd), oiPkPct: r6(r.oiPk), leg14d: r6(r.leg), l0: r6(r.l0), peak: r6(r.pkH), retr: r6(r.retr),
      baseLo: e.ph === 'NEWBASE' ? r6(r.bl) : null, baseHi: e.ph === 'NEWBASE' ? r6(r.bh) : null, story: (state.ct[c].hist || []).filter(h => h.ph !== 'NONE').slice(-7).map(h => skIso(h.t).slice(5) + ' ' + h.ph), sent: cSend && i < 6 }));
    save();
    log('ct', coins.length, 'coins,', out.length, 'alerts');
    if (out.length && state.ctOn !== false && !inQuiet() && now >= state.muteUntil) await sendSug(out.slice(0, 6).map(ctMsg).join('\n\n'), out.slice(0, 6).map(e => ({ coin: e.c })));
    await ctResolve();
    const day = new Date(now).toLocaleDateString('en-CA', { timeZone: 'Europe/Skopje' });
    if (state.ctOn !== false && state.ctDay !== day && skMin(now) >= 9 * 60 + 5 && !inQuiet()) { state.ctDay = day; save(); await send(ctBoard()); }
  } catch (e) { log('ct', e.message); }
  finally { ctBusy = false; }
}
async function ctLoop() {
  // seed the watch list from the alarm history once (EVAA, FIGHT, ... from the last 10 days)
  for (const x of state.igTrack || []) ctWatch(x.coin, x.kind === 'GASI' ? '🧯' : x.kind === 'EARLY' ? '⚡' : '🔥', x.t);
  await sleep(60e3);
  for (;;) {
    if (state.chatId) await ctCycle();
    const H = 3600e3, nxt = Math.floor(Date.now() / H) * H + H + 90e3;   // 1.5 min after every 1h close
    await sleep(nxt - Date.now());
  }
}

// ---------- 🟢 IGN SYNC / 🔴 DMP SYNC (2026-12-01) ----------
// Engine bot/igsync.js (same file the scanner loads). Every 4h close + 5 min: whole universe (24h vol >= 3M,
// no stable / TradFi / delist), closed 4h bars + 1D (cached per day; previous closed day = 4h filter, and the 1D
// signal itself once per day). One grouped message per cycle. Every signal is tracked 7 days for /syncstats.
const IGS_H4 = 4 * 3600e3, IGS_DAY = 86400e3, IGS_MINVOL = 3e6;
const igs1d = {};   // coin -> { day, kl }
let igsBusy = false;
async function igsUniverse() {
  const tk = await bget(`${FAPI}/ticker/24hr`, 15000);
  if (!Array.isArray(tk)) return [];
  const skip = new Set(state.igsSkip || []);
  return tk.filter(x => x.symbol?.endsWith('USDT') && !x.symbol.includes('_') && +x.quoteVolume >= IGS_MINVOL)
    .map(x => ({ c: x.symbol.slice(0, -4), vol: +x.quoteVolume }))
    .filter(x => !CT_STABLE.has(x.c) && !skip.has(x.c));
}
async function igsCoin(c, now) {
  const day = Math.floor(now / IGS_DAY);
  const k4 = await bget(`${FAPI}/klines?symbol=${c}USDT&interval=4h&limit=200`);
  if (!Array.isArray(k4) || k4.length < 60) return null;
  let d = igs1d[c];
  if (!d || d.day !== day) {
    const k1 = await bget(`${FAPI}/klines?symbol=${c}USDT&interval=1d&limit=160`);
    if (Array.isArray(k1)) d = igs1d[c] = { day, kl: k1 };
  }
  return IGS.scan(k4, d ? d.kl : [], now);
}
const igsHtf = (x, side) => x.htf == null ? '' : (side === 'L' ? (x.htf > 0 ? ' · 1D ✔' : x.htf < 0 ? ' · 1D ✗' : ' · 1D ➖') : (x.htf < 0 ? ' · 1D ✔' : x.htf > 0 ? ' · 1D ✗' : ' · 1D ➖'));
function igsLine(h) {
  const x = h.sig, L = x.side === 'L', rk = Math.abs(x.px - x.inv) / x.px;
  const url = chartUrl(h.c, L ? 'IGN' : 'DMP', L ? 'L' : 'S', x.t).replace('tf=15m', h.tf === '1D' ? 'tf=1d' : 'tf=4h');
  return `<a href="${esc(url)}">${esc(h.c)}.P</a> ${fp(x.px)} · инв ${fp(x.inv)} (${L ? '−' : '+'}${(rk * 100).toFixed(1)}%) · ${esc(x.mom.type)} ${dm(x.mom.t)} → ${esc(x.flow.type)}${igsHtf(x, x.side)}`;
}
function igsMsg(hits, tf, closeT) {
  const parts = [];
  for (const side of ['L', 'S']) {
    if (side === 'S' && state.igsMode === 'ign') continue;
    const a = hits.filter(h => h.sig.side === side && h.tf === tf);
    if (!a.length) continue;
    a.sort((p, q) => ((q.sig.htf || 0) * (side === 'L' ? 1 : -1)) - ((p.sig.htf || 0) * (side === 'L' ? 1 : -1)) || q.vol - p.vol);
    const shown = a.slice(0, 15);
    parts.push(`${side === 'L' ? '🟢' : '🔴'} <b>${side === 'L' ? 'IGN' : 'DMP'} SYNC · ${tf} ${hhmm(closeT)}</b> · ${a.length}\n` + shown.map(igsLine).join('\n') + (a.length > shown.length ? `\n+${a.length - shown.length} уште` : ''));
  }
  if (!parts.length) return '';
  return parts.join('\n\n') + '\n<i>Во тест (/syncstats). IGN: SL под инвалидацијата, цели 2R/3R. DMP: без нов лонг; шорт само по план, SL над инвалидацијата.</i>';
}
async function igsCycle(force) {
  if (igsBusy) return null; igsBusy = true;
  const t0 = Date.now();
  try {
    const now = Date.now(), uni = await igsUniverse(), hits = [];
    let done = 0;
    for (let i = 0; i < uni.length; i += 4) {
      const res = await Promise.all(uni.slice(i, i + 4).map(u => igsCoin(u.c, now).then(r => ({ u, r })).catch(() => ({ u, r: null }))));
      for (const { u, r } of res) {
        if (!r) continue; done++;
        if (r.h4 && r.h4.now) hits.push({ c: u.c, vol: u.vol, tf: '4h', sig: r.h4.now, closeT: r.h4.closeT });
        if (r.d1 && r.d1.now) hits.push({ c: u.c, vol: u.vol, tf: '1D', sig: r.d1.now, closeT: r.d1.closeT });
      }
      await sleep(400);
    }
    const fresh = hits.filter(h => { const k = `${h.c}|${h.tf}|${h.sig.side}|${h.sig.t}`; if (state.igsSent[k]) return false; state.igsSent[k] = now; return true; });
    for (const k in state.igsSent) if (now - state.igsSent[k] > 10 * IGS_DAY) delete state.igsSent[k];
    const sOk = state.igsOn !== false && !inQuiet() && now >= state.muteUntil;
    for (const h of fresh) evlog({ type: h.sig.side === 'L' ? 'IGN' : 'DMP', t: h.closeT, coin: h.c, side: h.sig.side, tf: h.tf, px: r6(h.sig.px), inv: r6(h.sig.inv),
      riskPct: r6(Math.abs(h.sig.px - h.sig.inv) / h.sig.px * 100), mom: h.sig.mom.type, momT: h.sig.mom.t, flow: h.sig.flow.type, htf1D: h.sig.htf ?? null, vol24: Math.round(h.vol),
      sent: sOk && !(h.sig.side === 'S' && state.igsMode === 'ign') && fresh.filter(z => z.tf === h.tf && z.sig.side === h.sig.side).indexOf(h) < 15 });
    for (const h of fresh) state.igsTrack.push({ coin: h.c, tf: h.tf, side: h.sig.side, t: h.closeT, px: h.sig.px, inv: h.sig.inv, htf: h.sig.htf, mom: h.sig.mom.type, flow: h.sig.flow.type, m: {}, sim: null, done: false });
    state.igsTrack = state.igsTrack.filter(x => now - x.t < 30 * IGS_DAY).slice(-3000);
    state.igsLast = { ts: now, dur: now - t0, n: uni.length, ok: done, h4: fresh.filter(h => h.tf === '4h').length, d1: fresh.filter(h => h.tf === '1D').length };
    save();
    log('igs', state.igsLast);
    if (fresh.length && state.igsOn !== false && !inQuiet() && now >= state.muteUntil) {
      for (const tf of ['4h', '1D']) { const f = fresh.filter(h => h.tf === tf); if (f.length) { const m = igsMsg(f, tf, f[0].closeT); if (m) await sendSug(m, f.filter(h => m.includes(esc(h.c)) && !(h.sig.side === 'S' && state.igsMode === 'ign')).map(h => ({ coin: h.c, side: h.sig.side }))); } }
    }
    await igsResolve();
    return { fresh, uni: uni.length };
  } catch (e) { log('igs', e.message); return null; }
  finally { igsBusy = false; }
}
// 7 days forward on 4h bars: max favourable / adverse at 1/3/7 days and a trade sim (entry close, SL = invalidation
// (min 0.4% away), TP1 2R, TP2 3R, SL to BE after TP1, SL+TP same bar = SL, fees 0.1% round trip in R)
let igsResolving = false;
async function igsResolve() {
  if (igsResolving) return; igsResolving = true;
  try {
    const now = Date.now(), due = state.igsTrack.filter(x => !x.done && now >= x.t + IGS_DAY && !(x.chk && now - x.chk < 3.5 * 3600e3)).slice(0, 80);
    for (const x of due) {
      const kl = await bget(`${FAPI}/klines?symbol=${x.coin}USDT&interval=4h&startTime=${x.t}&limit=43`);
      if (!Array.isArray(kl)) continue;
      const k = kl.filter(r => +r[0] >= x.t && +r[6] < now).slice(0, 42), L = x.side === 'L';
      x.chk = now;
      if (!k.length) { if (now > x.t + 8 * IGS_DAY) x.done = true; continue; }
      for (const [key, nb] of [['d1', 6], ['d3', 18], ['d7', 42]]) {
        if (x.m[key] || k.length < nb) continue;
        const w = k.slice(0, nb), hi = Math.max(...w.map(r => +r[2])), lo = Math.min(...w.map(r => +r[3]));
        x.m[key] = { fav: Math.max(0, L ? hi / x.px - 1 : 1 - lo / x.px), adv: Math.max(0, L ? 1 - lo / x.px : hi / x.px - 1), end: L ? +w[w.length - 1][4] / x.px - 1 : 1 - +w[w.length - 1][4] / x.px };
      }
      let risk = Math.abs(x.px - x.inv); if (risk / x.px < 0.004) risk = x.px * 0.004;
      if (risk / x.px <= 0.25) {
        const sl = L ? x.px - risk : x.px + risk, t = { side: x.side, entry: x.px, sl, tp1: L ? x.px + 2 * risk : x.px - 2 * risk, tp2: L ? x.px + 3 * risk : x.px - 3 * risk, et: 'MKT', rr: 2 };
        const r = judge(t, k), fee = 0.001 * x.px / risk;
        x.sim = { ...r, Rnet: +(r.R - fee).toFixed(2), riskPct: +(risk / x.px * 100).toFixed(2) };
      } else x.sim = { res: 'WIDE' };
      if (k.length >= 42 || now > x.t + 8 * IGS_DAY) x.done = true;   // final after 7 days (42 x 4h)
      await sleep(120);
    }
    if (due.length) save();
  } finally { igsResolving = false; }
}
function igsStats(days) {
  const cut = Date.now() - days * IGS_DAY, T = state.igsTrack.filter(x => x.t >= cut);
  if (!T.length) return '🟢 IGN SYNC: уште нема сигнали во овој период. Првото следење е 24h по сигналот.';
  const med = a => { const v = a.filter(x => x != null && isFinite(x)).sort((p, q) => p - q); return v.length ? v[Math.floor(v.length / 2)] : null; };
  let t = `<b>🟢🔴 IGN / DMP SYNC · ${days}д</b>\nсигнали ${T.length} · со 1д податоци ${T.filter(x => x.m.d1).length}\n<i>во корист / против / крај (медијани) · трејд: SL инвалидација, TP 2R/3R, провизии 0.1%</i>\n`;
  for (const tf of ['4h', '1D']) for (const side of ['L', 'S']) {
    const a = T.filter(x => x.tf === tf && x.side === side); if (!a.length) continue;
    const row = k => { const b = a.filter(x => x.m[k]); return b.length ? `${pc(med(b.map(x => x.m[k].fav)))} / −${(med(b.map(x => x.m[k].adv)) * 100).toFixed(1)}% / ${pc(med(b.map(x => x.m[k].end)))} (${b.length})` : '—'; };
    const fin = a.filter(x => x.done && x.sim && x.sim.res && x.sim.res !== 'WIDE');
    const sl = fin.filter(x => x.sim.res === 'SL').length, tp = fin.filter(x => x.sim.res === 'TP1').length, tp2 = fin.filter(x => x.sim.tp2).length, none = fin.filter(x => x.sim.res === 'NONE').length;
    const exp = fin.length ? fin.reduce((q, x) => q + x.sim.Rnet, 0) / fin.length : null;
    const vd = sl + tp >= 8 && exp != null ? (exp > 0.2 ? '✅' : exp < -0.2 ? '❌' : '➖') : '·';
    const ag = a.filter(x => x.htf != null && (side === 'L' ? x.htf > 0 : x.htf < 0)).length;
    t += `\n<b>${side === 'L' ? '🟢 IGN' : '🔴 DMP'} ${tf}</b> · ${a.length}${tf === '4h' ? ` (1D се согласува ${ag})` : ''}\n1д ${row('d1')}\n3д ${row('d3')}\n7д ${row('d7')}\n` +
      `трејд 7д (завршени ${fin.length}): SL ${sl} · TP1 ${tp}${tp2 ? ' (3R ' + tp2 + ')' : ''} · ништо ${none}${exp != null ? ` → ${exp >= 0 ? '+' : ''}${exp.toFixed(2)}R ${vd}` : ''}\n`;
  }
  t += '\n<b>Последни</b>\n' + [...T].sort((a, b) => b.t - a.t).slice(0, 10).map(x =>
    `${dm(x.t)} ${x.side === 'L' ? '🟢' : '🔴'} ${esc(x.coin)} ${x.tf} ${fp(x.px)}${x.m.d1 ? ` · 1д ${pc(x.m.d1.fav)}/−${(x.m.d1.adv * 100).toFixed(1)}%` : ' · отворено'}${x.sim && x.sim.res && x.sim.res !== 'WIDE' && x.done ? ` · ${x.sim.res}${x.sim.tp2 ? '+3R' : ''} ${x.sim.Rnet >= 0 ? '+' : ''}${x.sim.Rnet}R` : ''}`).join('\n');
  return t + '\n✅ ≥ +0.2R · ➖ неутрално · ❌ ≤ −0.2R · «·» под 8 решени';
}
async function igsOne(c) {
  const now = Date.now(), r = await igsCoin(c, now);
  if (!r) return `❌ ${esc(c)}USDT: нема 4h податоци`;
  const f = (k, tf) => { const x = r[k]; if (!x) return `${tf}: премалку историја`; const s = x.recent; if (!s) return `${tf}: нема сигнал`;
    return `${tf}: ${s.side === 'L' ? '🟢 IGN' : '🔴 DMP'} пред ${x.barsAgo} св. (${dm(s.t)}) · ${fp(s.px)} · инв ${fp(s.inv)} · ${esc(s.mom.type)} ${dm(s.mom.t)} → ${esc(s.flow.type)}${igsHtf(s, s.side)}`; };
  return `<b>${esc(c)}.P · IGN SYNC</b>\n${f('h4', '4h')}\n${f('d1', '1D')}\n1D состојба: ${r.d1state > 0 ? '▲ sync UP + CCI>0' : r.d1state < 0 ? '▼ sync DOWN + CCI<0' : '➖ неутрално'}`;
}
async function igsLoop() {
  await sleep(120e3);
  if (!IGS) { log('IGN SYNC off:', IGS_ERR); if (state.chatId) await send(IGS_WARN()); return; }
  for (;;) {
    const nowB = Math.floor(Date.now() / IGS_H4) * IGS_H4;
    if (state.chatId && (!state.igsLast || state.igsLast.ts < nowB + 5 * 60e3) && Date.now() >= nowB + 5 * 60e3) await igsCycle();
    const nxt = Math.floor(Date.now() / IGS_H4) * IGS_H4 + IGS_H4 + 5 * 60e3;   // 5 min after every 4h close (after 🧭)
    await sleep(Math.max(30e3, nxt - Date.now()));
  }
}

// ---------- 🪜 ТАБЛА (2026-12-21) ----------
// The weekly long/short list (board.json on main, written after the weekly analysis; the same file board.html shows).
// Every 15 min (bar close + 75 s): last prices from Binance -> state per coin. A message only on a change INTO
// ВО ЗОНА / ПОНИШТЕН (SL) / ЦЕЛ 1, once per coin+state per week. A new week starts silent (states seeded, no alerts).
const BOARD_URL = 'https://raw.githubusercontent.com/CriptoLuny/alpha-scout-/main/board.json';
const BOARD_PAGE = () => CFG.pageUrl.replace(/\/?$/, '/') + 'board.html';
const BD_LAB = { OVER: '⚠ ПОМИНА ЗОНА', MISS: 'отиде без влез', SL: '❌ ПОНИШТЕН', T1: '🎯 ЦЕЛ 1', ZONE: '✅ ВО ЗОНА', NEAR: 'блиску', BRK: 'чека пробив', WAIT: 'чека', NA: 'нема цена' };
const BD_HINT = {
  ZONE: '➡ Во зона. Влез само со ✅ CLEAN15 A/B (пушти пребарување на коинот).',
  SL: '➡ Сетапот е поништен (SL допрен, и со фитил), тргни го од план.',
  OVER: '➡ Цената ја помина зоната кон SL. Не влегувај; ако си внатре, SL е близу.',
  T1: '➡ Цел 1: затвори дел, SL на влез.',
};
const bdMid = x => (x.z[0] + x.z[1]) / 2;
const bdRR = x => x.s === 'L' ? (x.t[0] - bdMid(x)) / (bdMid(x) - x.sl) : (bdMid(x) - x.t[0]) / (x.sl - bdMid(x));
// 2026-12-23: status from the 1h path since the week start (wicks count), like board.html:
//   SL touched = SL · T1 after the zone was touched = T1 · T1 without the zone = MISS · past the zone on the SL side = OVER
function bdPath(x, k) {
  if (!Array.isArray(k) || !k.length) return null;
  const L = x.s === 'L'; let inz = false;
  for (const b of k) {
    const t = b[0], h = +b[2], l = +b[3];
    if (h >= x.z[0] && l <= x.z[1]) inz = true;
    if (L ? l <= x.sl : h >= x.sl) return { ev: 'SL', t, v: L ? l : h, inz };
    if (L ? h >= x.t[0] : l <= x.t[0]) return { ev: inz ? 'T1' : 'MISS', t, v: L ? h : l, inz };
  }
  return { ev: null, inz };
}
function bdState(x, p, q) {
  if (q && q.ev) return q.ev;
  if (!(p > 0)) return 'NA';
  if (x.s === 'L' ? p <= x.sl : p >= x.sl) return 'SL';
  if (x.s === 'L' ? p >= x.t[0] : p <= x.t[0]) return q && !q.inz ? 'MISS' : 'T1';
  if (p >= x.z[0] && p <= x.z[1]) return 'ZONE';
  if (x.b && (x.s === 'L' ? p < x.z[0] : p > x.z[1])) return 'BRK';
  if (x.s === 'L' ? p < x.z[0] : p > x.z[1]) return 'OVER';
  const e = p > x.z[1] ? x.z[1] : x.z[0];
  return Math.abs(e / p - 1) <= 0.05 ? 'NEAR' : 'WAIT';
}
function bdLine(x, p, st) {
  return `<b>${esc(x.c)}</b> ${x.s === 'L' ? 'лонг' : 'шорт'} · ${BD_LAB[st]} · ${p > 0 ? fp(p) : '—'} · зона ${fp(x.z[0])}–${fp(x.z[1])} · SL ${fp(x.sl)} · ${bdRR(x).toFixed(1)}R`;
}
let bdBusy = false;
async function boardCycle(force = false) {
  if (bdBusy) return; bdBusy = true;
  try {
    const b = await bget(BOARD_URL + '?_=' + Date.now());
    if (!b || !Array.isArray(b.items)) return;
    const tk = await bget(`${FAPI}/ticker/price`);
    if (!Array.isArray(tk)) return;
    const px = {}; for (const t of tk) if (t.symbol?.endsWith('USDT')) px[t.symbol.slice(0, -4)] = +t.price;
    const bd = state.board && state.board.week === b.week ? state.board : (state.board = { week: b.week, st: {}, sent: {}, seeded: false });
    bd.items = b.items; bd.avoid = b.avoid || []; bd.regime = b.regime || ''; bd.px = {};
    const out = [];
    for (const x of b.items) {
      const since = b.since ? Date.parse(b.since) : Date.parse(b.week + 'T00:00:00Z');
      const kl = isFinite(since) ? await bget(`${FAPI}/klines?symbol=${x.c}USDT&interval=1h&limit=1000&startTime=${since}`).catch(() => null) : null;
      const p = px[x.c], st = bdState(x, p, bdPath(x, kl)), prev = bd.st[x.c]; bd.px[x.c] = p;
      bd.st[x.c] = st;
      if (!bd.seeded || prev === st || !BD_HINT[st]) continue;
      const k = x.c + ':' + st; if (bd.sent[k]) continue; bd.sent[k] = Date.now();
      out.push({ x, p, st });
    }
    bd.seeded = true; bd.last = Date.now(); save();
    log('board', b.week, b.items.length, 'coins,', out.length, 'alerts');
    if (out.length && state.boardOn !== false && !inQuiet() && Date.now() >= state.muteUntil)
      await sendSug(out.map(o => `🪜 ${bdLine(o.x, o.p, o.st)}\n${esc(o.x.w || '')}\n${BD_HINT[o.st]}${o.st === 'ZONE' && sizeTxt(o.p, o.x.sl) ? '\n' + sizeTxt(o.p, o.x.sl) : ''}\n${binLinks(o.x.c, null, { side: o.x.s, e: o.st === 'ZONE' ? o.p : bdMid(o.x), sl: o.x.sl, tp: o.x.t })}`).join('\n\n') + `\n\n<a href="${BOARD_PAGE()}">🪜 Табла</a>`, out.filter(o => o.st === 'ZONE').map(o => ({ coin: o.x.c, side: o.x.s })));
  } catch (e) { log('board', e.message); }
  finally { bdBusy = false; }
}
function boardText() {
  const bd = state.board; if (!bd || !bd.items) return '🪜 Табла: уште не е вчитана (board.json).';
  const ord = { SL: 0, T1: 1, OVER: 2, ZONE: 3, NEAR: 4, BRK: 5, WAIT: 6, MISS: 7, NA: 8 };
  const rows = bd.items.slice().sort((a, b) => ord[bd.st[a.c]] - ord[bd.st[b.c]]).map(x => bdLine(x, bd.px?.[x.c], bd.st[x.c]));
  return `<b>🪜 ТАБЛА · недела ${esc(bd.week)}</b> · ${esc(bd.regime)} · цени ${bd.last ? hhmm(bd.last) : '—'}\n\n${rows.join('\n')}\n\n<a href="${BOARD_PAGE()}">отвори таблата</a> · /board off|on`;
}
async function boardLoop() {
  await sleep(30e3);
  for (;;) {
    if (state.chatId) { await boardCycle(); await checkCycle(); }
    const nxt = Math.floor(Date.now() / BAR) * BAR + BAR + 75e3;
    await sleep(nxt - Date.now());
  }
}

// ---------- 🔎 ДОСИЕ (2026-12-21) ----------
// The 5 checks (dossier.mjs) for: board coins + board "avoid" + top 30 of the last full scan + /check requests (7 days),
// max CHECK_MAX, every 15 min after the board. Published as bot/log/check.json on GH_BRANCH (botlog), where Claude
// reads it before any long / short / avoid call. /check XYZ shows the same in Telegram.
const CHECK_FILE = 'bot/log/check.json', CHECK_MAX = 60;
if (!state.checkReq) state.checkReq = {};
const ghShas = {};
async function ghPutJson(file, doc, msg) {
  if (!GH.token) return false;
  const content = Buffer.from(JSON.stringify(doc, null, 1)).toString('base64');
  for (let attempt = 0; attempt < 2; attempt++) {
    if (ghShas[file] == null) {
      const g = await ghApi('GET', `/contents/${file}?ref=${encodeURIComponent(GH.branch)}`);
      if (g.status === 200) ghShas[file] = g.j.sha;
      else if (g.status === 404) { await ghEnsureBranch(); ghShas[file] = ''; }
      else throw new Error(`GitHub ${g.status}: ${g.j?.message || ''}`);
    }
    const p = await ghApi('PUT', `/contents/${file}`, { message: msg, content, branch: GH.branch, ...(ghShas[file] ? { sha: ghShas[file] } : {}) });
    if (p.status === 200 || p.status === 201) { ghShas[file] = p.j.content.sha; return true; }
    if (p.status === 409 || p.status === 422) { ghShas[file] = null; continue; }
    throw new Error(`GitHub ${p.status}: ${p.j?.message || ''}`);
  }
  throw new Error('GitHub: sha конфликт');
}
async function chkMarket() {
  const [pi, fi, tk] = await Promise.all([bget(`${FAPI}/premiumIndex`), bget(`${FAPI}/fundingInfo`), bget(`${FAPI}/ticker/price`)]);
  const fr = {}, frH = {}, px = {};
  if (Array.isArray(pi)) for (const x of pi) if (x.symbol?.endsWith('USDT')) fr[x.symbol.slice(0, -4)] = +x.lastFundingRate;
  if (Array.isArray(fi)) for (const x of fi) if (x.symbol?.endsWith('USDT')) frH[x.symbol.slice(0, -4)] = +x.fundingIntervalHours || 8;
  if (Array.isArray(tk)) for (const x of tk) if (x.symbol?.endsWith('USDT')) px[x.symbol.slice(0, -4)] = +x.price;
  return { fr, frH, px };
}
async function chkCoin(c, mk) {
  const [k1d, k4h, oi, lsr] = await Promise.all([
    bget(`${FAPI}/klines?symbol=${c}USDT&interval=1d&limit=60`),
    bget(`${FAPI}/klines?symbol=${c}USDT&interval=4h&limit=120`),
    bget(`${FDATA}/openInterestHist?symbol=${c}USDT&period=4h&limit=84`),
    bget(`${FDATA}/globalLongShortAccountRatio?symbol=${c}USDT&period=4h&limit=1`)]);
  if (!Array.isArray(k1d) || !Array.isArray(k4h) || !k4h.length) return { err: 'нема податоци' };
  const now = Date.now();
  return DOS.dossier({ k1d: k1d.filter(k => +k[6] < now), k4h: k4h.filter(k => +k[6] < now), oi4h: Array.isArray(oi) ? oi : [],
    fr: mk.fr[c] ?? null, frH: mk.frH[c] || 8, ls: Array.isArray(lsr) && lsr.length ? +lsr[lsr.length - 1].longShortRatio : null, px: mk.px[c] });
}
function chkList() {
  const out = new Map(), bd = state.board, now = Date.now();
  (bd?.items || []).forEach(x => out.set(x.c, 'board'));
  (bd?.avoid || []).forEach(a => { if (!out.has(a[0])) out.set(a[0], 'avoid'); });
  for (const c in state.checkReq) { if (now - state.checkReq[c] > 7 * 86400e3) delete state.checkReq[c]; else if (!out.has(c)) out.set(c, 'request'); }
  (state.lastTop || []).forEach(c => { if (!out.has(c)) out.set(c, 'top'); });
  return [...out.entries()].slice(0, CHECK_MAX);
}
let chkBusy = false, chkDoc = null;
async function checkCycle() {
  if (chkBusy) return; chkBusy = true;
  try {
    const mk = await chkMarket(), coins = {}, list = chkList();
    for (const [c, why] of list) {
      try { coins[c] = { why, ...(await chkCoin(c, mk)) }; } catch (e) { coins[c] = { why, err: String(e.message).slice(0, 80) }; }
      await sleep(100);
    }
    const now = Date.now();
    chkDoc = { generated: new Date(now).toISOString(), generatedSk: skIso(now), tz: 'Europe/Skopje', board: state.board?.week || null,
      note: '5 checks per coin: trend1d/trend4h + range7d/14d (structure) · leg30d (latest 30d leg up or down, start, deepest pullback or highest bounce, retr now, fib) · flow14d/flow3d (OBV, Chaikin A/D, taker CVD as % of the volume of the window) · oi (coins + USD, 3d/14d) · funding + ls. why = board | avoid | request | top. Binance USDT-M, closed bars.',
      coins };
    state.chkLast = now; save();
    log('check', list.length, 'coins');
    try { await ghPutJson(CHECK_FILE, chkDoc, `check ${skIso(now)} (${list.length} coins)`); state.chkPub = now; delete state.chkErr; }
    catch (e) { state.chkErr = String(e.message).slice(0, 120); log('check gh', e.message); }
    save();
  } catch (e) { log('check', e.message); }
  finally { chkBusy = false; }
}

// ---------- TELEGRAM ----------
const TG = `https://api.telegram.org/bot${CFG.token}`;
async function tg(method, body, ms = 15000) {
  try {
    const r = await fetch(`${TG}/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(ms) });
    return await r.json();
  } catch { return null; }
}
function chunk(t, n = 3900) {
  const out = []; let cur = '';
  for (const b of t.split('\n\n')) { if (cur && (cur + '\n\n' + b).length > n) { out.push(cur); cur = b; } else cur = cur ? cur + '\n\n' + b : b; }
  if (cur) out.push(cur); return out;
}
async function send(text, chat = state.chatId) {
  if (!chat) return;
  for (const part of chunk(text)) await tg('sendMessage', { chat_id: chat, text: part, parse_mode: 'HTML', link_preview_options: { is_disabled: true } });
}
async function sendDoc(name, text, caption) {
  const fd = new FormData();
  fd.append('chat_id', state.chatId); fd.append('caption', caption || '');
  fd.append('document', new Blob([text], { type: 'text/plain' }), name);
  try { await fetch(`${TG}/sendDocument`, { method: 'POST', body: fd, signal: AbortSignal.timeout(30000) }); } catch (e) { log('sendDoc', e.message); }
}

const HELP = [
  '<b>αSCOUT бот</b> · CLEAN15 A/B на затворена 15m свеќа',
  '/scan — цел скен + CLEAN15 сега',
  '/coin XYZ — CLEAN15 за еден коин',
  '/digest — DIGEST како .txt',
  '/fav XYZ — додај/тргни favorite · /favs — листа',
  '/strict — само 🟢GO (on/off)',
  '/why 48 — зошто нема сигнали (статистика по гејт)',
  '/near — 👀 9/10 известувања (on/off, не е влез)',
  '/nearstats 72 — што се случило после 9/10 и A/B (по гејт)',
  '/alarm — 🔥🧯 аларм on/off · /alarm both — ▲ или ▲▼ · /alarm early — ⚡ EARLY on/off',
  '/sync — 🟢 IGN / 🔴 DMP SYNC пораки on/off · /sync ign — само IGN · /sync all · /sync now · /sync XYZ',
  '/syncstats 14 — што следи по IGN / DMP SYNC (1/3/7 дена + трејд)',
  '/igstats 72 — што се случило после 🔥 ⚡ 🧯 (1h/4h)',
  '/check XYZ — 🔎 досие на коин (структура, поврат, тек, OI, FR/L/S)',
  '/board — 🪜 неделна табла (зона/SL/цел) · /board off|on — пораки',
  '/risk 64 2 — 📏 сметка и % ризик (секој ден сама се ажурира; /risk auto off|on) · /guard — 🛡 позиции и стопови · /guard off|on',
  '/plan BANK short 15m (или 5m, 30m, 1h, 4h) · /plan BANK long 0.0128 — 📐 SL, TP и големина пред влез (без цена = сегашна) · /plan BANK — за отворена позиција · /planstats — колку биле добри',
  '/watch — 👁 условите што ги чекам од /plan (1h затворање) · /watch off|on',
  '/trade — 📝 нарачки со твоја потврда: копче 🟢 Активирај / ⏹ Исклучи, состојба, резултати · /cancel BANK — откажи влез што чека · копче 🛡 авто за рачни позиции: 1R + SL + TP',
  '/auto — 🤖 автоматски трејдови на хартија (без пари), извештај секоја вечер во 21:00 · /auto off|on',
  '/ideja magma long — 💡 твоја идеја на хартија: ја мерам од моментот кога ја праќаш · /ideja magma long sl 3.26 tp 5.5 · /ideja magma tp 5.5 — смени цел · /ideja — резултат · /ideja zatvori magma',
  '/ct — 🧭 сите следени коини по фаза · /ct off|on — пораки за фаза',
  '/story XYZ — историја и фаза на коин',
  '/ctstats 14 — што следи по секоја фаза (72h)',
  '/mute 60 · /unmute',
  '/quiet 01:00-08:30 · /quiet off — ноќна тишина',
  '/log — 📒 дневник на сигнали (GitHub) · /log now — качи сега',
  '/status',
].join('\n');

async function handle(text) {
  const [cmdRaw, argRaw] = text.split(/\s+/);
  const cmd = cmdRaw.toLowerCase().split('@')[0];
  const coinArg = String(argRaw || '').toUpperCase().replace(/\.P$/, '').replace(/USDT$/, '');
  const busy = () => queueLen ? send(`⏳ Во ред (${queueLen} задачи пред тебе)...`) : null;
  switch (cmd) {
    case '/start': {                          // 📲 from the scanner page: /start p_L_TOSHI = /plan TOSHI long. A plan only, never an order.
      const m = /^([pu])_([LS])_([A-Za-z0-9_-]{1,60})$/.exec(argRaw || ''); if (!m) return send(HELP);
      const c = m[1] === 'p' ? m[3] : Buffer.from(m[3], 'base64url').toString('utf8');
      return /^[\p{L}\p{N}]{1,30}$/u.test(c) ? handle(`/plan ${c} ${m[2] === 'L' ? 'long' : 'short'}`) : send(HELP);
    }
    case '/help': return send(HELP);
    case '/scan': {
      await busy(); await send('⏳ Цел скен + CLEAN15 (неколку минути)...');
      const r = await job(async () => { await fullScan(); return cleanCycle(); });
      return r.rows.length ? sendCards(head(r), r.rows) : send(head(r) + '\nНема A/B во моментов.');
    }
    case '/coin': {
      if (!coinArg) return send('Пример: /coin ARK');
      await busy();
      const r = await job(async () => {
        if (!page) await loadPage();
        return inPage(async (c) => {
          const r = await evalClean15Cached(c, true);
          if (!r) return null;
          const f = x => x == null ? '—' : fmt(x);
          const side = (sd, a) => sd.pass
            ? `${a} ${sd.flags.length ? 'B' : 'A'} ${sd.mode} · E ${f(sd.entry)} ${sd.entryType} · SL ${f(sd.sl)} · TP1 ${f(sd.tp1)} (${sd.rr.toFixed(1)}R) · ≤${sd.maxLev}x`
            : `${a} ${sd.gates.filter(g => g.ok).length}/${sd.gates.length} ✗ ` + sd.gates.filter(g => !g.ok).map(g => g.id + ' ' + g.note).join('; ');
          const g = r.grade === 'WAIT' ? null : suGate(r, r.best === 'L' ? 'bull' : 'bear');
          return { head: `${r.grade === 'WAIT' ? '⏳ WAIT' : '✅' + r.grade + (r.best === 'L' ? ' ▲' : ' ▼')}${g ? ' · ' + (g.status === 'GO' ? '🟢GO' : '👁WATCH') : ''}`,
            trnd: clnTrendTxt(r.st), loc: clnLocTxt(r.st), L: side(r.L, '▲'), S: side(r.S, '▼'), why: g?.why || [], ctx: clnFundTxt(c, r.fr) + ' | ' + clnTopTxt(r.top) + ' | ' + clnLegTxt(r.leg, r.price) };
        }, coinArg);
      });
      if (!r) return send(`❌ ${esc(coinArg)}USDT — нема 15m податоци / не постои / delist`);
      return send(`<b>${esc(coinArg)}.P</b> · ${r.head}\n📐 ${esc(r.trnd)}\n📍 ${esc(r.loc)}\n${esc(r.L)}\n${esc(r.S)}` +
        (r.why.length ? `\n⛔ ${esc(r.why.join(' · '))}` : '') + `\n<i>${esc(r.ctx)}</i>`);
    }
    case '/digest': {
      await busy();
      const txt = await job(async () => {
        if (!state.lastFull || !page) { await fullScan(); await cleanCycle(); }
        return inPage(async () => { buildDigest(); await refreshOi24ForDigest().catch(() => {}); if (typeof refreshRp4ForDigest === 'function') await refreshRp4ForDigest().catch(() => {}); return buildDigest(); });
      });
      return sendDoc(`ascout-digest-${hhmm().replace(':', '')}.txt`, txt, `αSCOUT DIGEST · ${hhmm()}`);
    }
    case '/fav': {
      if (!coinArg) return send('Пример: /fav ARK');
      const on = await job(async () => { if (!page) await loadPage(); return inPage(c => { S.favorites.has(c) ? S.favorites.delete(c) : S.favorites.add(c); saveFavs(); return S.favorites.has(c); }, coinArg); });
      return send(on ? `⭐ ${esc(coinArg)} додаден (секогаш во CLEAN15 shortlist)` : `${esc(coinArg)} тргнат од favorites`);
    }
    case '/favs': {
      const l = await job(async () => { if (!page) await loadPage(); return inPage(() => [...S.favorites].sort()); });
      return send(l.length ? '⭐ ' + esc(l.join(', ')) : 'Нема favorites');
    }
    case '/log': {
      if (/^now$/i.test(argRaw || '')) { if (!GH.token) return send(logStatus()); const n = await publishLog(true); return send(n != null ? `📒 Качено: ${n} настани (${GH.hours}h)` : '⚠️ ' + esc(state.ghLog.err || 'не успеа')); }
      const cut = Date.now() - GH.hours * 3600e3, ev = state.evLog.filter(x => x.t >= cut), c = {};
      for (const x of ev) c[x.type] = (c[x.type] || 0) + 1;
      return send(logStatus() + `\n${GH.hours}h: ` + (Object.keys(c).length ? Object.entries(c).map(([k, v]) => `${k} ${v}`).join(' · ') : 'нема настани') + (GH.token ? `\n<a href="https://raw.githubusercontent.com/${esc(GH.repo)}/${esc(GH.branch)}/${esc(GH.file)}">events.json</a>` : ''));
    }
    case '/strict': state.strict = !state.strict; save(); return send(`Само 🟢GO: ${state.strict ? 'ON' : 'OFF'}`);
    case '/igstats': { const h = Math.min(240, Math.max(1, parseInt(argRaw) || 72)); await resolveIg(); return send(igStats(h)); }
    case '/sync': {
      if (!IGS) return send(IGS_WARN());
      const a = String(argRaw || '').toLowerCase();
      if (!a) { state.igsOn = !(state.igsOn !== false); save(); return send(`🟢 IGN SYNC пораки: ${state.igsOn ? 'ON' : 'OFF'}`); }
      if (a === 'on' || a === 'off') { state.igsOn = a === 'on'; save(); return send(`🟢 IGN SYNC пораки: ${state.igsOn ? 'ON' : 'OFF'}`); }
      if (a === 'ign' || a === 'all') { state.igsMode = a; save(); return send(`🟢 IGN SYNC: ${a === 'ign' ? 'само 🟢 IGN' : '🟢 IGN + 🔴 DMP'}`); }
      if (a === 'now') { await send('⏳ IGN SYNC скен на целиот пазар (~1–2 мин)...'); const r = await igsCycle(true); return send(r ? `🟢 IGN SYNC: ${r.uni} коини · нови сигнали ${r.fresh.length}${r.fresh.length ? '' : ' (последната затворена 4h свеќа)'}` : '⚠️ IGN SYNC веќе тече или грешка'); }
      return send(await igsOne(coinArg));
    }
    case '/syncstats': { if (!IGS && !(state.igsTrack || []).length) return send(IGS_WARN()); const d = Math.min(30, Math.max(1, parseInt(argRaw) || 14)); await igsResolve(); return send(igsStats(d)); }
    case '/alarm': {
      if (/^early$/i.test(argRaw || '')) { state.earlyOn = !state.earlyOn; save(); return send(`⚡ EARLY аларм: ${state.earlyOn ? 'ON' : 'OFF'}`); }
      if (/^both$/i.test(argRaw || '')) { state.alarmBoth = !state.alarmBoth; save(); aLoadedAt = 0; return send(`🔥 ALARM насока: ${state.alarmBoth ? '▲▼ (и паѓања)' : '▲ (само раст)'}`); }
      if (/^on$/i.test(argRaw || '')) state.alarm = true; else if (/^off$/i.test(argRaw || '')) state.alarm = false; else if (!argRaw) state.alarm = !state.alarm;
      save(); alarmPoll().catch(() => {});
      return send(state.alarm ? '🔥 ALARM вклучен · првите 5–15 мин собира податоци' : '🔥 ALARM исклучен');
    }
    case '/nearstats': { const h = Math.min(168, Math.max(1, parseInt(argRaw) || 72)); await resolveTracks(); return send(nearStats(h)); }
    case '/why': { const h = Math.min(72, Math.max(1, parseInt(argRaw) || 24)); return send(whyReport(h)); }
    case '/near': state.near = !state.near; save(); return send(`👀 9/10 известувања: ${state.near ? 'ON' : 'OFF'}\n(само за следење, влез е само ✅A/B)`);
    case '/check': {
      if (!coinArg) return send('Пример: /check TRUST');
      state.checkReq[coinArg] = Date.now(); save();
      const mk = await chkMarket(), d = await chkCoin(coinArg, mk);
      if (chkDoc) chkDoc.coins[coinArg] = { why: 'request', ...d };
      if (d.err) return send(`❌ ${esc(coinArg)}USDT — ${esc(d.err)}`);
      return send(`🔎 <b>${esc(coinArg)}.P</b> · ${fp(d.px)}\n${esc(d.summary)}\n${binLinks(coinArg)}`);
    }
    case '/risk': {
      if (!GRD) return send(guardText());
      const args = text.split(/\s+/).slice(1);
      if (/^auto$/i.test(args[0] || '')) { state.riskAuto = !/^off$/i.test(args[1] || ''); save(); args.length = 0; }
      if (args.length) { const r = GRD.parseRisk(args, state.risk?.pct); if (r.err) return send('⚠️ ' + r.err); state.risk = r; for (const m of Object.values(state.guard.pos)) delete m.riskR; save(); }
      const R = GRD.oneR(state.risk);
      return send(R ? `📏 Сметка ${state.risk.bal} USDT · ризик ${state.risk.pct}% → <b>1R = ${usd(R)}</b>\n${state.riskAuto !== false && grdOn() ? 'Секој ден во 09:00 сам ја читам сметката. За рачно: /risk auto off' : 'Сметката ја менуваш рачно. За автоматски секој ден: /risk auto on'}` : '📏 1R не е поставен. Пример: /risk 64 2');
    }
    case '/plan': {
      if (!GRD) return send(guardText());
      if (!coinArg) return send('Пример: /plan BANK long 0.0128');
      const tfm = text.match(/\s(5m|15m|30m|1h|4h)\b/i), tf = tfm && PLN?.TF ? tfm[1].toLowerCase() : '', [, , sd, pr] = text.replace(/\s(5m|15m|30m|1h|4h)\b/i, '').split(/\s+/), open = grdLast && Date.now() - grdLast.t < 5 * 60e3 ? grdLast.positions.find(p => p.c === coinArg) : null;
      const side = /^(l|long|лонг)$/i.test(sd || '') ? 'L' : /^(s|short|шорт)$/i.test(sd || '') ? 'S' : null;
      if (!side && !open) return send('Напиши и насока: /plan ' + esc(coinArg) + ' long или short');
      const mine = !side || (open && open.side === side && !pr) ? open : null, s = mine ? mine.side : side;
      const e = mine ? mine.entry : +String(pr || '').replace(',', '.') || 0;
      const r = await planGet(coinArg, s, e, mine?.mark, !!mine, mine ? '' : tf);
      if (!r) return send(`❌ ${esc(coinArg)}USDT: нема податоци`);
      if (!mine) { planTrack(coinArg, s, r, '', tf); watchAdd(coinArg, s, r); return planReply(coinArg, s, r, e); }
      const alt = !mine ? r.alt?.other : null, show = alt ? alt.p : !mine && r.better && r.grade !== 'GO' ? r.better : r.now;             // what the 📐 link draws
      const msg = `<b>${esc(coinArg)}</b> ${sideTxt(s)} · ${mine ? 'влез ' + fp(e) + ' (отворена)' : e ? 'влез ' + fp(e) + ' · сега ' + fp(r.px) : 'сега ' + fp(r.px)}\n${planText(r, mine ? mine.qty * mine.entry : 0, s, mine ? GRD.riskOf(mine, GRD.stopsFor(mine, grdLast.algo)) : null)}\n${binLinks(coinArg, null, show ? { side: alt ? alt.side : s, e: show.entry, sl: show.sl, tp: [show.tp1, show.tp2] } : null)}${!mine && r.better && show === r.better ? '\n(📐 го црта подобриот влез)' : alt ? `\n(📐 го црта предлогот за ${sideTxt(alt.side)})` : ''}`;
      const nk = mine ? slButton(mine, GRD.riskOf(mine, GRD.stopsFor(mine, grdLast.algo)), r) : null;
      return sendKb(msg + (nk ? '\n' + nk.txt : ''), mine ? nk && nk.rows : tradeButtons(coinArg, s, r));
    }
    case '/trade': {
      if (/^(on|off)$/i.test(argRaw || '')) return tradeSwitch(/^on$/i.test(argRaw));
      return sendKb(tradeText(), tradePanel());
    }
    case '/cancel': {
      const t = state.trades.find(t => t.c === coinArg && ['SENDING', 'WAIT'].includes(t.st)); if (!t) return send('Нема нарачка што чека' + (coinArg ? ' за ' + esc(coinArg) : '. Пример: /cancel BANK'));
      t.cancel = true; save(); return send(`⏳ Ја откажувам нарачката за ${esc(t.c)}...`);
    }
    case '/watch': {
      if (/^(off|on)$/i.test(argRaw || '')) { state.watchOff = /^off$/i.test(argRaw); if (state.watchOff) state.watch = []; save(); return send(state.watchOff ? '👁 Чекање на услови: OFF, листата е избришана.' : '👁 Чекање на услови: ON'); }
      return sendKb(watchText(), watchKb());
    }
    case '/ideja': case '/idea': case '/идеја': return ideaCmd(text.replace(/^\S+\s*/, ''));
    case '/planstats': return send(planStatsText());
    case '/auto': {
      if (!AUT) return send('🤖 Авто: исклучено, фали auto.mjs');
      const A = autoState(); if (/^live$/i.test(argRaw || '')) return send('🤖 Вистински режим не постои. Ова е само хартија, без пари.');
      if (/^(off|on)$/i.test(argRaw || '')) { A.on = /^on$/i.test(argRaw); if (!A.on) A.sets = {}; save(); return send(A.on ? '🤖 Авто (хартија): ON' : '🤖 Авто (хартија): OFF. Нема нови влезови, отворените се бројат до крај.'); }
      return send(AUT.report(A, Date.now(), esc) + (autoErr ? '\n⚠ Последните проверки не успеаја: ' + esc(autoErr) : ''));
    }
    case '/guard': {
      if (/^(off|on)$/i.test(argRaw || '')) { state.guard.on = /^on$/i.test(argRaw); save(); return send('🛡 Чувар: ' + (state.guard.on ? 'ON' : 'OFF')); }
      await guardCycle(); return send(guardText());
    }
    case '/board': {
      if (/^off$/i.test(argRaw || '')) { state.boardOn = false; save(); return send('🪜 Пораки од таблата: OFF (следењето продолжува)'); }
      if (/^on$/i.test(argRaw || '')) { state.boardOn = true; save(); return send('🪜 Пораки од таблата: ON'); }
      await boardCycle(); return send(boardText());
    }
    case '/ct': {
      if (/^off$/i.test(argRaw || '')) { state.ctOn = false; save(); return send('🧭 Пораки за фаза: OFF (следењето продолжува)'); }
      if (/^on$/i.test(argRaw || '')) { state.ctOn = true; save(); return send('🧭 Пораки за фаза: ON'); }
      return send(ctBoard());
    }
    case '/story': {
      if (!coinArg) return send('Пример: /story EVAA');
      if (!state.ct[coinArg]) { ctWatch(coinArg, '/story'); await send(`⏳ ${esc(coinArg)} додаден во следење, ја читам историјата (14 дена)...`); }
      if (!state.ct[coinArg].st || Date.now() - (state.ct[coinArg].lastBar || 0) > 2 * 3600e3) { await ctEvalCoin(coinArg); save(); }
      if (!state.ct[coinArg].st) { const er = state.ct[coinArg].err; delete state.ct[coinArg]; save(); return send(`❌ ${esc(coinArg)}USDT — ${esc(er || 'нема податоци')}`); }
      return send(ctStory(coinArg));
    }
    case '/ctstats': { const d = Math.min(60, Math.max(1, parseInt(argRaw) || 14)); await ctResolve(); return send(ctStats(d)); }
    case '/mute': { const m = parseInt(argRaw) || 60; state.muteUntil = Date.now() + m * 60e3; save(); return send(`🔕 Тишина до ${hhmm(state.muteUntil)}`); }
    case '/unmute': state.muteUntil = 0; save(); return send('🔔 Алармите се вклучени');
    case '/quiet': {
      if (argRaw && /^off$/i.test(argRaw)) { state.quiet = null; save(); return send('🌙 Ноќна тишина: OFF'); }
      if (argRaw) {
        const q = text.slice(cmdRaw.length).trim();
        if (!parseQuiet(q)) return send('Формат: /quiet 01:00-08:30 или /quiet off');
        state.quiet = q.replace(/\s+/g, ''); save();
      }
      return send(state.quiet ? `🌙 Ноќна тишина: ${esc(state.quiet)} (без аларми)${inQuiet() ? ' · сега активна' : ''}` : '🌙 Ноќна тишина: OFF');
    }
    case '/status': {
      const f = state.lastFull, c = state.lastClean;
      return send([
        f ? `Build ${esc(f.ver)} ${esc(f.code)} · ${esc(f.build)}` : 'Build: уште не е вчитан',
        f ? `Цел скен ${hhmm(f.ts)} · ${f.uni} коини · ${f.n} сигнали · ${(f.dur / 1000).toFixed(0)}s` : 'Цел скен: —',
        c ? `CLEAN15 ${hhmm(c.ts)} · A${c.A} B${c.B} WAIT${c.W} · ${(c.dur / 1000).toFixed(0)}s` : 'CLEAN15: —',
        `Strict ${state.strict ? 'ON' : 'OFF'} · 9/10 ${state.near ? 'ON' : 'OFF'} · ${state.muteUntil > Date.now() ? '🔕 до ' + hhmm(state.muteUntil) : '🔔 активен'} · ред ${queueLen}`,
        `🌙 Тишина ${state.quiet ? esc(state.quiet) + (inQuiet() ? ' (сега)' : '') : 'OFF'}`,
        `📊 Следење: ${state.track.filter(x => !x.res).length} отворени · ${state.track.filter(x => x.res).length} завршени`,
        await alarmStatus(),
        `🔎 Досие: ${state.chkLast ? 'пресметано ' + hhmm(state.chkLast) : '—'}${state.chkPub ? ' · на GitHub ' + hhmm(state.chkPub) : ''}${state.chkErr ? ' · ⚠️ ' + esc(state.chkErr) : ''}`,
        `🪜 Табла: ${state.board?.items ? state.board.items.length + ' коини · недела ' + state.board.week + ' · цени ' + (state.board.last ? hhmm(state.board.last) : '—') : '—'} · пораки ${state.boardOn !== false ? 'ON' : 'OFF'}`,
        `🧭 Континуитет: ${Object.keys(state.ct).length} коини · ${state.ctLast ? 'проверка ' + hhmm(state.ctLast) : '—'} · пораки ${state.ctOn !== false ? 'ON' : 'OFF'}`,
        logStatus(),
        !IGS ? `⚠️ IGN SYNC: исклучен — фали igsync.js (види /sync)` : `🟢 IGN SYNC: ${state.igsOn !== false ? 'ON' : 'OFF'} (${state.igsMode === 'ign' ? 'IGN' : 'IGN+DMP'}) · ${state.igsLast ? `проверка ${hhmm(state.igsLast.ts)} · ${state.igsLast.ok}/${state.igsLast.n} коини · нови 4h ${state.igsLast.h4} / 1D ${state.igsLast.d1}` : 'прва проверка по следното 4h затворање'} · следење ${state.igsTrack.length}`,
      ].join('\n'));
    }
  }
}

async function pollLoop() {
  for (;;) {
    const r = await tg('getUpdates', { offset: state.offset, timeout: 30, allowed_updates: ['message', 'callback_query'] }, 40000);
    if (!r?.ok) { await sleep(3000); continue; }
    for (const u of r.result) {
      state.offset = u.update_id + 1;
      if (u.callback_query) { onTap(u.callback_query).catch(e => { log('tap', e.message); send('⚠️ ' + esc(e.message)); }); continue; }
      const m = u.message; if (!m?.text) continue;
      const chat = String(m.chat.id);
      if (!state.chatId) {
        if (m.text.startsWith('/start')) { state.chatId = chat; save(); await send(`✅ Поврзано. CHAT_ID=${chat}\nВнеси го во .env за заклучување.\n\n` + HELP, chat); }
        continue;
      }
      if (chat !== state.chatId) continue;   // ignore strangers
      handle(m.text.trim()).catch(e => send('⚠️ ' + esc(e.message)));
    }
    save();
  }
}

// ---------- 🛡 ЧУВАР (2026-12-24) ----------
// Every minute (was 5): open positions + stops (read-only key in .env) against 4 rules, guard.mjs. Private: only Telegram and
// state.json, never evlog / GitHub.
const GK = { key: process.env.BINANCE_KEY || '', secret: process.env.BINANCE_SECRET || '' };
const grdOn = () => !!(GRD && GK.key && GK.secret);
if (!state.guard) state.guard = { pos: {}, on: true };
let grdApi = null, grdOk = false, grdBusy = false, grdLast = null;
function grdSignals() {
  const cut = Date.now() - 24 * 3600e3, bd = state.board;
  const live = state.evLog.filter(x => x.t >= cut && ['CLEAN15', 'IGN', 'DMP'].includes(x.type) && !(x.type === 'CLEAN15' && weakC15(x))).map(x => ({ c: x.coin, side: x.side, t: x.t,
    name: `${x.type}${x.grade ? ' ' + x.grade : ''}${x.tf ? ' ' + x.tf : ''} ${hhmm(x.t)}`, id: `${x.type}:${x.tf || ''}:${x.t}` }));
  // a plan that is already over (SL / цел 1 / отиде без влез) is no signal
  const plan = (bd?.items || []).filter(x => !['SL', 'T1', 'MISS'].includes(bd.st?.[x.c])).map(x => ({ c: x.c, side: x.s, board: true, t: 0,
    name: `🪜 табла · зона ${fp(x.z[0])}–${fp(x.z[1])} · SL ${fp(x.sl)} · цел ${fp(x.t[0])}`, id: `board:${bd.week}:${x.s}` }));
  return plan.concat(live);
}
const posPl = (p, algo) => ({ open: true, side: p.side, e: p.entry, sl: GRD.riskOf(p, GRD.stopsFor(p, algo)).near, tp: GRD.tpsFor(p, algo), t: state.guard.pos[p.c + ':' + p.side]?.t0 });
const sideTxt = s => s === 'L' ? 'лонг' : 'шорт';
// 📐 SL / TP / size proposal: closed 15m bars + the board plan of the same side
let tickMap = null, tickAt = 0;
async function tickOf(c) {
  if (!tickMap || Date.now() - tickAt > 12 * 3600e3) {
    const x = await bget(`${FAPI}/exchangeInfo`, 15000);
    if (Array.isArray(x?.symbols)) { tickMap = {}; tickAt = Date.now(); for (const q of x.symbols) tickMap[q.symbol] = +(q.filters || []).find(f => f.filterType === 'PRICE_FILTER')?.tickSize || 0; }
  }
  return tickMap?.[c + 'USDT'] || 0;
}
const btcK = { at: 0, k: null };
async function kls(c, tf, n) { const k = await bget(`${FAPI}/klines?symbol=${encodeURIComponent(c + 'USDT')}&interval=${tf}&limit=${n}`); return Array.isArray(k) ? k.filter(b => +b[6] < Date.now()) : null; }
let frMap = {}, frAt = 0;
// entry = typed price or the entry of an open position; 0 = current price. open = this is an open position (no better limit, not tracked).
async function planGet(c, side, entry, mark, open = false, tf = '') {
  if (!PLN) return null;
  const sym = encodeURIComponent(c + 'USDT');
  if (Date.now() - frAt > 6 * 3600e3) { const f = await bget(`${FAPI}/fundingInfo`); if (Array.isArray(f)) { frMap = {}; frAt = Date.now(); for (const x of f) frMap[x.symbol] = +x.fundingIntervalHours || 8; } }
  if (Date.now() - btcK.at > 10 * 60e3) { const k = await kls('BTC', '1h', 152); if (k) { btcK.k = k; btcK.at = Date.now(); } }
  const [k15, k1h, k4h, k1d, oiR, pi, tick, k5, k30, scan] = await Promise.all([kls(c, '15m', 130), kls(c, '1h', 260), kls(c, '4h', 260), kls(c, '1d', 100),
    bget(`${FDATA}/openInterestHist?symbol=${sym}&period=15m&limit=30`), bget(`${FAPI}/premiumIndex?symbol=${sym}`), tickOf(c),
    tf === '5m' ? kls(c, '5m', 130) : null, open ? null : kls(c, '30m', 130), open ? null : scanGet(c)]);
  if (!k15?.length) return null;
  const bd = state.board, live = x => !['SL', 'T1', 'MISS'].includes(bd.st?.[c]), it = (bd?.items || []).find(x => x.c === c && live(x));
  const sig = grdSignals(), px = mark || +pi?.markPrice || +k15.at(-1)[4];
  const base = { '5m': k5, '15m': k15, '30m': k30, '1h': k1h?.slice(-130), '4h': k4h?.slice(-130) };
  const inp = (sd, e) => { const near = it && it.s === sd && (e || px) >= it.z[0] * 0.98 && (e || px) <= it.z[1] * 1.02;      // the board stop only fits an entry near the board zone
    return { side: sd, px, ask: e || 0, fixed: open, tf, kb: base[tf], c15: strongC15(c, sd), k15, k1h, k4h, k1d, btc1h: c === 'BTC' ? null : btcK.k, oi: Array.isArray(oiR) ? oiR.map(x => +x.sumOpenInterest) : null,
      fr: pi?.lastFundingRate != null ? +pi.lastFundingRate : null, frH: frMap[c + 'USDT'] || 8, opp: sig.some(z => z.c === c && z.side !== sd && (z.board || z.t >= Date.now() - 6 * 3600e3)), tick, R: GRD.oneR(state.risk), board: near ? it : null }; };
  const x = inp(side, entry), r = PLN.smartPlan(x);
  if (r) { r.scan = scan; r.tf = tf; r.d24 = PLN.day24 ? PLN.day24(k15) : 0; }
  if (r && !open && !entry && side === 'S' && PLN.TURN_ON) for (const t of tf ? [tf] : ['30m', '15m', '1h']) { r.turn = PLN.turnPlan({ kb: base[t], tf: t, px, tick, R: GRD.oneR(state.risk) }); if (r.turn) break; }
  if (r && !open && PLN.suggest) r.alt = PLN.suggest(r, x, inp(side === 'L' ? 'S' : 'L', 0));      // an older planner.mjs has no suggest
  if (r?.turn && r.alt) { r.alt.other = null; r.alt.otherWait = null; if (!r.alt.wait) r.alt = null; }                    // he asked for a short and there is one: no lecture about the long
  if (r && !open && grdOn() && grdOk && grdApi?.sizing) { const bin = await grdApi.sizing(c + 'USDT').catch(e => (log('sizing', e.message), null));
    if (bin) for (const p of [r.now, r.better, r.alt?.other?.p, r.turn]) if (p?.size) p.size.bin = bin; }
  if (r && !open && TRD?.sizeQty) { const f = TRD.filtersOf(await symOf(c)), R = GRD.oneR(state.risk);                    // the size on the card is the size that can really be entered
    if (f && R > 0) for (const p of [r.now, r.better, r.alt?.other?.p, r.turn]) if (p?.size) { const z = TRD.sizeQty(p.entry, Math.abs(p.entry - p.sl), R, f); if (z.up) { p.size.need = p.size.usdt; p.size.usdt = z.qty * p.entry; p.size.r = z.r; p.size.bad = z.bad; } } }
  return r && { px, ...r };
}
// ---------- 🔬 the scanner's ten checks inside /plan (2026-12-29). Until now /plan knew only that an opposite signal existed. ----------
// CLEAN15 8-29.12, 93 filled, 50/50 exits, after costs: with the flag 'мал flush' -0.39R (72), without it +0.49R (21). So only the second kind counts for a plan.
const weakC15 = x => (x.flags || []).some(f => /мал flush/i.test(f));
const strongC15 = (c, side) => state.evLog.some(x => x.type === 'CLEAN15' && x.coin === c && x.side === side && Date.now() - x.t < 45 * 60e3 && !weakC15(x));
let lastDiag = {}, lastDiagT = 0;
async function scanGet(c) {
  if (lastDiag[c] && Date.now() - lastDiagT < 16 * 60e3) return lastDiag[c];
  if (queueLen > 0 || !page || !pageOk) return null;                                    // a scan is running: the plan does not wait for it
  try { return await withTimeout(job(() => inPage(async c => { const r = await evalClean15Cached(c, true); if (!r) return null;
    const f = sd => ({ n: sd.gates.filter(g => g.ok).length, fails: sd.gates.filter(g => !g.ok).map(g => +g.id.slice(1)), flags: (sd.flags || []).map(x => String(x).slice(0, 60)), mode: sd.mode || '' }); return { L: f(r.L), S: f(r.S) }; }, c)), 15e3, 'scan'); }
  catch (e) { log('scanGet', e.message); return null; }
}
const scanLine = (s, side) => { const x = s?.[side]; if (!x) return ''; const o = s[side === 'L' ? 'S' : 'L'];
  return `\n🔬 Скенер 15m: ${sideTxt(side)} <b>${x.n}/10</b>` + (x.n === 10 ? weakC15(x) ? ' · ✅ CLEAN15, но слаб (мал flush)' : ` · ✅ <b>CLEAN15 ${esc(x.mode)}</b>` : ` · ✗ ${x.fails.map(i => GNAME[i - 1]).join(', ')}`) + (o && o.n >= 9 && o.n > x.n ? ` · ⚠ ${sideTxt(side === 'L' ? 'S' : 'L')} ${o.n}/10` : ''); };
// the timeframe of the entry: the user picks, the movement of the day is only a hint
const tfRow = (c, side, tf = '') => [Object.keys(PLN.TF || {}).map(t => ({ text: (t === tf ? '● ' : '') + t, callback_data: `pt:${side}_${t}_${c}` }))];
const tfLine = r => !PLN.tfHint ? '' : `\n⏱ ${r.tf ? `План на <b>${r.tf}</b>` : 'План на сите TF'} · за 24h се движел ${(r.d24 * 100).toFixed(0)}% → подобро ${PLN.tfHint(r.d24)}` + (r.tf === '5m' ? '\n⚠ 5m: на 100 коини −0.15 до −0.36R по трејд, скоро сè се провизии.' : r.tf === '15m' && r.d24 < 0.4 ? '\n⚠ На 200 коини 15m губеше најмногу, поради провизиите.' : '');
async function planSend(c, s, tf) {
  const r = await planGet(c, s, 0, 0, false, tf); if (!r) return send(`❌ ${esc(c)}USDT: нема податоци`);
  planTrack(c, s, r, '', tf); watchAdd(c, s, r); return planReply(c, s, r, 0);
}
function planReply(c, s, r, e) {
  const alt = r.alt?.other || null, show = alt ? alt.p : r.better && r.grade !== 'GO' ? r.better : r.now || r.turn, sd = alt ? alt.side : s;
  const msg = `<b>${esc(c)}</b> ${sideTxt(s)} · ${e ? 'влез ' + fp(e) + ' · сега ' + fp(r.px) : 'сега ' + fp(r.px)}${tfLine(r)}\n${planText(r, 0, s)}${scanLine(r.scan, s)}\n${binLinks(c, null, show ? { side: sd, e: show.entry, sl: show.sl, tp: [show.tp1, show.tp2] } : null)}${r.better && show === r.better ? '\n(📐 го црта подобриот влез)' : alt ? `\n(📐 го црта предлогот за ${sideTxt(alt.side)})` : ''}`;
  const kb = [...(tradeButtons(c, s, r) || []), ...(PLN.TF && !e ? tfRow(c, s, r.tf) : []), ...(IDE && !e ? ideaRow(c, s, r.tf) : [])]; return sendKb(msg, kb.length ? kb : null);
}
// every proposal is measured forward (/planstats). Private: state.json only.
if (!Array.isArray(state.plans)) state.plans = [];
function planTrack(c, side, r, tag = '', tf = '') {
  const now = Date.now(), add = (p, g0, mkt) => { const g = g0 === 'TURN' || !tf ? g0 : g0 + '·' + tf; if (!p || state.plans.some(t => t.c === c && t.side === side && t.g === g && now - t.t < 4 * 3600e3 && Math.abs(t.e / p.entry - 1) < 0.005)) return;
    state.plans.push({ c, side, t: now, e: p.entry, sl: p.sl, tp1: p.tp1, tp2: p.tp2, more: p.more || [], g, mkt, sum: r.sum }); };
  if (r.turn) add(r.turn, 'TURN', r.turn.entry <= r.px);
  if (tag) { const p = r.better || r.now; add(p, tag, p === r.now); state.plans = state.plans.slice(-400); return save(); }
  add(r.now, r.grade, Math.abs(r.now?.entry / r.px - 1) < 0.001); add(r.better, 'LIMIT', false);
  const o = r.alt?.other; if (o) { side = o.side; add(o.p, o.grade, !o.limit); }      // the other side counts in /planstats too
  state.plans = state.plans.slice(-400); save();
}
// ---------- 👁 ЧЕКАМ УСЛОВ (2026-12-27) ----------
// A 🔴 /plan names a 1h close to wait for. The bot waits, plans again at that close and writes only when there is an entry. Never an order by itself.
const WATCH_H = 48, WATCH_MAX = 20;
if (!Array.isArray(state.watch)) state.watch = [];
function watchAdd(c, side, r) {
  if (state.watchOff) return;
  const os = side === 'L' ? 'S' : 'L', now = Date.now(), a = r.alt; state.watch = state.watch.filter(w => w.c !== c);      // the newest plan of a coin replaces the older one
  for (const [w, sd] of [[a?.wait, side], [a?.otherWait, os]]) if (w) state.watch.push({ c, side: sd, trig: w.trig, zone: w.zone, t: now, chk: 0 });
  state.watch = state.watch.slice(-WATCH_MAX); save();
}
const watchUse = r => !!(r && ((r.better && !r.better.size?.bad) || ((r.grade === 'GO' || r.grade === 'OK') && !r.now?.size?.bad)));
const watchHead = w => `👁 <b>${esc(w.c)} ${sideTxt(w.side).toUpperCase()}</b>: 1h затвори ${w.side === 'L' ? 'над' : 'под'} ${code(w.trig)}`;
async function watchCycle(now = Date.now()) {
  state.watch = state.watch.filter(w => now - w.t < WATCH_H * 3600e3);
  if (!state.chatId || inQuiet(now) || now < state.muteUntil) return;                    // silent: nothing is used up, the newest close is read afterwards
  const hr = Math.floor(now / 3600e3) * 3600e3; if (now - hr < 15e3) return;
  for (const w of [...state.watch]) {
    if (w.chk >= hr || w.t >= hr || !state.watch.includes(w)) continue;                   // every 1h close once, only closes after the plan
    if (trdActive().some(t => t.c === w.c) || (grdLast && now - grdLast.t < 5 * 60e3 && grdLast.positions.some(p => p.c === w.c))) { state.watch = state.watch.filter(z => z.c !== w.c); continue; }
    const b = (await kls(w.c, '1h', 3))?.at(-1); if (!b || +b[6] < hr - 1) continue;        // no answer or not the last hour yet: again in a minute
    const d = w.side === 'L' ? 1 : -1; if ((+b[4] - w.trig) * d <= 0) { w.chk = hr; continue; }
    const r = await planGet(w.c, w.side, 0); if (!r || !state.watch.includes(w)) continue; w.chk = hr;
    if (!watchUse(r)) { if (!w.told) { w.told = 1; const mi = r.ctx.filter(c => c.v < 0).map(c => c.t);
      await send(`${watchHead(w)}, ама <b>нема добар влез</b>${r.now && r.now.r1 < PLN.MIN_R1 ? ` (до ѕидот има само ${r.now.r1.toFixed(1)}R)` : mi.length ? ` (${esc(mi.join(' · '))})` : ''}.\n<b>Ne vleguvaj.</b> Проверувам и понатаму, ќе јавам само ако се појави влез.`); } continue; }
    state.watch = state.watch.filter(z => z.c !== w.c); planTrack(w.c, w.side, r, 'BREAK');
    const p = r.better || r.now, kb = tradeButtons(w.c, w.side, r);
    await sendKb(`${watchHead(w)} ✔\nСега ${fp(r.px)}\n\n${planText(r, 0, w.side)}\n\n⚠ Исполнет услов не е доказ за добивка, само влез со јасен SL.${kb ? ' Копчето важи 30 мин.' : ''}\n${binLinks(w.c, null, { side: w.side, e: p.entry, sl: p.sl, tp: [p.tp1, p.tp2] })}`, kb);
  }
  save();
}
async function watchLoop() { for (;;) { await sleep(60e3); if (!PLN || !GRD) continue; try { await watchCycle(); } catch (e) { log('watch', e.message); } } }
const watchText = () => state.watchOff ? '👁 Чекање на услови: OFF. Вклучи: /watch on' : '👁 <b>ЧЕКАМ УСЛОВ</b> (1h свеќа)\n' + (state.watch.map(w => `• <b>${esc(w.c)}</b> ${sideTxt(w.side)} ${w.side === 'L' ? 'над' : 'под'} ${code(w.trig)} · уште ${Math.max(1, Math.round((w.t + WATCH_H * 3600e3 - Date.now()) / 3600e3))} ч`).join('\n') || 'Празно. Кога /plan ќе каже ⏳, сам го додавам тука.');
const watchKb = () => state.watch.length && !state.watchOff ? state.watch.map(w => [{ text: `✖ ${w.c} ${sideTxt(w.side)}`, callback_data: `wx:${w.c}_${w.side}` }]) : null;
async function planLoop() {
  for (;;) { await sleep(20 * 60e3);
    if (!PLN) continue;
    for (const t of state.plans.filter(t => !t.res || (t.more && !t.resL))) { const k = await bget(`${FAPI}/klines?symbol=${encodeURIComponent(t.c + 'USDT')}&interval=15m&startTime=${Math.ceil(t.t / BAR) * BAR}&limit=400`);
      if (Array.isArray(k)) { const cl = k.filter(b => +b[6] < Date.now()), z = !t.res && PLN.resolve(t, cl, Date.now()), y = t.more && !t.resL && PLN.resolveLadder(t, cl, Date.now()); if (z) t.res = z; if (y) t.resL = y; } await sleep(300); }
    save(); }
}
function planStatsText() {
  if (!PLN) return 'Планерот е исклучен (фали planner.mjs).';
  const s = PLN.stats(state.plans), nm = { GO: '🟢 добар', OK: '🟡 може', WAIT: '🔴 чекај', LIMIT: '🎯 подобар влез', BREAK: '👁 по исполнет услов', TURN: '🔻 проба шорт' }, rw = r => `${r.n} · добивка ${(r.win / r.n * 100).toFixed(0)}% · просек ${r.avg >= 0 ? '+' : ''}${r.avg.toFixed(2)}R`;
  if (!s.all) return `📊 Уште нема завршени планови. Отворени ${s.open} · неисполнети ${s.nofill}`;
  const ld = PLN.ladderStats(state.plans), sg = v => (v >= 0 ? '+' : '') + v.toFixed(2) + 'R';
  return `📊 <b>ПЛАНОВИ</b> · сите: ${rw(s.all)}\n` + ['GO', 'OK', 'WAIT', 'LIMIT', 'BREAK', 'TURN'].flatMap(k => Object.keys(s.by).filter(z => z.split('·')[0] === k).sort()).map(k => `${nm[k.split('·')[0]]}${k.includes('·') ? ' ' + k.split('·')[1] : ''}: ${rw(s.by[k])}`).join('\n') + `${ld ? `\n🪜 исти ${ld.n} планови: скалила ${sg(ld.lad)} · 50/50 ${sg(ld.two)} (просек)` : ''}\nотворени ${s.open} · неисполнети ${s.nofill}${s.all.n < 30 ? '\n⚠ Под 30 планови бројките уште не значат ништо.' : ''}\nБез провизии и funding.`;
}
const code = v => `<code>${v}</code>`;
// the same size in the words of the Binance order form: % of its slider and the margin (= Cost)
const binSize = z => { if (!z.bin) return ''; const f = z.usdt / (z.bin.av * z.bin.lev) * 100;
  return f > 100 ? `\n     ⚠ на ${z.bin.lev}x нема доволно слободни USDT` : `\n     Binance: ${f < 1 ? 'под 1%' : '~' + f.toFixed(0) + '%'} од лизгачот на ${z.bin.lev}x · Cost ${usd(z.usdt / z.bin.lev)}`; };
const planLines = p => `SL ${code(p.sl)} (${p.pct.toFixed(1)}%, ${esc(p.src)})\nTP1 ${code(p.tp1)} · 50% · ${p.r1.toFixed(1)}R${p.wall1 ? ' · пред ' + esc(p.wall1) : ''}${p.tp2 ? `\nTP2 ${code(p.tp2)} · остаток · ${p.r2.toFixed(1)}R${p.wall2 ? ' · пред ' + esc(p.wall2) : ''}` : ''}` +
  (p.size?.bad ? `\n📏 ⚠ <b>Не се влегува:</b> за 1R треба ${p.size.need.toFixed(1)} USDT, а минимумот на Binance е ${p.size.usdt.toFixed(1)} (${p.size.r.toFixed(1)}R). SL е предалеку за оваа сметка.` :
    p.size?.r ? `\n📏 <b>Size ${p.size.usdt.toFixed(1)} USDT</b> = ${p.size.r.toFixed(1)}R (${usd(p.size.r * GRD.oneR(state.risk))}), минимумот на Binance${binSize(p.size)}` :
    p.size ? `\n📏 <b>Size ${p.size.usdt.toFixed(p.size.usdt < 20 ? 1 : 0)} USDT</b> = 1R (${usd(GRD.oneR(state.risk))})${binSize(p.size)}` : '\n📏 За големина: /risk 59 2');
const waitLine = (w, sd) => `⏳ <b>${sideTxt(sd).toUpperCase()} дури ако 1h свеќа затвори ${sd === 'L' ? 'над' : 'под'} ${code(w.trig)}</b> (${esc(w.zone)})\nТогаш: влез ~${w.entry} · SL ${w.sl} · TP1 ${w.tp1} (${w.r1.toFixed(1)}R)${w.tp2 ? ` · TP2 ${w.tp2} (${w.r2.toFixed(1)}R)` : ''}`;
function altText(a, side) {                    // 🔴 plan: what to do instead
  const os = side === 'L' ? 'S' : 'L', o = a.other, out = [];
  if (o) out.push(`🔄 <b>${sideTxt(o.side).toUpperCase()} ${o.limit ? `на LIMIT ${code(o.p.entry)}</b> (${esc(o.p.zone)})` : `сега, околу ${code(o.p.entry)}</b> ${o.grade === 'GO' ? '🟢' : '🟡'}`}\n${planLines(o.p)}`);
  if (a.wait) out.push(waitLine(a.wait, side)); if (a.otherWait) out.push(waitLine(a.otherWait, os));
  if (a.far) out.push(`🚫 <b>${sideTxt(side).toUpperCase()} нема.</b> Првото силно ниво за пробив е ${fp(a.far.trig)}, ${(a.far.away * 100).toFixed(0)}% ${side === 'L' ? 'над' : 'под'} цената. Предалеку е${a.far.tf ? ` за план на ${a.far.tf}` : ''}, не го чекам.`);
  return '💡 <b>ШТО ДА ПРАВИШ</b>\n' + (out.length ? out.join('\n\n') + (a.wait || a.otherWait ? (state.watchOff ? '\n(⏳ не е нарачка: кога ќе се исполни условот, побарај нов /plan)' : `\n👁 <b>Ова го чекам јас</b> ${WATCH_H} часа и ќе ти јавам. Листа: /watch`) : '') : 'Прескокни го засега: ни лонг ни шорт немаат добар влез.');
}
function planText(r, have = 0, side = 'L', own = null) {   // have = the size already open, USDT · own = riskOf() of that position
  if (!r) return '📐 Нема податоци за план.';
  const n = r.now, open = have > 0;
  const head = { GO: '🟢 <b>ДОБАР ПЛАН</b>', OK: '🟡 <b>МОЖЕ</b>, но не е силен', WAIT: '🔴 <b>НЕ СЕГА</b>', NO: '🔴 <b>НЕМА ЈАСЕН СТОП</b>' }[r.grade];
  let t = open ? '' : head + (r.grade === 'WAIT' ? (n.r1 < PLN.MIN_R1 ? `: до првиот ѕид има само ${n.r1.toFixed(1)}R` : ': контекстот е против') : '') + '\n';
  if (!open && r.turn && (r.grade === 'WAIT' || !n)) t = r.grade === 'NO' ? '🔴 <b>Обичен шорт нема</b>: нема јасен SL.' : t.trimEnd();                                    // the trial below is the answer, not a second set of numbers
  else if (n) { t += (open ? '📐 ' : '') + planLines(n);
    // his own stop decides, not the planned one: CLO 26.12 had its stop past the entry and was still told to close 83%
    const R = GRD.oneR(state.risk), mine = open && own && own.covered >= 0.98 ? own : null;
    if (mine && mine.loss <= 0) t += `\n✅ Твојот SL ${fp(mine.near)} е ${side === 'L' ? 'над' : 'под'} влезот, позицијата не носи ризик. SL погоре е само за споредба, не го враќај таму.`;
    else if (mine && R) t += mine.loss > R * GRD.LIMIT_R ? `\n⚠ Со твојот SL ${fp(mine.near)} ризикот е ${(mine.loss / R).toFixed(1)}R. Затвори ~${((1 - R / mine.loss) * 100).toFixed(0)}% за да биде 1R.` : `\n✅ Со твојот SL ${fp(mine.near)} ризикот е ${(mine.loss / R).toFixed(1)}R.`;
    else if (open && n.size && have > n.size.usdt * GRD.LIMIT_R) t += `\n⚠ Имаш ${have.toFixed(0)} USDT = ${(have / n.size.usdt).toFixed(1)}R. Затвори ~${((1 - n.size.usdt / have) * 100).toFixed(0)}%, па стави SL.`;
    if (open && n.r1 < 1) t += `\n⚠ До првиот ѕид има само ${n.r1.toFixed(1)}R.`; }
  else if (open) { const R = GRD.oneR(state.risk), mine = own && own.covered >= 0.98 ? own : null;                    // this line was empty on 28.12 (BANK)
    t += `📐 <b>Нема јасен SL.</b> На разумно растојание нема силна зона, па не предлагам SL ни TP.` + (mine ? mine.loss > 0 ? `\nТвојот SL ${fp(mine.near)} → губиш ${usd(mine.loss)}${R ? ` (${(mine.loss / R).toFixed(1)}R)` : ''}.` : `\n✅ Твојот SL ${fp(mine.near)} не носи загуба.` : '\nБез јасен SL е поумно да излезеш, или стави свој и мала позиција.'); }
  if (r.better) t += `\n\n🎯 <b>Подобар влез: LIMIT ${code(r.better.entry)}</b> (${esc(r.better.zone)})\n` + planLines(r.better);
  if (r.turn) t += `\n\n🔻 <b>ПРОБА: ШОРТ по скршена пумпа</b> (${r.turn.tf}, +${(r.turn.leg * 100).toFixed(0)}% па назад)\n${r.turn.entry > r.px ? `LIMIT ${code(r.turn.entry)}, на враќање нагоре` : `Влез сега ${code(r.turn.entry)}`}\n${planLines(r.turn)}\n⚠ Против трендот. На 10 големи коини беше добитно, на мали не е проверено.`;
  if (r.alt) t += '\n\n' + altText(r.alt, side);
  const pl = r.ctx.filter(c => c.v > 0).map(c => c.t), mi = r.ctx.filter(c => c.v < 0).map(c => c.t);
  if (pl.length) t += `\n\n✔ ${esc(pl.join(' · '))}`; if (mi.length) t += `${pl.length ? '\n' : '\n\n'}✗ ${esc(mi.join(' · '))}`;
  return t;
}
function grdText(a) {
  const { p, r } = a, h = `<b>${esc(p.c)}</b> ${sideTxt(p.side)} · влез ${fp(p.entry)} · сега ${fp(p.mark)} · PnL ${usd(p.pnl)}`;
  if (a.kind === 'PLAN') return `🆕 НОВА ПОЗИЦИЈА\n${h}\n${planText(a.plan, p.qty * p.entry, p.side, r)}`;
  if (a.kind === 'NOSL') return `🛡 ${r.covered > 0 ? `СТОП САМО НА ${(r.covered * 100).toFixed(0)}% ОД ПОЗИЦИЈАТА` : 'НЕМА СТОП'}\n${h}\n➡ Постави стоп за целата позиција.${a.plan ? '\n' + planText(a.plan, p.qty * p.entry, p.side, r) : ''}`;
  if (a.kind === 'RISK') {
    const keep = GRD.LIMIT_R / a.lossR;
    return `🛡 РИЗИК ${a.lossR.toFixed(1)}R (лимит ${GRD.LIMIT_R}R)\n${h}\nНа стопот губиш ${usd(a.r.loss)}, а 1R = ${usd(a.R)}\n➡ Намали ја позицијата на ~${(p.qty * p.mark / a.lossR).toFixed(1)} USDT (1R). Стопот не го оддалечувај.`;
  }
  if (a.kind === 'OPP') return `🛡 СПРОТИВЕН СИГНАЛ (${sideTxt(p.side === 'L' ? 'S' : 'L')})\n${h}\n${a.opp.slice(-4).map(s => '• ' + esc(s.name)).join('\n')}\n➡ Денес одлучи: затвори, преполови или запиши зошто остануваш.`;
  return `🛡 +${a.gainR.toFixed(1)}R БЕЗ ЗЕМЕН ПРОФИТ\n${h}\n➡ Земи дел (пр. 50%), а стопот за остатокот на влез.`;
}
// 🛡 one tap = a stop for the whole position, at the proposed price. Only when it has none, and not for the bot's own trades.
function slButton(p, r, plan) {
  if (!trdOn() || !TK.live || !TRD.putStop || r.covered > 0.02 || r.trail || !(plan?.now?.sl > 0) || trdActive().some(t => t.c === p.c && !t.man)) return null;
  const d = p.side === 'L' ? 1 : -1, sl = plan.now.sl; if ((p.mark - sl) * d <= p.mark * 0.001) return null;
  const n = TRD.nonce(), loss = p.qty * (p.entry - sl) * d, R = GRD.oneR(state.risk); state.tickets[n] = { t: Date.now(), k: 'sl', c: p.c, side: p.side, sl, ttl: 4 * 3600e3 };
  if (R && TRD.cutTo && loss > R * GRD.LIMIT_R) return { rows: [[{ text: `✂️ Намали на 1R + SL ${sl} · ${p.c}`, callback_data: 'sc:' + n }], [{ text: `Само SL (ризик ${(loss / R).toFixed(1)}R)`, callback_data: 'sl:' + n }]],
    txt: `👇 ✂️ става SL ${sl} и затвора ~${(p.qty * p.entry * (1 - R / loss)).toFixed(0)} USDT на пазар, па на стопот губиш ~${usd(-R)} наместо ${usd(-loss)}` };
  return { rows: [[{ text: `✅ Стави SL ${sl} · ${p.c}`, callback_data: 'sl:' + n }]], txt: `👇 Копчето става SL ${sl} на целата позиција: ${loss > 0 ? `најмногу ~${usd(-loss)}${R ? ` (${(loss / R).toFixed(1)}R)` : ''}` : 'заклучува добивка'}` };
}
// ✂️ for a position that has a stop, but is too big for it
// a cut is not a taken profit: the +1.5R rule counts from the new size
const cutPeak = (c, side, z) => { const m = state.guard.pos?.[c + ':' + side]; if (m && z.left > 0) m.peak = z.left; };
const stopEff = (p, r) => p.entry - (p.side === 'L' ? 1 : -1) * r.loss / p.qty;      // one price that stands for all his stops
function cutButton(p, r) {
  const R = GRD.oneR(state.risk); if (!trdOn() || !TK.live || !TRD.cutTo || !(R > 0) || r.covered < 0.98 || !(r.loss > R * GRD.LIMIT_R)) return null;
  const n = TRD.nonce(); state.tickets[n] = { t: Date.now(), k: 'cut', ttl: 4 * 3600e3, c: p.c, side: p.side, sl: stopEff(p, r) };
  return { rows: [[{ text: `✂️ Намали на 1R: затвори ~${(p.qty * p.entry * (1 - R / r.loss)).toFixed(0)} USDT · ${p.c}`, callback_data: 'cut:' + n }]], txt: '' };
}
// 🛡 AUTO (2026-12-27): a new position of his own without any SL / TP gets both, seen twice so his own orders come first. Off until he switches it on.
// state.protect: true = SL + TP (27.12) · 'full' = also cut to 1R and the stop to the entry at +1.5R (28.12). 'full' closes at the market in his name, so an older ON never becomes it by itself.
const fullOn = () => protOn() && state.protect === 'full' && !!TRD.beStop;
const protOn = () => (state.protect === true || state.protect === 'full') && trdOn() && TK.live && !!TRD.adoptTrade;
async function autoFull(al) {
  if (!fullOn() || tapBusy) return al; const R = GRD.oneR(state.risk), out = []; if (!(R > 0)) return al;
  for (const a of al) { const { p, r } = a, m = state.guard.pos[a.key], own = trdActive().find(t => t.c === p.c);
    // only positions opened after he switched it on, with a stop on all of it; never a trade he confirmed in the bot
    if (!['RISK', 'PROFIT'].includes(a.kind) || !m?.fresh || m.t0 < (state.protAt || 0) || r.covered < 0.98 || (own && !own.man) || (a.kind === 'PROFIT' && own)) { out.push(a); continue; }
    const id = a.kind === 'RISK' ? (m.cutId ||= TRD.nonce()) : (m.beId ||= TRD.nonce()), nk = a.kind === 'RISK' ? 'cutN' : 'beN'; if ((m[nk] || 0) >= 3) { out.push(a); continue; }
    if (a.kind === 'RISK' && !own && (m.overN = (m.overN || 0) + 1) < 2) continue;      // seen twice: he may be moving his stop right now
    const f = TRD.filtersOf(await symOf(p.c)); if (!f) { m[nk] = (m[nk] || 0) + 1; continue; }
    tapBusy = true; save();                                                    // the id is on disk before anything is sent: a retry never sends twice
    try {
      if (a.kind === 'RISK') { const z = await TRD.cutTo(tapi(), { id, c: p.c, side: p.side, sl: stopEff(p, r), R, step: f.step, minQty: f.minQty });
        if (z.err) { m.cutN = z.done ? 3 : (m.cutN || 0) + 1; delete m.cutId; } else { delete m.cutId; m.cutN = 0; cutPeak(p.c, p.side, z);
          await send(`✂️ <b>${esc(p.c)}</b>: позицијата беше ${a.lossR.toFixed(1)}R. <b>Сам затворив ${z.closed}, остануваат ${z.left}</b> (~${z.r.toFixed(1)}R).${own ? ' TP ги усогласувам.' : ' Твојот SL е ист.'}`); } }
      else { const gid = TRD.guardStopId(id); if (!(state.gsl ||= []).some(g => g.id === gid)) state.gsl.push({ c: p.c, side: p.side, id: gid }); save();
        const z = await TRD.beStop(tapi(), { id, c: p.c, side: p.side, step: f.step, tick: f.tick });
        if (z.err) { m.beN = (m.beN || 0) + 1; delete m.beId; state.gsl = state.gsl.filter(g => g.id !== gid); } else { GRD.mark(state.guard, a); await send(`🔒 <b>${esc(p.c)}</b>: +${a.gainR.toFixed(1)}R. Ставив SL и на влезот (${z.be}). Твоите SL и TP не ги менувам.`); } }
    } catch (e) { log('auto', p.c, e.message); m[nk] = (m[nk] || 0) + 1; if (m[nk] === 3) await send(`🚨 <b>${esc(p.c)}</b>: не знам дали ${a.kind === 'RISK' ? 'е намалена' : 'SL е на влезот'} (${esc(e.message)}). <b>Провери на Binance.</b>`); }
    finally { tapBusy = false; save(); }
  }
  return out;
}
// 🛑 after −3R today every new position opened by hand gets one plain sentence. Said also in quiet hours: he has just opened it.
async function dayStop(snap) {
  if (!trdOn() || !TRD.dayPnl || !state.chatId) return; const R = GRD.oneR(state.risk); if (!(R > 0)) return;
  for (const p of snap.positions) { const m = state.guard.pos[p.c + ':' + p.side]; if (!m?.fresh || m.sent.DAY || Date.now() - m.t0 > 30 * 60e3) continue;
    let day; try { day = await TRD.dayPnl(tapi(), skDayStart()); } catch (e) { log('day', e.message); return; }
    m.sent.DAY = Date.now(); if (day <= -TRD.DAY_LOSS_R * R) await send(`🛑 <b>СТОП ЗА ДЕНЕС</b>\nДенес си на ${usd(day)} (${(day / R).toFixed(1)}R), а лимитот е −${TRD.DAY_LOSS_R}R.\nОтвори <b>${esc(p.c)}</b> ${sideTxt(p.side)} за ${(p.qty * p.entry).toFixed(0)} USDT. Затвори ја и продолжи утре.`); }
}
// 📏 his own stop inside the normal 15m noise (2026-12-28). From a random entry on 10 large coins, 98,000 moments, 2025-26: a stop at 1.5 x ATR(15m) is
// touched within 4h in 54% of the cases, at 2.5 x in 33%. A wider stop does not earn more by itself, so it always comes with the smaller size.
const TIGHT = 1.5, ROOM = 2.5;
async function tightStop(snap) {
  if (!state.chatId || !PLN) return; const R = GRD.oneR(state.risk);
  for (const p of snap.positions) { const m = state.guard.pos[p.c + ':' + p.side]; if (!m?.fresh || m.sent.TIGHT || Date.now() - m.t0 > 30 * 60e3) continue;
    const close = p.side === 'L' ? 'SELL' : 'BUY', d = p.side === 'L' ? 1 : -1, r = GRD.riskOf(p, GRD.stopsFor(p, snap.algo)); if (r.covered < 0.98 || !(r.loss > 0)) continue;
    if (snap.algo.some(o => o.symbol === p.sym && o.side === close && /^(as|gd)[0-9a-f]/.test(o.clientAlgoId || ''))) continue;                 // a stop of the bot: from the plan
    const k = await kls(p.c, '15m', 20); if (!k || k.length < 15) continue; const a = PLN.atr(k); if (!(a > 0)) continue;
    m.sent.TIGHT = Date.now(); if ((p.mark - r.near) * d >= TIGHT * a) continue;
    const x = ROOM * a / p.entry, size = R > 0 ? R / x : 0, pc = v => (v * 100).toFixed(1) + '%';
    await send(`📏 <b>${esc(p.c)}: SL е преблиску</b>\nSL ${fp(r.near)} е на ${pc(Math.abs(p.mark - r.near) / p.mark)} од цената, а една 15m свеќа овде во просек се движи ${pc(a / p.entry)}. Лесно ќе те исфрли и ако си во право.\n` +
      `За овој коин треба барем ~${pc(x)}: SL околу ${code(fp(p.entry - d * ROOM * a))}${size >= 5 ? ` и <b>Size најмногу ~${size.toFixed(0)} USDT</b> (1R)` : ''}.\n` + (size > 0 && size < 5 ? 'За 1R тоа е под минимумот на Binance, па коинот е премногу разигран за оваа сметка.' : p.qty * p.entry > size * GRD.LIMIT_R && size ? fullOn() && m.t0 >= (state.protAt || 0) ? 'Само оддалечи го SL на Binance, а јас ќе ја намалам позицијата на 1R.' : '⚠ Прво намали ја позицијата, па дури потоа оддалечи го SL.' : 'Големината е во ред, смееш да го оддалечиш SL.')); }
}
// No zone for a stop is no reason for no stop: MAGMA 29.12, a short of $239 on a $52 account, at a new high, so 'no clear stop' - the bot placed nothing, cut nothing, and it
// went to -$40. Then the stop comes from the movement alone: 2.5 x ATR(15m), 2% to 12% from the entry, and never on the wrong side of the price.
async function noiseSl(p) {
  const k = await kls(p.c, '15m', 20), a = k?.length >= 15 ? PLN.atr(k) : 0, d = p.side === 'L' ? 1 : -1, x = a > 0 ? Math.min(0.12, Math.max(0.02, ROOM * a / p.entry)) : 0.08;      // no data at all: 8%
  let sl = p.entry * (1 - d * x); if ((p.mark - sl) * d < p.mark * Math.max(0.01, x / 3)) sl = p.mark * (1 - d * Math.max(0.01, x / 2)); return sl > 0 ? { entry: p.entry, sl, tp1: 0, tp2: 0, more: [] } : null;
}
// a position the bot leads lost its stop (deleted by hand): it is put back at the last level
async function reStop(p, m) {
  const t = trdActive().find(t => t.c === p.c && t.side === p.side && t.man && t.full && t.st === 'OPEN'); if (!t || m.bare < 3 || (m.reN || 0) >= 3 || tapBusy) return;
  const id = (m.reId ||= TRD.nonce()), sl = t.cur || t.sl, gid = TRD.guardStopId(id); if (!(state.gsl ||= []).some(g => g.id === gid)) state.gsl.push({ c: p.c, side: p.side, id: gid }); save();
  try { const z = await TRD.putStop(tapi(), { id, c: p.c, side: p.side, sl }); m.reN = (m.reN || 0) + 1; delete m.reId; if (z.err) state.gsl = state.gsl.filter(g => g.id !== gid); save();
    await send(z.err ? `🚨 <b>${esc(p.c)}</b> нема SL, и не можам да го вратам (${esc(z.err)}). <b>Стави го рачно или затвори.</b>` : `🛡 <b>${esc(p.c)}</b> остана без SL. <b>Го вратив на ${fp(sl)}.</b> Ако сакаш без него, исклучи го автото во /trade.`); }
  catch (e) { log('restop', p.c, e.message); }
}
async function protect(snap, al) {
  if (!protOn()) return al; const mute = new Set();
  for (const p of snap.positions) {
    const key = p.c + ':' + p.side, m = state.guard.pos[key], close = p.side === 'L' ? 'SELL' : 'BUY', full = fullOn() && !!m?.fresh && m.t0 >= (state.protAt || 0);
    if (full) await reStop(p, m);
    if (trdActive().some(t => t.c === p.c && t.st === 'ADOPT' && Date.now() - t.t < 90e3)) { mute.add(key); continue; }      // being placed right now
    if (!m?.fresh || (!full && (m.sent.PLAN || m.prot >= 3 || Date.now() - m.t0 > 30 * 60e3)) || m.prot >= 9 || trdActive().some(t => t.c === p.c) || snap.algo.some(o => o.symbol === p.sym && o.side === close)) continue;
    mute.add(key); if (m.bare < 2) continue;
    let plan = await planGet(p.c, p.side, p.entry, p.mark, true).catch(() => null), noise = false; const R = GRD.oneR(state.risk), f = TRD.filtersOf(await symOf(p.c));
    if (!plan?.now && full && (plan || (m.prot || 0) >= 1)) { const n = await noiseSl(p).catch(() => null); if (n) { plan = { now: n }; noise = true; } }
    const t = plan?.now && R > 0 ? TRD.adoptTrade({ c: p.c, side: p.side, plan: { ...plan.now, entry: p.entry }, f, R, now: Date.now(), from: m.t0 - 60e3, full }) : null; if (t && noise) t.noise = true;
    if (!t) { m.prot = (m.prot || 0) + 1; if (m.prot >= 3) mute.delete(key); continue; }                    // no clear stop: the normal alert after three tries
    m.sent.PLAN = Date.now(); t.riskSaid = t.full ? 0 : p.qty * Math.abs(p.entry - t.sl) / R; state.trades.push(t); save();      // saved before anything is sent; tradeLoop does the rest
  }
  // what the message of the bot already said (the risk), or already does (the targets), is not said twice
  return al.filter(a => { if (mute.has(a.key) && (a.kind === 'PLAN' || a.kind === 'NOSL')) return false;
    const t = trdActive().find(t => t.man && t.c === a.p.c); if (t && ((a.kind === 'RISK' && a.lossR < (t.riskSaid || 0) + 0.5) || (a.kind === 'PROFIT' && !t.noTp && !t.tpErr))) { GRD.mark(state.guard, a); return false; }
    return true; });
}
async function protHello(t) {
  const d = t.side === 'L' ? 1 : -1, risk = (t.avg - t.sl) * d, loss = t.fill * risk, u = t.fill * t.avg, rr = v => ((v - t.avg) * d / risk).toFixed(1) + 'R', over = loss > t.R * GRD.LIMIT_R; let kb = null, cut = '';
  if (over && t.full) cut = `\n\n✂️ Ризикот е ${(loss / t.R).toFixed(1)}R. <b>Веднаш ја намалувам на 1R.</b>`;
  else if (over) { const keep = t.R / risk, n = TRD.nonce(); state.tickets[n] = { t: Date.now(), k: 'cut', ttl: 30 * 60e3, c: t.c, side: t.side, tid: t.id }; save();
    cut = `\n\n⚠ Имаш ${u.toFixed(0)} USDT, а за 1R (${usd(t.R)}) се ${(keep * t.avg).toFixed(0)} USDT.`; kb = [[{ text: `✂️ Намали на 1R: затвори ~${(u - keep * t.avg).toFixed(0)} USDT`, callback_data: 'cut:' + n }]]; }
  const tp = t.noTp ? 'TP не ставам, веќе имаш своја нарачка за затворање.' : `TP1 ${code(t.tp1)} · ${t.q2 ? '50%' : 'сѐ'} · ${rr(t.tp1)}${t.q2 ? `\nTP2 ${code(t.tp2)} · ${t.lad ? '25%' : 'остаток'} · ${rr(t.tp2)}\nПо TP1 стопот оди на влез${t.lad ? ', па се качува по скалила 🪜' : ''}.` : ''}`;
  return sendKb(`🛡 <b>${esc(t.c)}</b> ${sideTxt(t.side)} · влез ${fp(t.avg)} · ${u.toFixed(0)} USDT\n<b>Ставив SL${t.noTp || t.tpErr ? '' : ' и TP'}:</b>${t.noise ? ' (нема јасна зона, па според движењето)' : ''}\nSL ${code(t.sl)} → најмногу ~${usd(-loss)} (${(loss / t.R).toFixed(1)}R)\n${tp}${cut}\n\nАко сакаш друг SL или TP, смени ги на Binance.\n${binLinks(t.c, null, { open: true, side: t.side, e: t.avg, sl: t.sl, tp: [t.tp1, t.tp2], t: t.t })}`, kb);
}
async function guardCycle() {
  if (!grdOn() || grdBusy) return; grdBusy = true;
  try {
    grdApi ||= GRD.client(GK.key, GK.secret);
    if (!grdOk) { const why = await grdApi.refuse(); if (why) throw new Error(why); grdOk = true; }
    const snap = await grdApi.snapshot(); grdLast = { t: Date.now(), ...snap };
    if (state.gsl?.length && trdOn() && TK.live) { const keep = [];                 // 🛡 stops placed by the button: removed after 3 reads without the position
      for (const g of state.gsl) { g.miss = snap.positions.some(p => p.c === g.c && p.side === g.side) ? 0 : (g.miss || 0) + 1; const there = snap.algo.some(o => o.clientAlgoId === g.id);
        if (g.miss < 3) { keep.push(g); continue; }
        if (there) { try { await TRD.dropGuardStop(tapi(), g.id); } catch (e) { log('gsl', e.message); } keep.push(g); } }     // kept until it is really not in the list
      state.gsl = keep; }
    if (state.guard.err) { const was = state.guard.errSent, min = Math.max(1, Math.round((Date.now() - (state.guard.errAt || Date.now())) / 60e3)); state.guard.err = ''; state.guard.errAt = 0; state.guard.errSent = false;
      if (was && state.chatId && !inQuiet()) await send(`🛡 Чуварот пак работи. Немаше врска ~${min} мин.`); }
    let al = GRD.evaluate({ ...snap, signals: grdSignals(), R: GRD.oneR(state.risk), mem: state.guard });
    await dayStop(snap); await tightStop(snap).catch(e => log('tight', e.message)); al = await protect(snap, await autoFull(al));
    for (const a of al) if (a.kind === 'PLAN' && state.trades.some(t => t.c === a.p.c && t.st !== 'DONE')) { GRD.mark(state.guard, a); a.skip = true; }   // our own confirmed order already has its plan
    al = al.filter(a => !a.skip);
    if (al.length && state.chatId && state.guard.on !== false && !inQuiet() && Date.now() >= state.muteUntil) {
      for (const a of al) if (a.kind === 'PLAN' || (a.kind === 'NOSL' && !al.some(z => z.kind === 'PLAN' && z.key === a.key))) a.plan = await planGet(a.p.c, a.p.side, a.p.entry, a.p.mark, true).catch(() => null);
      for (const a of al) GRD.mark(state.guard, a);
      const kb = []; for (const a of al) if (a.kind === 'NOSL' || a.kind === 'PLAN' || a.kind === 'RISK') { const b = a.kind === 'RISK' ? cutButton(a.p, a.r) : slButton(a.p, a.r, a.plan); if (b) { a.btn = b.txt; kb.push(...b.rows); } }
      const txt = (al.map(a => grdText(a) + (a.btn ? '\n' + a.btn : '') + '\n' + binLinks(a.p.c, null, a.plan?.now ? { side: a.p.side, e: a.p.entry, sl: a.plan.now.sl, tp: [a.plan.now.tp1, a.plan.now.tp2] } : posPl(a.p, snap.algo))).join('\n\n'));
      if (kb.length && txt.length < 3900) await sendKb(txt, kb); else { await send(txt); if (kb.length) await sendKb('🛡 Копчиња:', kb); }
    }
  } catch (e) {
    state.guard.err = e.message; state.guard.errAt ||= Date.now(); log('guard', e.message);
    // one lost answer is not an outage (29.12, 09:40): said after 3 minutes without a good read, and again when it is back
    if (!state.guard.errSent && Date.now() - state.guard.errAt >= 3 * 60e3 && state.chatId && !inQuiet()) { state.guard.errSent = true; await send(`🛡 <b>Чуварот не работи веќе 3 мин.</b> (${esc(e.message)})\nSL и TP што се веќе на Binance важат. Нова рачна позиција сега не ја штитам. Ќе јавам кога ќе се врати.`); }
  } finally { grdBusy = false; save(); }
}
// 📏 every day from 09:00: 1R follows the wallet. Running bot trades keep the R they were opened with.
let rwErr = 0;
async function riskDaily() {
  if (!grdOn() || !GRD.nextBal || !grdOk || !(state.risk?.bal > 0) || state.riskAuto === false) return;
  const day = new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Skopje' }); if (!state.riskDay) { state.riskDay = day; save(); return; }      // first run: from tomorrow
  if (state.riskDay === day || skMin() < 9 * 60 || inQuiet() || Date.now() < rwErr) return;
  let w; try { w = await grdApi.wallet(); } catch (e) { rwErr = Date.now() + 30 * 60e3; log('risk daily', e.message); return; }
  const n = GRD.nextBal(state.risk.bal, w), old = state.risk.bal; state.riskDay = day;
  if (n?.ask) { save(); return send(`📏 Сметката е ${w.toFixed(1)} USDT, а јас сметам со ${old}. Разликата е голема, па не менувам сам. Ако е точна: ${code(`/risk ${n.bal} ${state.risk.pct}`)}`); }
  if (n) state.risk = { ...state.risk, bal: n.bal }; save();
  if (n) await send(`📏 Сметка ${old} → <b>${n.bal} USDT</b> · ризик ${state.risk.pct}% → 1R = <b>${usd(GRD.oneR(state.risk))}</b>`);
}
async function guardLoop() { await sleep(90e3); for (;;) { await guardCycle(); try { await riskDaily(); } catch (e) { log('risk daily', e.message); } await sleep(protOn() ? 20e3 : 60e3); } }
function guardText() {
  if (!GRD) return '🛡 Чувар: исклучен, фали guard.mjs (' + esc(GRD_ERR) + ')';
  const R = GRD.oneR(state.risk), top = `🛡 <b>ЧУВАР</b> ${state.guard.on !== false ? 'ON' : 'OFF'} · ${R ? `1R = ${usd(R)} (${state.risk.bal} USDT × ${state.risk.pct}%)` : '1R не е поставен: /risk 64 2'}`;
  if (!grdOn()) return top + '\nБез Binance клуч: работи само 📏 големината. Клучот (само читање) се внесува на серверот со setup.sh.';
  if (state.guard.err) return top + '\n⚠️ ' + esc(state.guard.err);
  if (!grdLast) return top + '\nПрва проверка за ~1 мин.';
  const rows = grdLast.positions.map(p => { const r = GRD.riskOf(p, GRD.stopsFor(p, grdLast.algo));
    return `<a href="${esc(chartUrl(p.c, '', p.side, 0) + plHash(posPl(p, grdLast.algo)))}"><b>${esc(p.c)}</b> 📐</a> ${sideTxt(p.side)} · PnL ${usd(p.pnl)}${R ? ` (${(p.pnl / R).toFixed(1)}R)` : ''} · ${r.covered >= 0.98 ? `стоп ${fp(r.near)}${r.far !== r.near ? '/' + fp(r.far) : ''} → ${r.loss > 0 ? 'губиш ' + usd(r.loss) : 'заклучено ' + usd(-r.loss)}${R ? ` (${(r.loss > 0 ? r.loss / R : -r.loss / R).toFixed(1)}R)` : ''}` : r.trail ? 'trailing стоп' : r.covered > 0 ? `⚠ стоп само на ${(r.covered * 100).toFixed(0)}%` : '⚠ нема стоп'}`; });
  return `${top} · ${hhmm(grdLast.t)}\n\n${rows.join('\n') || 'Нема отворени позиции.'}`;
}

// ---------- 📝 НАРАЧКИ СО ПОТВРДА (2026-12-24) ----------
// /plan -> button -> full summary -> ✅. Only the owner's tap in the private chat counts, once, within 2 minutes. trader.mjs has the rules.
const TK = { key: process.env.TRADE_KEY || '', secret: process.env.TRADE_SECRET || '', live: /^live$/i.test(process.env.TRADE_MODE || '') };
if (!Array.isArray(state.trades)) state.trades = [];
if (!state.tickets) state.tickets = {};
const trdOn = () => !!(TRD && GRD && PLN && TK.key && TK.secret), trdActive = () => state.trades.filter(t => t.st !== 'DONE');
let trdApi = null; const tapi = () => trdApi ||= TRD.client(TK.key, TK.secret);
async function sendKb(text, kb, chat = state.chatId) {
  if (!kb) return send(text, chat);
  return tg('sendMessage', { chat_id: chat, text, parse_mode: 'HTML', link_preview_options: { is_disabled: true }, reply_markup: { inline_keyboard: kb } });
}
// CLEAN15 cards with one 📐 button per coin under the message (asked 30.12): the same as typing /plan COIN side. Telegram: 4096 characters a message, 64 bytes a button.
const planBtn = x => ({ text: `📐 План ${x.coin} ${sideTxt(x.side)}`, callback_data: `pt:${x.side}_all_${x.coin}` });
// every other suggestion too (30.12, "to have it on a suggestion of the bot"): one row per coin, both sides when the message itself names no side. The plan judges the entry
const planRows = l => { if (!PLN) return null; const seen = new Set(), o = []; for (const x of l) { const k = x.coin + (x.side || ''); if (!x.coin || seen.has(k) || o.length >= 8) continue; seen.add(k);
  const b = (x.side ? [x.side] : ['L', 'S']).map(side => ({ ...planBtn({ coin: x.coin, side }), ...(x.side ? {} : { text: `📐 ${x.coin} ${sideTxt(side)}` }) })).filter(b => Buffer.byteLength(b.callback_data) <= 64); if (b.length) o.push(b); } return o.length ? o : null; };
async function sendSug(text, l) { const kb = planRows(l); if (!kb) return send(text); if (text.length < 3900) return sendKb(text, kb); await send(text); return sendKb('📐 План за:', kb); }
async function sendCards(top, rows) {
  const kb = z => { const b = PLN ? z.map(planBtn).filter(b => Buffer.byteLength(b.callback_data) <= 64) : []; return b.length ? b.map(x => [x]) : null; }, all = top + '\n\n' + rows.map(card).join('\n\n');
  if (all.length < 3900 && rows.length <= 8) return sendKb(all, kb(rows));
  await send(top); for (const x of rows) await sendKb(card(x), kb([x]));
}
// a strong CLEAN15 comes with its own entry, SL and TP and one button. The order still needs his ✅.
async function c15Plan(x) {
  if (!trdOn() || state.tradeOn !== true) return; const d = x.side === 'L' ? 1 : -1, [t1, t2] = x.tpN, R = GRD.oneR(state.risk), f = TRD.filtersOf(await symOf(x.coin)), risk = (x.entryN - x.slN) * d; if (!(R > 0) || !f || !(risk > 0) || !(t1 > 0)) return;
  const z = TRD.sizeQty(x.entryN, risk, R, f), rr = p => ((p - x.entryN) * d / risk).toFixed(1) + 'R', two = t2 > 0 && (t2 - t1) * d > 0;
  const txt = `✅ <b>${esc(x.coin)} ${sideTxt(x.side).toUpperCase()}</b> · силен CLEAN15\nВлез ${code(fp(x.entryN))} · SL ${code(fp(x.slN))} (${(risk / x.entryN * 100).toFixed(1)}%)\nTP1 ${code(fp(t1))} · ${rr(t1)}${two ? `\nTP2 ${code(fp(t2))} · ${rr(t2)}` : ''}\n`;
  if (z.bad) return send(txt + '📏 ⚠ Не се влегува: SL е предалеку за оваа сметка.');
  const n = TRD.nonce(); state.tickets[n] = { t: Date.now(), k: 'plan', c: x.coin, side: x.side, plan: { entry: x.entryN, sl: x.slN, tp1: t1, tp2: two ? t2 : 0, more: [] } }; save();
  return sendKb(txt + `📏 <b>Size ${(z.qty * x.entryN).toFixed(1)} USDT</b> = ${z.r.toFixed(1)}R\n⚠ Досега 21 ваков, во просек +0.49R. Малку за доказ. Копчето важи 30 мин.`, [[{ text: `📝 Подготви ${fp(x.entryN)}`, callback_data: 'tk:' + n }]]);
}
function tradeButtons(c, side, r) {
  if (!trdOn() || state.tradeOn !== true) return null;
  const now = Date.now(); for (const k in state.tickets) if (now - state.tickets[k].t > (state.tickets[k].ttl || 30 * 60e3)) delete state.tickets[k];
  const mk = (p, name, sd = side) => { const n = TRD.nonce(); state.tickets[n] = { t: now, k: 'plan', c, side: sd, plan: { entry: p.entry, sl: p.sl, tp1: p.tp1, tp2: p.tp2, more: p.more } }; return [{ text: `📝 ${name} ${p.entry}`, callback_data: 'tk:' + n }]; };
  const kb = []; if (r.better && !r.better.size?.bad) kb.push(mk(r.better, 'Подготви 🎯')); const good = r.grade === 'GO' || r.grade === 'OK';
  const o = r.alt?.other; if (o && !o.p.size?.bad) kb.push(mk(o.p, `${sideTxt(o.side).toUpperCase()}${o.limit ? ' 🎯' : ''}`, o.side));      // the label names the side
  if (r.turn && !r.turn.size?.bad) kb.push(mk(r.turn, '🔻 Проба шорт', 'S'));
  if (r.now && !r.now.size?.bad && (good || !TK.live)) kb.push(mk(r.now, good ? 'Подготви' : '🧪 Само проба'));
  save(); return kb.length ? kb : null;                                     // live: 🔴 plans get no button. Test mode: they do, nothing is sent
}
// OFF until the owner activates it (/trade -> 🟢). OFF stops new orders only: open ones stay watched. Live / test is set on the server.
const tradePanel = () => !trdOn() ? null : [[state.tradeOn === true ? { text: '⏹ Исклучи нарачки', callback_data: 'tr:off' } : { text: '🟢 Активирај нарачки', callback_data: 'tr:on' }, { text: '🔄 Освежи', callback_data: 'tr:show' }],
  ...(TK.live && TRD.adoptTrade ? [...(state.protect === 'full' ? [] : [[{ text: '🛡 Вклучи авто: 1R + SL + TP', callback_data: 'pr:on' }]]), ...(state.protect ? [[{ text: '🛡 Исклучи авто', callback_data: 'pr:off' }]] : [])] : [])];
async function tradeSwitch(on) {
  if (on) { if (!trdOn()) return send(tradeText());
    let why; try { why = await tapi().refuse(); } catch (e) { why = e.message; }
    if (why) { state.tradeOn = false; save(); return send('❌ Не е активирано: ' + esc(why)); } }
  state.tradeOn = on; state.tickets = {}; save();                            // buttons under older plans stop working on every switch
  return sendKb((on ? '🟢 <b>АКТИВИРАНО.</b> Под нов /plan ќе има копче 📝. Секоја нарачка и понатаму бара твоја ✅.' : '⏹ <b>ИСКЛУЧЕНО.</b> Нови нарачки не се примаат, отворените и понатаму се чуваат.') + '\n\n' + tradeText(), tradePanel());
}
async function protSwitch(on) {
  if (on) { let why = !trdOn() || !TK.live ? 'нарачките не се во вистински режим' : !(GRD.oneR(state.risk) > 0) ? 'прво /risk' : !grdOn() ? 'чуварот нема клуч' : ''; if (!why) try { why = await tapi().refuse(); } catch (e) { why = e.message; }
    if (why) return send('❌ Не е вклучено: ' + esc(why)); }
  state.protect = on ? 'full' : false; if (on) state.protAt = Date.now(); save();
  return send(on ? `🛡 <b>Авто за рачни позиции: ON</b>\nЗа секоја нова позиција што ќе ја отвориш рачно, без да прашувам:\n1. Без SL и TP → ги ставам јас, за околу половина минута.\n2. Над ${GRD.LIMIT_R}R → <b>ја намалувам на 1R, на пазар</b>.\n3. На +${TRD.BE_R}R → SL оди на влезот.\nТвоите SL и TP не ги бришам. Не отворам и не додавам.` : '🛡 <b>Авто: OFF.</b> Веќе преземените позиции ги водам до крај.');
}
let symInfo = null, symAt = 0;
async function symOf(c) { if (!symInfo || Date.now() - symAt > 3600e3) { const x = await bget(`${FAPI}/exchangeInfo`, 15000); if (Array.isArray(x?.symbols)) { symInfo = {}; symAt = Date.now(); for (const q of x.symbols) symInfo[q.symbol] = q; } } return symInfo?.[c + 'USDT']; }
const skDayStart = () => { const n = Date.now(); return n - skMin(n) * 60e3 - n % 60e3; };
let tapBusy = false;
async function onTap(q) {
  const ans = (text = '') => tg('answerCallbackQuery', { callback_query_id: q.id, text });
  const m = q.message, owner = m && m.chat?.type === 'private' && String(m.chat.id) === state.chatId && String(q.from?.id) === state.chatId;
  if (!owner) return ans();
  const [k, n] = String(q.data || '').split(':'), x = state.tickets[n], noKb = () => tg('editMessageReplyMarkup', { chat_id: m.chat.id, message_id: m.message_id, reply_markup: { inline_keyboard: [] } });
  if (k === 'tr') { await ans(); await noKb(); return n === 'show' ? sendKb(tradeText(), tradePanel()) : tradeSwitch(n === 'on'); }
  if (k === 'pt') { const [sd, t, ...cc] = String(n).split('_'); const all = t === 'all'; await ans(all ? 'Го правам планот' : 'План на ' + t); return ['L', 'S'].includes(sd) && PLN && (all || PLN.TF?.[t]) && cc.length ? planSend(cc.join('_'), sd, all ? '' : t) : null; }
  if (k === 'id' && IDE) { const [a, ...z] = String(n).split('_'); if (a === 'new') { await ans('Ја запишувам'); return ideaNew({ side: z[0], tf: z[1], c: z.slice(2).join('_'), sl: 0 }); }
    const w = ideaS().list.find(w => w.id === +z[0]); await ans(); if (!w) return send('💡 Ја нема таа идеја.'); await noKb(); return ideaCmd(`${a === 'x' ? 'otkazi' : 'zatvori'} ${w.c}`); }
  if (k === 'pr') { await ans(); await noKb(); return protSwitch(n === 'on'); }
  if (k === 'cut') {
    if (!x || x.k !== 'cut' || Date.now() - x.t > x.ttl) { delete state.tickets[n]; save(); await ans('Веќе искористено или истечено. Погледни на Binance'); return noKb(); }
    if (!trdOn() || !TK.live) return ans('Нарачките не се во вистински режим');
    if (tapBusy) return ans('Се обработува друга нарачка'); tapBusy = true; delete state.tickets[n]; save();
    try { await ans('Намалувам'); await noKb(); const t = x.tid ? state.trades.find(t => t.id === x.tid) : trdActive().find(t => t.c === x.c && t.man && t.st === 'OPEN'), f = t || TRD.filtersOf(await symOf(x.c)); if (x.tid && (!t || t.st !== 'OPEN')) return send(`❌ ${esc(x.c)}: позицијата веќе не ја водам, ништо не е затворено.`);
      if (!f) return send(`❌ ${esc(x.c)}: нема податоци од Binance, ништо не е затворено.`);
      const z = await TRD.cutTo(tapi(), { id: n, c: x.c, side: x.side, sl: t ? t.cur || t.sl : x.sl, R: t ? t.R : GRD.oneR(state.risk), step: f.step, minQty: f.minQty }); if (!z.err) cutPeak(x.c, x.side, z);
      return send(z.err ? `❌ ${esc(x.c)}: ништо не е затворено (${esc(z.err)}).` : `✂️ <b>${esc(x.c)}</b>: затворив ${z.closed}, остануваат ${z.left} (~${z.r.toFixed(1)}R).${t ? ' TP ги усогласувам за неколку секунди.' : ''}`);
    } catch (e) { return send(`🚨 <b>${esc(x.c)}</b>: не знам дали е намалена (${esc(e.message)}). <b>Провери на Binance.</b>`); }
    finally { tapBusy = false; }
  }
  if (k === 'wx') { const w = state.watch.find(w => w.c + '_' + w.side === n); state.watch = state.watch.filter(z => z !== w); save(); await ans(w ? 'Не го чекам веќе' : 'Го нема во листата'); await noKb(); return sendKb(watchText(), watchKb()); }
  if (k === 'sl' || k === 'sc') {                                                          // a protective stop: works also when new orders are switched off
    if (!x || x.k !== 'sl' || Date.now() - x.t > x.ttl) { delete state.tickets[n]; save(); await ans(`Веќе искористено или истечено. Пушти /plan`); return noKb(); }
    if (!trdOn() || !TK.live) return ans('Нарачките не се во вистински режим');
    if (tapBusy) return ans('Се обработува друга нарачка'); tapBusy = true; delete state.tickets[n]; save();
    try { await ans('Го ставам SL'); await noKb(); const gid = TRD.guardStopId(n); (state.gsl ||= []).push({ c: x.c, side: x.side, id: gid }); save();
      const z = await TRD.putStop(tapi(), { ...x, id: n }); if (z.err) { state.gsl = state.gsl.filter(g => g.id !== gid); save(); }
      if (k === 'sc' && !z.err) { const f = TRD.filtersOf(await symOf(x.c)); let q; try { q = f ? await TRD.cutTo(tapi(), { id: n, c: x.c, side: x.side, sl: x.sl, R: GRD.oneR(state.risk), step: f.step, minQty: f.minQty }) : { err: 'нема податоци за коинот' }; } catch (e) { return send(`🛡 <b>${esc(x.c)}</b>: SL ${x.sl} е ставен.\n🚨 Не знам дали е намалена (${esc(e.message)}). <b>Провери на Binance.</b>`); }
        if (!q.err) cutPeak(x.c, x.side, q);
        return send(`🛡 <b>${esc(x.c)}</b>: SL ${x.sl} е ставен.\n${q.err ? `⚠ Не е намалена (${esc(q.err)}).` : `✂️ Затворив ${q.closed}, остануваат ${q.left} (~${q.r.toFixed(1)}R).`}`); }
      return send(z.err ? `❌ ${esc(x.c)}: SL <b>не е</b> ставен (${esc(z.err)}).${k === 'sc' ? ' Ништо не е затворено.' : ''}` : `🛡 <b>${esc(x.c)}</b>: SL ${x.sl} е ставен на целата позиција. ${z.loss > 0 ? `Најмногу ~${usd(-z.loss)} + провизии.` : `Заклучено ~${usd(-z.loss)}.`}`);
    } catch (e) { return send(`🚨 <b>${esc(x.c)}</b>: не знам дали SL е ставен (${esc(e.message)}). <b>Провери веднаш на Binance.</b>`); }
    finally { tapBusy = false; }
  }
  if (!trdOn() || state.tradeOn !== true) return ans('Нарачките се исклучени. /trade');
  if (k === 'no') { delete state.tickets[n]; save(); await ans('Откажано'); return noKb(); }
  if (!x) { await ans('Истечено. Побарај нов /plan'); return noKb(); }
  if (k === 'tk' && x.k === 'plan') {
    if (Date.now() - x.t > 30 * 60e3) { delete state.tickets[n]; save(); await ans('Планот е стар. Побарај нов /plan'); return noKb(); }
    await ans(); const pi = await bget(`${FAPI}/premiumIndex?symbol=${encodeURIComponent(x.c + 'USDT')}`), px = +pi?.markPrice || 0;
    if (!px) return send('❌ Нема цена од Binance');
    const t = TRD.ticket({ c: x.c, side: x.side, plan: x.plan, px, f: TRD.filtersOf(await symOf(x.c)), R: GRD.oneR(state.risk), bal: state.risk?.bal || 0 });
    if (t.err) return send(`❌ ${esc(x.c)}: ${esc(t.err)}`);
    const id = TRD.nonce(); state.tickets[id] = { t: Date.now(), k: 'ok', o: t }; save();
    return sendKb(`${TK.live ? '🔴 <b>ВИСТИНСКА НАРАЧКА</b>' : '🧪 <b>ПРОБА</b> (ништо не се внесува)'}\n\n<b>${esc(t.c)} ${sideTxt(t.side).toUpperCase()}</b> · сега ${fp(px)}\nВлез LIMIT ${code(t.e)}\nКоличина ${t.qty} (${t.not.toFixed(1)} USDT)\nSL ${code(t.sl)} → најмногу ~${usd(-t.loss)} + провизии\nTP1 ${code(t.tp1)} · ${t.q1} · ${t.r1.toFixed(1)}R${t.q2 ? `\nTP2 ${code(t.tp2)} · ${t.q2} · ${t.r2.toFixed(1)}R\n${t.lad ? `🪜 Остаток ${t.q3} без краен TP. Стопот само се качува:\nTP1 → влез · TP2 → ${t.tp1} · ${[3, 4].map(i => `${TRD.rungAt(t, i)} → ${TRD.rungAt(t, i - 1)}`).join(' · ')} · и понатаму` : 'По TP1 стопот оди на влез.'}` : ''}\nНеисполнет влез се откажува по ${TRD.ENTRY_H} ч или ако цената стигне до ${t.cx} (${t.cx === t.tp1 ? 'TP1' : 'TP2'}) без нас.\n\nВажи 2 минути.`,
      [[{ text: TK.live ? '✅ ПОТВРДИ' : '✅ Пробај', callback_data: 'ok:' + id }, { text: '✖ Откажи', callback_data: 'no:' + id }]]);
  }
  if (k === 'ok' && x.k === 'ok') {
    delete state.tickets[n]; save();                                         // single use, also when something below fails
    if (Date.now() - x.t > TRD.TTL) { await ans('Истече'); await noKb(); return send('⌛ Потврдата истече. Побарај нов /plan.'); }
    if (tapBusy) return ans('Се обработува друга нарачка'); tapBusy = true;   // tickets are wiped on OFF, so an old ✅ cannot get here
    try {
      await ans('Примено'); await noKb(); const t = { ...x.o, id: n, t: Date.now(), st: 'SENDING' };
      const why = await TRD.precheck(tapi(), t, { active: trdActive(), dayStart: skDayStart() }); if (why) return send(`❌ ${esc(t.c)}: ${esc(why)}. Ништо не е внесено.`);
      if (!TK.live) { await TRD.dryRun(tapi(), t); return send(`🧪 ${esc(t.c)}: Binance ја прифаќа нарачката. Ова беше проба, <b>ништо не е внесено</b>.`); }
      state.trades.push(t); state.trades = state.trades.filter(z => z.st !== 'DONE').concat(state.trades.filter(z => z.st === 'DONE').slice(-200)); save();
      try { await TRD.submit(tapi(), t); save(); }
      catch (e) { save(); return send(t.st === 'DONE' ? `❌ ${esc(t.c)}: Binance ја одби нарачката (${esc(e.message)}). Ништо не е отворено.` : `⚠️ ${esc(t.c)}: ${esc(e.message)}. Проверувам дали нарачката стигнала, не внесувај ја рачно.`); }
      return send(`📥 <b>${esc(t.c)}</b>: влезот LIMIT ${t.e} е внесен и чека.\n${t.pre ? 'Стопот е веќе поставен на ' + t.sl + '.' : '⚠ Стопот ќе се стави штом се исполни влезот. Дотогаш серверот мора да работи.'}\n/cancel ${esc(t.c)} за откажување`);
    } finally { tapBusy = false; }
  }
}
// Too many requests from this IP (29.12, 20:00: scan + study + restart in one minute). The limit is per minute, and asking on turns it into a ban, so: quiet until the
// next minute. The stops are on Binance and do not need the bot, so it is said only when it lasts (sooner when the SL is not placed yet).
const rateWait = (e, now = Date.now()) => { const m = String(e?.message || ''), ban = +(m.match(/banned until (\d{13})/)?.[1] || 0); if (ban > now) return ban + 2e3;
  return e?.code === -1003 || e?.code === 429 || e?.code === 418 || /Too many requests|Binance (429|418)\b/.test(m) ? (Math.floor(now / 60e3) + 1) * 60e3 + 2e3 : 0; };
let rlUntil = 0;
async function tradeLoop() {
  for (;;) { await sleep(trdOn() && trdActive().length ? 3000 : 5000); if (!trdOn() || !TK.live || Date.now() < rlUntil) continue;
    for (const t of trdActive()) { if (tapBusy || Date.now() < rlUntil) break; const ev = []; try { await TRD.step(tapi(), t, Date.now(), ev); t.errN = 0; if (t.rlSaid) ev.push(`✅ <b>${esc(t.c)}</b>: Binance пак одговара, ја следам.`); delete t.rlT; delete t.rlSaid; }
      catch (e) { const w = rateWait(e); if (w) { rlUntil = w; log('limit', t.c, e.message); t.rlT ||= Date.now(); const bare = t.st === 'ADOPT' || (t.st !== 'OPEN' && !t.pre);
          if (!t.rlSaid && Date.now() - t.rlT > (bare ? 60e3 : 180e3)) { t.rlSaid = true; save(); await send(bare ? `🚨 <b>${esc(t.c)}</b>: Binance ме ограничи (премногу барања), а SL уште не е потврден. <b>Провери го на Binance.</b>` : `⏳ <b>${esc(t.c)}</b>: Binance ме ограничи (премногу барања) веќе 3 минути. <b>Твојот SL е на Binance и работи.</b> Продолжувам сам.`); } break; }
        t.errN = (t.errN || 0) + 1; log('trade', t.c, e.message); if (t.errN === (t.st === 'ADOPT' ? 3 : 5)) ev.push(`🚨 <b>${esc(t.c)}</b>: не можам да ја следам нарачката (${esc(e.message)}). Провери стоп и позиција на Binance.`); }
      if (t.st === 'DONE' && t.out === 'CLOSED' && t.as == null) { t.as = GRD.setAside(t.pnl, t.R); if (t.as) { state.pot = (state.pot || 0) + t.as; ev[ev.length - 1] += `\n💰 ${usd(t.as)} (10%) за Earn. Собрано овој месец: ${usd(state.pot)}`; } }
      const hi = t.hello; if (hi) delete t.hello; save(); if (hi) await protHello(t).catch(e => log('hello', e.message)); for (const z of ev) await send(z); } }
}
function tradeText() {
  if (!TRD) return '📝 Нарачки: исклучени, фали trader.mjs (' + esc(TRD_ERR) + ')';
  if (!trdOn()) return '📝 Нарачки: нема клуч. TRADE_KEY се внесува на серверот со setup.sh.';
  const done = state.trades.filter(t => t.out === 'CLOSED'), R = done.reduce((s, t) => s + t.pnl / t.R, 0), nm = { ADOPT: 'ставам SL/TP', SENDING: 'се проверува', WAIT: 'чека влез', OPEN: 'отворена' };
  return `📝 <b>НАРАЧКИ</b> · код ${BUILD}\n${state.tradeOn === true ? '🟢 АКТИВНИ' : '⏹ ИСКЛУЧЕНИ'} · ${TK.live ? '🔴 ВИСТИНСКИ' : '🧪 ПРОБА'}\nЛимити: 1R по трејд · ${TRD.MAX_POS} позиции · −${TRD.DAY_LOSS_R}R на ден\n${TK.live ? `🛡 Авто за рачни позиции: ${state.protect === 'full' ? 'ON (1R + SL + TP)' : state.protect ? 'само SL + TP' : 'OFF'}\n` : ''}` +
    (trdActive().map(t => `• <b>${esc(t.c)}</b> ${sideTxt(t.side)} ${t.e} · ${nm[t.st]} · SL ${t.cur || t.sl}${t.rung ? ` · 🪜 ${t.rung}` : ''}`).join('\n') || 'Нема активни.') +
    (done.length ? `\n\nЗавршени ${done.length}/30 · добивка ${(done.filter(t => t.pnl > 0).length / done.length * 100).toFixed(0)}% · вкупно ${R >= 0 ? '+' : ''}${R.toFixed(1)}R` : '') + (state.pot > 0 ? `\n💰 За Earn овој месец: ${usd(state.pot)}` : '');
}

// ---------- 🤖 АВТО НА ХАРТИЈА (2026-12-25) ----------
// auto.mjs keeps the rule and the score. Public prices only: it never gets a key or the trade client, so it can not place an order.
// ---------- 💡 ИДЕЈА (2026-12-30) ---------- the user's own eye on paper. idea.mjs holds the rules and has no way to trade
const ideaS = () => state.ideas ||= IDE.fresh(), ideaPx = async c => +(await bget(`${FAPI}/premiumIndex?symbol=${encodeURIComponent(c + 'USDT')}`))?.markPrice || 0;
const ideaRow = (c, s, tf) => { const b = { text: `💡 Запиши ${sideTxt(s).toUpperCase()} како идеја (хартија)`, callback_data: `id:new_${s}_${tf || '15m'}_${c}` }; return Buffer.byteLength(b.callback_data) <= 64 ? [[b]] : []; };
async function ideaNew(o) {
  const A = ideaS(), now = Date.now(); if (!['L', 'S'].includes(o.side)) return send(`Напиши и насока: <code>/ideja ${esc((o.c || 'magma').toLowerCase())} long</code>`);
  const [px, k] = await Promise.all([ideaPx(o.c), o.sl ? null : kls(o.c, o.tf, 60)]); if (!px || (!o.sl && !(k?.length >= 20))) return send(`❌ ${esc(o.c)}USDT: нема податоци`);
  const z = IDE.open(A, { c: o.c, side: o.side, tf: o.tf, px, sl: o.sl || IDE.autoSl(o.side, px, k), tp: o.tp || 0, now }); if (z.err) return send(`❌ ${esc(o.c)}: ${esc(z.err)}.`); save(); const x = z.x, d = x.side === 'L' ? 1 : -1, R = GRD && state.risk ? GRD.oneR(state.risk) : 0;
  return sendKb(`💡 <b>Идеја #${x.id}: ${esc(x.c)} ${sideTxt(x.side)}</b> · хартија, без пари\nвлез ${fp(x.e)} · SL ${fp(x.sl)} (${(x.r / x.e * 100).toFixed(1)}%)${o.sl ? ', твој' : `, зад ${d > 0 ? 'последното дно' : 'последниот врв'} на ${x.tf}`} · цел ${o.tp ? `${x.tg.toFixed(1)}R` : '2R'} ${fp(IDE.levels(x).tp)}${R > 0 ? `\nСо пари тоа би било ${(R / (x.r / x.e)).toFixed(0)} USDT за 1R ($${R.toFixed(2)})` : ''}\nЈа следам до ${IDE.HOURS} часа и ќе ти јавам.`, [[{ text: '↩ Откажи (5 мин)', callback_data: 'id:x_' + x.id }, { text: '✋ Затвори сега', callback_data: 'id:c_' + x.id }]]);
}
async function ideaCmd(s) {
  if (!IDE) return send('💡 Идеи: исклучено, фали idea.mjs'); const A = ideaS(), o = IDE.parse(s), now = Date.now(), nm = x => `<b>${esc(x.c)} ${sideTxt(x.side)}</b>`;
  if (o.act === 'show') { const op = A.list.filter(x => x.me.R == null); return sendKb(IDE.report(A, esc, fp, now), op.length ? op.slice(-8).map(x => [{ text: `✋ Затвори ${x.c}`, callback_data: 'id:c_' + x.id }]) : null); }
  if (o.act === 'new') { if (o.bad) return send(`Не го разбрав „${esc(o.bad)}“. Пример: <code>/ideja magma long sl 3.26</code>`); if (o.sl < 0 || o.tp < 0) return send(`По ${o.sl < 0 ? 'sl' : 'tp'} напиши цена. Пример: <code>/ideja magma long sl 3.26 tp 5.5</code>`); return ideaNew(o); }
  if (o.act === 'set' && (o.sl < 0 || o.tp < 0)) return send(`По ${o.sl < 0 ? 'sl' : 'tp'} напиши цена. Пример: <code>/ideja ${esc(o.c.toLowerCase())} tp 5.5</code>`);
  const x = A.list.find(x => x.c === o.c && x.me.R == null); if (!x) return send(`💡 Нема отворена идеја${o.c ? ' за ' + esc(o.c) : ''}.`);
  if (o.act === 'undo') { if (now - x.t > IDE.UNDO) return send(`💡 ${nm(x)}: поминаа 5 минути, веќе се брои. Можеш само да ја затвориш: <code>/ideja zatvori ${esc(x.c.toLowerCase())}</code>`); A.list = A.list.filter(z => z !== x); A.undone++; save(); return send(`💡 ${nm(x)}: откажана, не се брои.`); }
  const px = await ideaPx(x.c); if (!px) return send(`❌ ${esc(x.c)}: нема цена, пробај пак.`); await ideaRun(x); if (x.me.R != null) return ideaTell(x);
  if (o.act === 'set') { const z = IDE.set(x, o, px, now); if (z.err) return send(`❌ ${nm(x)}: ${esc(z.err)} (${fp(px)}).`); save(); const v = IDE.levels(x), g = q => (q >= 0 ? '+' : '−') + Math.abs(q).toFixed(1) + 'R'; return send(`💡 ${nm(x)}, хартија: TP <b>${fp(v.tp)}</b> (${g(v.tg)}) · SL <b>${fp(v.sl)}</b> (${g(v.st)}) · сега ${fp(px)}\nВажи од следната минута.`); } IDE.close(x, px, now); return ideaTell(x);
}
async function ideaRun(x) { const now = Date.now(), n = Math.min(1000, Math.ceil((now - x.last) / 60e3) + 1); if (n < 2) return; const k = await bget(`${FAPI}/klines?symbol=${encodeURIComponent(x.c + 'USDT')}&interval=1m&startTime=${x.last}&limit=${n}`); if (Array.isArray(k)) IDE.step(x, k, now); }
async function ideaTell(x) { if (x.told) return; x.told = 1; save(); const A = ideaS(), s = IDE.stats(A), w = x.me; await send(`💡 <b>Идеја #${x.id}: ${esc(x.c)} ${sideTxt(x.side)} ${w.R >= 0 ? '+' : '−'}${Math.abs(w.R).toFixed(1)}R</b> (${w.how === 'цел' ? 'стигна до целта' : w.how})\n${s.n}/${IDE.GOAL} · просек ${s.avg >= 0 ? '+' : '−'}${Math.abs(s.avg).toFixed(2)}R · /ideja`); }
async function ideaLoop() {
  if (!IDE) return; for (;;) { await sleep(120e3); const A = ideaS(), now = Date.now();
    for (const x of IDE.live(A)) { if (Date.now() < rlUntil) break; try { await ideaRun(x); if (now - x.t > (IDE.HOURS + 12) * 3600e3 && IDE.live({ list: [x] }).length) { x.me.dead = x.tw.dead = 1; if (x.me.R == null) { A.list = A.list.filter(z => z !== x); if (state.chatId) await send(`💡 ${esc(x.c)}: нема податоци од Binance, идејата не се брои.`); } } } catch (e) { log('idea', x.c, e.message); } await sleep(300); }
    if (state.chatId && !inQuiet()) for (const x of A.list) if (x.me.R != null && !x.told) await ideaTell(x).catch(e => log('idea tell', e.message)); save(); } }
let autoErr = '', autoBad = 0;
const autoState = () => state.auto ||= AUT.fresh(state.risk?.bal > 0 ? state.risk.bal : 50, Date.now());
async function autoLoop() {
  if (!AUT) return;
  for (;;) {
    const t = (Math.floor(Date.now() / BAR) + 1) * BAR; await sleep(t + 15e3 - Date.now()); const A = autoState();
    try {
      if (A.on || A.tr.some(x => !x.end)) {
        const r = await AUT.scan(A, { t, skip: state.igsSkip, get: p => bget(FAPI + p) }); if (!r.ok) throw new Error('нема цени од Binance');
        for (const x of r.opened) if (x.tk) log('auto open', x.c, x.side, x.e); autoErr = ''; autoBad = 0; }
    } catch (e) { autoErr = e.message; log('auto', e.message); if (++autoBad === 8 && state.chatId && !inQuiet()) await send('🤖 Авто (хартија) не работи веќе 2 часа: ' + esc(e.message)); }
    const day = new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Skopje' });
    // 💰 once a month: what the real trades have put aside. The transfer itself is the user's.
    state.potMon ||= day.slice(0, 7);
    if (state.chatId && state.potMon !== day.slice(0, 7) && skMin() >= 9 * 60 && !inQuiet()) { state.potMon = day.slice(0, 7);
      if (state.pot > 0) { const x = state.pot; state.potAll = (state.potAll || 0) + x; state.pot = 0; save(); await send(`💰 <b>Време за Earn:</b> префрли <b>${usd(x)}</b> од Futures во Earn (10% од трејдовите над 3R минатиот месец).\nВкупно од почеток: ${usd(state.potAll)}\nПотоа ажурирај ја сметката со /risk.`); } }
    // one message a day, the first pass after 21:00 Skopje
    if (state.chatId && A.on && A.rep !== day && skMin() >= 21 * 60) { A.rep = day; await send(AUT.report(A, Date.now(), esc)); }
    save();
  }
}

// ---------- SCHEDULER ----------
function nextEvent() {
  const now = Date.now(), base = Math.floor(now / BAR) * BAR, ev = [];
  for (const k of [0, 1, 2]) {
    const close = base + k * BAR;
    ev.push({ t: close + CFG.delaySec * 1000, type: 'clean' });
    ev.push({ t: close - CFG.preMin * 60e3, type: 'full' });
  }
  return ev.filter(e => e.t > now).sort((a, b) => a.t - b.t)[0];
}
async function onError(e) {
  log('ERR', e.message);
  if (!state.errNotified && !inQuiet()) { state.errNotified = true; save(); await send('⚠️ αSCOUT грешка: ' + esc(e.message)); }
}
async function schedLoop() {
  for (;;) {
    const ev = nextEvent();
    await sleep(ev.t - Date.now());
    if (!state.chatId) continue;
    try {
      if (ev.type === 'full') { await job(fullScan); }
      else {
        const r = await job(cleanCycle);
        state.errNotified = false;
        resolveTracks().catch(e => log('track', e.message));
        resolveIg().catch(e => log('igtrack', e.message));
        const silent = inQuiet() || Date.now() < state.muteUntil;   // silent: nothing marked as sent (still logged)
        const out = silent ? [] : fresh(r.rows);
        evClean(r.rows, new Set(out)); save();
        publishLog().catch(e => log('gh', e.message));
        if (silent) continue;
        if (out.length) await sendCards(head(r), out);
        for (const x of out) if (!weakC15(x) && x.slN > 0) await c15Plan(x).catch(e => log('c15plan', e.message));
        if (state.near && r.near9?.length) {
          const now = Date.now(), nn = r.near9.filter(z => {
            const k = z.coin + ':' + z.side, p = state.nearSent[k];
            if (p && now - p < CFG.cooldownMin * 60e3) return false;
            state.nearSent[k] = now; return true;
          }).slice(0, 5);
          for (const k in state.nearSent) if (now - state.nearSent[k] > 24 * 3600e3) delete state.nearSent[k];
          save();
          if (nn.length) await sendSug(nn.map(nearCard).join('\n\n'), nn);
        }
      }
    } catch (e) { await onError(e); try { await page?.close(); } catch {} page = null; }
  }
}

// ---------- MAIN ----------
log('aSCOUT bot starting, chat', state.chatId || '(waiting /start)');
pollLoop();
job(fullScan).then(() => send(`🟢 αSCOUT бот v${BOT_VER} (код ${BUILD}) стартуван · ${esc(state.lastFull.ver)} ${esc(state.lastFull.code)} · ${esc(state.lastFull.build)}\n` + logStatus())).then(() => publishLog(true)).catch(onError);
schedLoop();
setInterval(() => { alarmPoll().catch(() => {}); }, 20000);
ctLoop();
boardLoop();   // 🪜 2026-12-21
guardLoop();   // 🛡 2026-12-24
planLoop();    // 📐 2026-12-24
watchLoop();   // 👁 2026-12-27
tradeLoop();   // 📝 2026-12-24
autoLoop();    // 🤖 2026-12-25
ideaLoop();    // 💡 2026-12-30
igsLoop();
