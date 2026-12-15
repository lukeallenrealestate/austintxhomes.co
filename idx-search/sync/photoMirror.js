// Photo mirror: the only code that downloads listing photos from MLS GRID.
//
// MLS GRID's media rules since 2026-09-08 (docs.mlsgrid.com, "Media"):
//   * a MediaURL works for one hour after the API hands it out;
//   * each photo may be downloaded ONCE in that hour. A repeat returns 429,
//     which is about that photo only, not about the account;
//   * URLs must not be stored for later. Fetch them, download, keep the copy.
//
// So: photos are copied to Cloudflare R2 once and served from there for good.
// Everything that wants a photo copied puts a job in one queue, and one worker
// drains it through the shared rate limiter, visitors first:
//   request()   a visitor is looking at this photo right now
//   onSynced()  the MLS sync just delivered a new or changed listing
//   backfill()  steady background work until every listing is complete
//
// This replaced three paths (photo proxy, hourly URL refresh, hourly batch)
// that each downloaded on their own terms and tripped over the rules above.

const fetch = require('node-fetch');
const db = require('../db/database');
const r2 = require('../services/r2');
const T = require('./throttle');

const API = 'https://api.mlsgrid.com/v2/Property';
const SYSTEM = process.env.MLSGRID_ORIGINATING_SYSTEM || 'actris';

const PRIO = { VISITOR_HERO: 0, VISITOR: 1, NEW_HERO: 2, REST_OF_VIEWED: 3, BACKFILL: 4 };
const URL_TTL_MS = 50 * 60 * 1000;        // links die at 60 minutes
const MAX_IN_FLIGHT = 4;
const MAX_VISITOR_QUEUE = 300;
const LISTINGS_PER_API_CALL = 10;
const DOWNLOAD_TIMEOUT_MS = 15000;
const GALLERY_FIRST = 12;                 // the listing page shows 12 before "open"

// ── tables ───────────────────────────────────────────────────────────
// photo_store   which MLS photo (by its id) is in R2, so a reordered or partly
//               changed gallery is re-pointed instead of downloaded again.
// photo_status  one small row per active listing: how many photos, how many
//               stored, and how soon it should be finished. Coverage questions
//               used to scan the photo columns of every listing, which sit
//               behind ~30KB of raw MLS data per row and froze the site for
//               seconds at a time. Background queries read ONLY this table.
db.exec(`CREATE TABLE IF NOT EXISTS photo_store (
  listing_key TEXT NOT NULL, media_id TEXT NOT NULL, url TEXT NOT NULL,
  PRIMARY KEY (listing_key, media_id)
) WITHOUT ROWID`);
db.exec(`CREATE TABLE IF NOT EXISTS photo_status (
  listing_key TEXT PRIMARY KEY, total INTEGER NOT NULL, stored INTEGER NOT NULL, hero INTEGER NOT NULL,
  need12 INTEGER NOT NULL, need_all INTEGER NOT NULL,
  rank INTEGER NOT NULL, listed TEXT, modified TEXT
) WITHOUT ROWID`);
db.exec(`CREATE INDEX IF NOT EXISTS idx_photo_status_hero ON photo_status(hero, rank, modified DESC)`);
db.exec(`CREATE INDEX IF NOT EXISTS idx_photo_status_12 ON photo_status(need12, rank, listed DESC)`);
db.exec(`CREATE INDEX IF NOT EXISTS idx_photo_status_all ON photo_status(need_all, rank, listed DESC)`);
db.exec(`CREATE INDEX IF NOT EXISTS idx_photo_status_mod ON photo_status(modified)`);

const ROW_COLS = `listing_key, listing_id, standard_status, mlg_can_view, property_type, list_price, county,
  listing_contract_date, modification_timestamp, photos, photos_r2`;
const q = {
  row: db.prepare(`SELECT ${ROW_COLS} FROM listings WHERE listing_key = ?`),
  setR2: db.prepare('UPDATE listings SET photos_r2 = ? WHERE listing_key = ?'),
  storeGet: db.prepare('SELECT media_id, url FROM photo_store WHERE listing_key = ?'),
  storePut: db.prepare('INSERT OR REPLACE INTO photo_store (listing_key, media_id, url) VALUES (?, ?, ?)'),
  statusPut: db.prepare('INSERT OR REPLACE INTO photo_status (listing_key, total, stored, hero, need12, need_all, rank, listed, modified) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'),
  statusDel: db.prepare('DELETE FROM photo_status WHERE listing_key = ?'),
  flagGet: db.prepare('SELECT 1 FROM migration_flags WHERE name = ?'),
  flagPut: db.prepare('INSERT OR IGNORE INTO migration_flags (name) VALUES (?)'),
};

