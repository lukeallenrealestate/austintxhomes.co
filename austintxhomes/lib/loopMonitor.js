// Event-loop stall monitor. The site runs on one Node process with synchronous
// SQLite, so any long synchronous task freezes every request (seen in the
// 2026-12-01 audit: 8 pages answered in ~19.3s at the same instant, and
// restarts froze for ~3 min). For each stall over STALL_MS it records:
//   - memory figures
//   - bracketed log tags ("[SYNC]", "[PHOTOS]") emitted in the prior 2 min
//   - the request paths in flight, oldest first (path only, no query string)
// It also samples memory each minute and persists everything to disk, so after
// a crash the next process can show what the dead one saw. Nothing
// user-identifying is retained. Read it at GET /api/health/loop.
const fs = require('fs');
const path = require('path');
const v8 = require('v8');

const TICK_MS = 250, STALL_MS = 1000, KEEP = 80, MEM_KEEP = 180;
const STATE_FILE = path.join(
  path.dirname(process.env.DB_PATH || path.join(__dirname, '../../idx-search/db/idx.db')),
  'loop-monitor.json'
);
const startedAt = new Date();
const stalls = [];
const mem = [];          // [{at, rssMB, heapMB}] once a minute
const recentTags = [];   // [{t, tag}]
const inflight = new Map();
const recentDone = []; // finished requests: {p, t, end}
let reqSeq = 0;
let exitInfo = null;
let lastError = null;

let previous = null;
try { previous = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); } catch (_) {}

function noteTag(args) {
  const s = typeof args[0] === 'string' ? args[0] : '';
  const m = s.match(/^\s*\[([A-Za-z0-9_ -]{2,30})\]/);
  if (!m || m[1] === 'LOOP-STALL') return;
  recentTags.push({ t: Date.now(), tag: m[1] });
  if (recentTags.length > 300) recentTags.splice(0, recentTags.length - 300);
}
for (const k of ['log', 'warn', 'error']) {
  const orig = console[k].bind(console);
  console[k] = (...args) => { try { noteTag(args); } catch (_) {} return orig(...args); };
}

// Call from the raw http.createServer handler so every request is covered.
function trackRequest(req, res) {
  const id = ++reqSeq;
  const p = String(req.url || '').split('?')[0].slice(0, 120);
  const r = { p: `${req.method} ${p}`, t: Date.now() };
  inflight.set(id, r);
  const done = () => {
    if (!inflight.delete(id)) return;
    // A request whose handler blocks the loop also finishes before the stall
    // timer can fire, so keep recent completions to match by time window.
    r.end = Date.now();
    recentDone.push(r);
    if (recentDone.length > 300) recentDone.splice(0, recentDone.length - 300);
  };
  res.once('finish', done);
  res.once('close', done);
}

const mb = n => Math.round(n / 1048576);
function persist() {
  try {
    fs.writeFileSync(STATE_FILE, JSON.stringify({
      startedAt: startedAt.toISOString(), savedAt: new Date().toISOString(),
      exit: exitInfo, lastError, stalls: stalls.slice(-40), mem: mem.slice(-60),
    }));
  } catch (_) {}
}

let last = Date.now();
setInterval(() => {
  const now = Date.now();
  const lag = now - last - TICK_MS;
  last = now;
  if (lag < STALL_MS) return;
  const m = process.memoryUsage();
  const stallStart = now - lag;
  const tags = [...new Set(recentTags.filter(r => r.t >= stallStart - 120000).map(r => r.tag))].slice(-12);
  // Requests alive at any point during the stall, longest-running first.
  const reqs = [...inflight.values(), ...recentDone.filter(r => r.end >= stallStart)]
    .filter(r => r.t <= now)
    .map(r => ({ p: r.p, ms: (r.end || now) - r.t, open: !r.end }))
    .sort((a, b) => b.ms - a.ms).slice(0, 6)
    .map(r => `${r.p} ${r.ms}ms${r.open ? ' (open)' : ''}`);
  stalls.push({ at: new Date(stallStart).toISOString(), ms: lag, rssMB: mb(m.rss), heapUsedMB: mb(m.heapUsed),
    inflight: inflight.size, tagsPrior2Min: tags, requests: reqs });
  if (stalls.length > KEEP) stalls.shift();
  console.warn(`[LOOP-STALL] ${lag}ms rss=${mb(m.rss)}MB heap=${mb(m.heapUsed)}MB inflight=${inflight.size} tags: ${tags.join(', ')} | ${reqs.slice(0, 3).join(' ; ')}`);
  persist();
}, TICK_MS).unref();

setInterval(() => {
  const m = process.memoryUsage();
  mem.push({ at: new Date().toISOString().slice(11, 16), rssMB: mb(m.rss), heapMB: mb(m.heapUsed) });
  if (mem.length > MEM_KEEP) mem.shift();
  persist();
}, 60000).unref();

for (const sig of ['SIGTERM', 'SIGINT']) {
  process.once(sig, () => { exitInfo = { signal: sig, at: new Date().toISOString() }; persist(); process.exit(0); });
}
// Record (never exit): server.js has its own handler that keeps the process
// alive on uncaught errors, and that behavior must not change.
process.on('uncaughtException', e => {
  lastError = { error: String(e && e.message).slice(0, 200), at: new Date().toISOString() };
});

function report() {
  const m = process.memoryUsage();
  return {
    startedAt: startedAt.toISOString(),
    uptimeMin: Math.round(process.uptime() / 60),
    rssMB: mb(m.rss), heapUsedMB: mb(m.heapUsed),
    heapLimitMB: mb(v8.getHeapStatistics().heap_size_limit),
    inflightNow: inflight.size,
    lastError,
    stallThresholdMs: STALL_MS,
    stalls: stalls.slice().reverse(),
    memory: mem.slice(-30),
    // What the previous process recorded before it ended. exit=null means it
    // was killed without a signal handler running (OOM kill or hard kill).
    previous: previous && {
      startedAt: previous.startedAt, lastSavedAt: previous.savedAt, exit: previous.exit, lastError: previous.lastError,
      stalls: (previous.stalls || []).slice(-15).reverse(),
      memoryTail: (previous.mem || []).slice(-15),
    },
  };
}
module.exports = { report, trackRequest };
