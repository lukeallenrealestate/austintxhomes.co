// Event-loop stall monitor. The site runs on one Node process with synchronous
// SQLite, so any long synchronous task freezes every request (seen in the
// 2026-12-01 audit: 8 pages answered in ~19.3s at the same instant). This
// records each stall over STALL_MS with memory figures and the bracketed log
// tags ("[SYNC]", "[BACKFILL]") emitted shortly before it, so the culprit can
// be named. Only tags are kept, never log text, so nothing user-identifying
// is retained. Read it at GET /api/health/loop.
const v8 = require('v8');
const TICK_MS = 250, STALL_MS = 1000, KEEP = 60;
const stalls = [];
const recentTags = []; // [{t, tag}]
const startedAt = new Date();

function noteTag(args) {
  const s = typeof args[0] === 'string' ? args[0] : '';
  const m = s.match(/^\s*\[([A-Za-z0-9_ -]{2,30})\]/);
  if (!m) return;
  recentTags.push({ t: Date.now(), tag: m[1] });
  if (recentTags.length > 200) recentTags.splice(0, recentTags.length - 200);
}
for (const k of ['log', 'warn', 'error']) {
  const orig = console[k].bind(console);
  console[k] = (...args) => { try { noteTag(args); } catch (_) {} return orig(...args); };
}

const mb = n => Math.round(n / 1048576);
let last = Date.now();
setInterval(() => {
  const now = Date.now();
  const lag = now - last - TICK_MS;
  last = now;
  if (lag < STALL_MS) return;
  const mem = process.memoryUsage();
  const from = now - lag - 120000;
  const tags = [...new Set(recentTags.filter(r => r.t >= from).map(r => r.tag))].slice(-12);
  stalls.push({ at: new Date(now - lag).toISOString(), ms: lag, rssMB: mb(mem.rss), heapUsedMB: mb(mem.heapUsed), tagsPrior2Min: tags });
  if (stalls.length > KEEP) stalls.shift();
  console.warn(`[LOOP-STALL] ${lag}ms rss=${mb(mem.rss)}MB heap=${mb(mem.heapUsed)}MB after: ${tags.join(', ')}`);
}, TICK_MS).unref();

function report() {
  const mem = process.memoryUsage();
  return {
    startedAt: startedAt.toISOString(),
    uptimeMin: Math.round(process.uptime() / 60),
    rssMB: mb(mem.rss), heapUsedMB: mb(mem.heapUsed),
    heapLimitMB: mb(v8.getHeapStatistics().heap_size_limit),
    stallThresholdMs: STALL_MS,
    stalls: stalls.slice().reverse(),
  };
}
module.exports = { report };