const parseList = s => { try { const v = JSON.parse(s); return Array.isArray(v) ? v : []; } catch { return []; } };

// Photo URLs in display order. Must match mapListing() in mlsSync.js.
function mediaUrls(media) {
  return (media || [])
    .filter(m => m.MediaCategory === 'Photo' || !m.MediaCategory)
    .sort((a, b) => {
      if (a.PreferredPhotoYN && !b.PreferredPhotoYN) return -1;
      if (!a.PreferredPhotoYN && b.PreferredPhotoYN) return 1;
      return (a.Order || 0) - (b.Order || 0);
    })
    .map(m => m.MediaURL).filter(Boolean);
}
// ".../id=6a5f.../images/ACT7011149/c6b18825-....jpeg" -> "c6b18825-...". The id
// stays the same for the life of the photo; everything else in the URL rotates.
function mediaId(url) {
  const m = /\/([^/&?]+)\.\w{3,4}$/.exec(String(url || ''));
  return m ? m[1] : null;
}

// Who gets finished first: homes over $1M (their pages are in Google's index),
// then metro homes for sale, then everything else.
const METRO = new Set(['Travis', 'Williamson', 'Hays', 'Bastrop', 'Caldwell']);
function writeStatus(row, total, stored) {
  if (!row || row.standard_status !== 'Active' || !row.mlg_can_view || !total) {
    if (row) q.statusDel.run(row.listing_key);
    return;
  }
  let n = 0, n12 = 0;
  for (let i = 0; i < total; i++) if (stored[i]) { n++; if (i < GALLERY_FIRST) n12++; }
  const sale = !/lease/i.test(row.property_type || '');
  const rank = sale && row.list_price >= 1e6 ? 0 : sale && METRO.has(row.county) ? 1 : 2;
  q.statusPut.run(row.listing_key, total, n, stored[0] ? 1 : 0,
    n12 < Math.min(total, GALLERY_FIRST) ? 1 : 0, n < total ? 1 : 0,
    rank, row.listing_contract_date, row.modification_timestamp);
}

// ── fresh links ──────────────────────────────────────────────────────

const links = new Map();   // listingKey -> { urls, at }
function seedLinks(listingKey, urls, at = Date.now()) {
  if (!urls.length) return;
  links.delete(listingKey);
  links.set(listingKey, { urls, at });
  while (links.size > 2000) links.delete(links.keys().next().value);
}
function freshLinks(listingKey) {
  const l = links.get(listingKey);
  if (!l) return null;
  if (Date.now() - l.at > URL_TTL_MS) { links.delete(listingKey); return null; }
  return l.urls;
}

class Blocked extends Error {}

async function fetchLinks(listingKeys) {
  const ids = new Map();   // MLS number -> listing key. The API cannot filter on ListingKey.
  for (const k of listingKeys) { const r = q.row.get(k); if (r && r.listing_id) ids.set(r.listing_id, k); }
  const missing = listingKeys.filter(k => ![...ids.values()].includes(k));
  if (ids.size) {
    const or = [...ids.keys()].map(id => `ListingId eq '${id}'`).join(' or ');
    const url = `${API}?$filter=${encodeURIComponent(`OriginatingSystemName eq '${SYSTEM}' and (${or})`)}&$expand=Media&$select=ListingKey,ListingId&$top=${ids.size}`;
    const asked = Date.now();
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${process.env.MLSGRID_ACCESS_TOKEN}`, 'Accept-Encoding': 'gzip' },
      timeout: 30000,
    });
    if (res.status === 429) { T.recordRateLimit(); throw new Blocked('MLS GRID refused the token (429)'); }
    if (!res.ok) throw new Error(`MLS GRID API ${res.status}`);
    const got = new Set();
    for (const rec of (await res.json()).value || []) {
      const k = ids.get(rec.ListingId);
      if (!k) continue;
      const urls = mediaUrls(rec.Media);
      if (urls.length) { seedLinks(k, urls, asked); got.add(k); repoint(k, urls); }
    }
    for (const k of ids.values()) if (!got.has(k)) missing.push(k);
  }
  return missing;
}

// Bring photos_r2 in line with the current gallery using photos already stored.
// Returns the stored list. Positions stored before photo ids were tracked are
// left alone: the sync clears them when the gallery changes.
function repoint(listingKey, urls) {
  const row = q.row.get(listingKey);
  if (!row) return [];
  const before = parseList(row.photos_r2);
  const have = new Map(q.storeGet.all(listingKey).map(r => [r.media_id, r.url]));
  const after = urls.map((u, i) => have.get(mediaId(u)) || before[i] || null);
  const json = JSON.stringify(after);
  if (json !== row.photos_r2 && after.some(Boolean)) q.setR2.run(json, listingKey);
  writeStatus(row, after.length, after);
  return after;
}

// ── queue ────────────────────────────────────────────────────────────

const jobs = new Map();       // "key/idx" -> job
const queues = Object.values(PRIO).map(() => new Set());
const skipUntil = new Map();  // "key/idx" -> time before which another try is pointless
const stats = { visitor: [], errors: [] };   // recent outcomes, for the health check
let inFlight = 0, pumping = false;

const note = (arr, v) => { arr.push({ t: Date.now(), v }); if (arr.length > 5000) arr.splice(0, 1000); };

function enqueue(listingKey, idx, prio) {
  const id = `${listingKey}/${idx}`;
  if ((skipUntil.get(id) || 0) > Date.now()) return null;
  let job = jobs.get(id);
  if (job) {
    if (!job.started && prio < job.prio) { queues[job.prio].delete(job); job.prio = prio; queues[prio].add(job); }
    return job;
  }
  job = { id, listingKey, idx, prio, started: false };
  job.done = new Promise(resolve => { job.resolve = resolve; });
  jobs.set(id, job);
  queues[prio].add(job);
  pump();
  return job;
}
function finish(job, result) {
  queues[job.prio].delete(job);
  jobs.delete(job.id);
  job.resolve(result);
}
function peek() { for (const s of queues) if (s.size) return s.values().next().value; return null; }
const ahead = prio => queues.slice(0, prio + 1).reduce((n, s) => n + s.size, 0) + inFlight;

function dropAll(reason, fromPrio = 0) {
  for (let p = fromPrio; p < queues.length; p++) for (const j of [...queues[p]]) finish(j, { error: reason });
}

async function pump() {
  if (pumping) return;
  pumping = true;
  try {
    while (peek()) {
      if (T.isRecentlyRateLimited()) { dropAll('blocked'); break; }
      if (T.isOverHourlyCap()) { dropAll('busy'); break; }
      if (T.isOverBackfillCap()) { dropAll('busy', PRIO.REST_OF_VIEWED); if (!peek()) break; }
      if (inFlight >= MAX_IN_FLIGHT) { await new Promise(r => setTimeout(r, 50)); continue; }

      await T.throttle();
      const job = peek();                       // choose AFTER the wait: a visitor may have arrived
      if (!job) break;

      if (!freshLinks(job.listingKey)) {
        // This turn goes to one API call covering the next few listings in line.
        const keys = new Set();
        for (const s of queues) for (const j of s) {
          if (keys.size >= LISTINGS_PER_API_CALL) break;
          if (!freshLinks(j.listingKey)) keys.add(j.listingKey);
        }
        try {
          const missing = await fetchLinks([...keys]);
          for (const s of queues) for (const j of [...s]) if (missing.includes(j.listingKey)) {
            skipUntil.set(j.id, Date.now() + 6 * 3600 * 1000);
            finish(j, { error: 'gone' });
          }
        } catch (e) {
          note(stats.errors, e.message);
          if (e instanceof Blocked) { dropAll('blocked'); break; }
          for (const s of queues) for (const j of [...s]) if (keys.has(j.listingKey)) finish(j, { error: 'api' });
        }
        continue;
      }

      job.started = true;
      queues[job.prio].delete(job);
      inFlight++;
      copy(job).then(r => finish(job, r), e => { note(stats.errors, e.message); finish(job, { error: 'failed' }); })
        .finally(() => { inFlight--; });
    }
  } catch (e) {
    console.error('[PHOTOS] worker error:', e.message);
  } finally {
    pumping = false;
  }
  if (skipUntil.size > 20000) for (const [k, t] of skipUntil) if (t < Date.now()) skipUntil.delete(k);
}

let refusedInARow = 0;
async function copy(job) {
  const { listingKey, idx, id } = job;
  const urls = freshLinks(listingKey);
  const url = urls && urls[idx];
  if (!url) { skipUntil.set(id, Date.now() + 6 * 3600 * 1000); return { error: 'gone' }; }

  // Already stored under another position (gallery was reordered)?
  const known = repoint(listingKey, urls)[idx];
  if (known) return { url: known };

  const res = await fetch(url, { timeout: DOWNLOAD_TIMEOUT_MS });
  if (res.status === 429) {
    // Normally "this photo was already downloaded this hour". Several different
    // photos refused in a row means the token is suspended after all.
    skipUntil.set(id, Date.now() + 65 * 60 * 1000);
    if (++refusedInARow >= 5) { refusedInARow = 0; T.recordRateLimit(); }
    return { error: 'refused' };
  }
  refusedInARow = 0;
  if (!res.ok) { links.delete(listingKey); skipUntil.set(id, Date.now() + 30 * 60 * 1000); return { error: `http ${res.status}` }; }
  const type = res.headers.get('content-type') || 'image/jpeg';
  const buffer = await res.buffer();
  if (!buffer.length || !/^image\//.test(type)) { skipUntil.set(id, Date.now() + 65 * 60 * 1000); return { error: 'not an image' }; }

  // The photo cannot be downloaded again for an hour, so try hard to keep it.
  const mid = mediaId(url);
  for (let attempt = 1; ; attempt++) {
    try {
      const stored = await r2.uploadPhoto(listingKey, idx, buffer, type, mid);
      if (!stored) return { buffer, type };           // storage switched off (local development)
      if (mid) q.storePut.run(listingKey, mid, stored);
      const row = q.row.get(listingKey);
      if (row) writeStatus(row, urls.length, parseList(row.photos_r2));
      return { url: stored };
    } catch (e) {
      if (attempt >= 3) {
        note(stats.errors, 'storage: ' + e.message);
        skipUntil.set(id, Date.now() + 65 * 60 * 1000);
        return { buffer, type };
      }
      await new Promise(r => setTimeout(r, 500 * attempt));
    }
  }
}

// ── callers ──────────────────────────────────────────────────────────

// A visitor needs this photo and it is not stored yet. Waits up to maxWaitMs.
// Resolves { url } | { buffer, type } | { error }. error 'pending' means it is
// on its way: ask again in a few seconds.
async function request(listingKey, idx, maxWaitMs = 9000) {
  const out = await (async () => {
    if (T.isRecentlyRateLimited()) return { error: 'blocked' };
    if (queues[0].size + queues[1].size >= MAX_VISITOR_QUEUE) return { error: 'pending' };
    const prio = idx === 0 ? PRIO.VISITOR_HERO : PRIO.VISITOR;
    const job = enqueue(listingKey, idx, prio);
    if (!job) return { error: 'unavailable' };
    if (idx > 0 && r2.isEnabled()) {
      // Somebody opened this listing: bring in the rest of the gallery too.
      const row = q.row.get(listingKey);
      const total = row ? parseList(row.photos).length : 0, have = row ? parseList(row.photos_r2) : [];
      for (let i = 1; i < Math.min(total, 60); i++) if (!have[i]) enqueue(listingKey, i, PRIO.REST_OF_VIEWED);
    }
    if (!job.started && ahead(prio) * T.MIN_DELAY_MS > maxWaitMs * 2) return { error: 'pending' };
    let timer;
    const late = new Promise(r => { timer = setTimeout(() => r({ error: 'pending' }), maxWaitMs); });
    const r = await Promise.race([job.done, late]);
    clearTimeout(timer);
    return r;
  })();
  note(stats.visitor, out.error || 'ok');
  return out;
}

// Called by the MLS sync for every visible listing it just wrote. The sync
// response carries fresh links, so the first photo costs no extra API call.
function onSynced(listing) {
  if (listing.standard_status !== 'Active' || !listing.mlg_can_view) { q.statusDel.run(listing.listing_key); return; }
  const urls = parseList(listing.photos);
  if (!urls.length) return;
  seedLinks(listing.listing_key, urls);
  if (!repoint(listing.listing_key, urls)[0] && r2.isEnabled()) enqueue(listing.listing_key, 0, PRIO.NEW_HERO);
}

// Build photo_status once for listings that predate it. Small steps: each row
// means reading past ~30KB of raw MLS data.
const STATUS_FLAG = 'photo_status_built_v1';
const STEP = 100;
let building = false;
function buildStatus() {
  if (building || q.flagGet.get(STATUS_FLAG)) return;
  building = true;
  const max = db.prepare('SELECT MAX(rowid) AS m FROM listings').get().m || 0;
  const pick = db.prepare(`SELECT ${ROW_COLS} FROM listings
    WHERE rowid > ? AND rowid <= ? AND standard_status = 'Active' AND mlg_can_view = 1`);
  const put = db.transaction(rows => { for (const r of rows) writeStatus(r, parseList(r.photos).length, parseList(r.photos_r2)); });
  let at = 0, n = 0;
  const step = () => {
    try {
      const rows = pick.all(at, at + STEP);
      put(rows); n += rows.length; at += STEP;
      if (at < max) return setTimeout(step, 60);
      q.flagPut.run(STATUS_FLAG);
      console.log(`[PHOTOS] status table built for ${n} active listings`);
    } catch (e) { console.error('[PHOTOS] status build failed:', e.message); }
    building = false;
  };
  step();
}

// Sibling sites sync from the same token at these times (UTC). Background work
// stays out of their way; visitors are still served.
const SIBLING_WINDOWS = [[11 * 60, 12 * 60], [13 * 60 + 15, 13 * 60 + 45], [23 * 60, 23 * 60 + 45]];
function siblingWindow(d = new Date()) {
  const m = d.getUTCHours() * 60 + d.getUTCMinutes();
  return SIBLING_WINDOWS.some(([a, b]) => m >= a && m < b);
}

const pickHero = db.prepare('SELECT listing_key AS k FROM photo_status WHERE hero = 0 ORDER BY rank, modified DESC LIMIT 300');
const pickFirst12 = db.prepare('SELECT listing_key AS k, total FROM photo_status WHERE need12 = 1 ORDER BY rank, listed DESC LIMIT 60');
const pickAll = db.prepare('SELECT listing_key AS k, total FROM photo_status WHERE need_all = 1 ORDER BY rank, listed DESC LIMIT 60');

// Runs every few minutes. Tops the queue up; the worker does the pacing.
function backfill() {
  buildStatus();
  if (!r2.isEnabled()) return 'storage off';
  if (T.isRecentlyRateLimited()) return 'blocked';
  if (siblingWindow()) return 'sibling window';
  if (T.isOverBackfillCap()) return 'hourly budget used';
  if (queues[PRIO.BACKFILL].size > 100) return 'queue full';
  let added = 0;
  const add = (k, i) => { if (enqueue(k, i, PRIO.BACKFILL)) added++; };
  for (const r of pickHero.all()) add(r.k, 0);
  if (added < 100) {
    let rows = pickFirst12.all(), limit = GALLERY_FIRST;
    if (!rows.length) { rows = pickAll.all(); limit = 100; }
    for (const r of rows) {
      if (added >= 400) break;
      const row = q.row.get(r.k);
      if (!row || row.standard_status !== 'Active' || !row.mlg_can_view) { q.statusDel.run(r.k); continue; }
      const have = parseList(row.photos_r2);
      for (let i = 0; i < Math.min(r.total, limit); i++) if (!have[i]) add(r.k, i);
    }
  }
  return `queued ${added}`;
}

function report() {
  const c = db.prepare(`SELECT COUNT(*) AS listings, SUM(hero) AS hero, SUM(1 - need12) AS gallery,
    SUM(1 - need_all) AS complete, SUM(total) AS photos, SUM(stored) AS stored FROM photo_status`).get();
  const floor = Date.now() - 3600 * 1000, visitor = {}, errors = {};
  for (const e of stats.visitor) if (e.t > floor) visitor[e.v] = (visitor[e.v] || 0) + 1;
  for (const e of stats.errors) if (e.t > floor) errors[e.v] = (errors[e.v] || 0) + 1;
  return {
    coverage: c, statusBuilt: !!q.flagGet.get(STATUS_FLAG),
    queue: queues.map(s => s.size), inFlight,
    mlsCallsLastHour: T.getMlsCallCount(), blocked: T.isRecentlyRateLimited(), blocksLast24h: T.rateLimitsSince(86400000),
    visitorLastHour: visitor, errorsLastHour: errors,
  };
}

module.exports = { request, onSynced, backfill, report, mediaUrls, mediaId, siblingWindow };
