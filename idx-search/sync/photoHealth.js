// Watches what visitors actually see and emails the site owner when it breaks.
//
// On 2026-12-14 most photos on the site had been missing for days and nobody
// was told: the old progress email was switched off, and it counted empty
// slots as stored photos, so it would have reported everything complete.
//
// Every 15 minutes this looks at photos, the MLS connection and the listing
// sync. A problem has to show up on two checks in a row before an email goes
// out (one bad check is usually a blip). It repeats every 6 hours while the
// problem lasts, and sends one email when it clears.

const fetch = require('node-fetch');
const db = require('../db/database');
const T = require('./throttle');
const photoMirror = require('./photoMirror');

db.exec(`CREATE TABLE IF NOT EXISTS site_alerts (
  kind TEXT PRIMARY KEY, strikes INTEGER NOT NULL DEFAULT 0, since INTEGER, last_sent INTEGER
)`);
const getAlert = db.prepare('SELECT * FROM site_alerts WHERE kind = ?');
const putAlert = db.prepare(`INSERT INTO site_alerts (kind, strikes, since, last_sent) VALUES (?, ?, ?, ?)
  ON CONFLICT(kind) DO UPDATE SET strikes = excluded.strikes, since = excluded.since, last_sent = excluded.last_sent`);

const KINDS = ['card-photos', 'visitor-photos', 'mls-blocked', 'sync-stale', 'storage-down'];
const REPEAT_MS = 6 * 3600 * 1000;
const STRIKES = 2;
const bootedAt = Date.now();

const newest = db.prepare(`
  SELECT listing_key AS k, hero FROM photo_status
  WHERE modified > ? AND modified < ? ORDER BY modified DESC LIMIT 60`);
const place = db.prepare('SELECT unparsed_address AS address, city FROM listings WHERE listing_key = ?');
const someStored = db.prepare('SELECT url FROM photo_store WHERE listing_key >= ? LIMIT 3');

// Each entry: { kind, title, detail }, written for the site owner to read.
async function findProblems() {
  const problems = [];
  const iso = ms => new Date(Date.now() - ms).toISOString();
  const rep = photoMirror.report();

  // 1. First photo on recently updated listings: what the top of /search shows.
  // The sync runs every 30 minutes, so a listing gets 90 to have its photo.
  const rows = newest.all(iso(72 * 3600 * 1000), iso(90 * 60 * 1000));
  const bare = rows.filter(r => !r.hero);
  if (rep.statusBuilt && rows.length >= 20 && bare.length / rows.length > 0.15) {
    problems.push({
      kind: 'card-photos', title: 'New listings are showing without photos',
      detail: `${bare.length} of the ${rows.length} most recently updated listings have no photo on the search page. Examples: ${bare.slice(0, 3).map(r => { const l = place.get(r.k) || {}; return [l.address, l.city].filter(Boolean).join(', '); }).join('; ')}.`,
    });
  }

  // 2. Photos visitors asked for in the last hour and did not get.
  const v = rep.visitorLastHour;
  const total = Object.values(v).reduce((a, b) => a + b, 0);
  const failed = total - (v.ok || 0) - (v.pending || 0);
  if (total >= 20 && failed >= 10 && failed / total > 0.3) {
    problems.push({
      kind: 'visitor-photos', title: 'Visitors are getting missing photos',
      detail: `${failed} of the ${total} photos that visitors were first to open in the last hour did not load.`,
    });
  }

  // 3. MLS Grid has shut off the account.
  if (rep.blocked || T.rateLimitsSince(60 * 60 * 1000) >= 3) {
    problems.push({
      kind: 'mls-blocked', title: 'MLS Grid is refusing our requests',
      detail: 'MLS Grid is turning away requests because the shared account went over its limit. New listings and new photos will not come in until it lifts the block, usually within an hour. All the sites share this account, so an update on one of the other sites can cause it.',
    });
  }

  // 4. Listings have stopped updating.
  const newestRow = db.prepare('SELECT MAX(modification_timestamp) AS m FROM listings').get();
  const hours = newestRow && newestRow.m ? (Date.now() - Date.parse(newestRow.m)) / 3600000 : 999;
  const s = db.prepare('SELECT last_sync_at FROM sync_state WHERE id = 1').get();
  const last = s && s.last_sync_at ? Date.parse(String(s.last_sync_at).replace(' ', 'T') + 'Z') : 0;
  const syncHours = last ? (Date.now() - last) / 3600000 : 999;
  if (syncHours > 2 || hours > 12) {
    problems.push({
      kind: 'sync-stale', title: 'Listings have stopped updating',
      detail: `The last MLS update came in ${Math.round(syncHours > 2 ? syncHours : hours)} hours ago. It normally runs every 30 minutes.`,
    });
  }

  // 5. Stored photos must really open from the photo storage.
  const sample = someStored.all(`ACT2${Math.floor(Math.random() * 6)}`);
  if (sample.length === 3) {
    const ok = await Promise.all(sample.map(r => fetch(r.url, { method: 'HEAD', timeout: 10000 }).then(x => x.ok, () => false)));
    if (ok.filter(Boolean).length <= 1) {
      problems.push({
        kind: 'storage-down', title: 'Photo storage is not responding',
        detail: 'Photos that are already saved are not opening from Cloudflare storage. Most photos on the site are affected.',
      });
    }
  }
  return problems;
}

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
async function notifyOwner(subject, blocks) {
  const to = process.env.ADMIN_EMAIL || process.env.EMAIL_FROM || process.env.EMAIL_USER;
  if (!to) throw new Error('no owner address configured');
  const { sendMail } = require('../services/mailer');
  await sendMail({
    to, subject,
    text: blocks.map(b => `${b.title}\n${b.detail}`).join('\n\n') + '\n\nCheck the site: https://austintxhomes.co/search',
    html: `<div style="font-family:-apple-system,'Segoe UI',sans-serif;max-width:560px;color:#1a1918;font-size:15px;line-height:1.6">
${blocks.map(b => `<h2 style="font-size:18px;margin:0 0 6px">${esc(b.title)}</h2><p style="margin:0 0 20px">${esc(b.detail)}</p>`).join('')}
<p style="margin:0"><a href="https://austintxhomes.co/search">Check the search page</a></p></div>`,
  });
}

async function check() {
  const problems = await findProblems();
  const now = Date.now();
  const bad = new Map(problems.map(p => [p.kind, p]));
  const send = [];
  let cleared = false;
  for (const kind of KINDS) {
    const a = getAlert.get(kind) || { strikes: 0, since: null, last_sent: null };
    if (bad.has(kind)) {
      const strikes = a.strikes + 1, since = a.since || now;
      if (strikes >= STRIKES && (!a.last_sent || now - a.last_sent > REPEAT_MS)) send.push({ ...bad.get(kind), since });
      putAlert.run(kind, strikes, since, a.last_sent);
    } else if (a.strikes || a.last_sent) {
      if (a.last_sent) cleared = true;
      putAlert.run(kind, 0, null, null);
    }
  }
  if (send.length) {
    console.warn('[HEALTH] alerting:', send.map(p => p.kind).join(', '));
    await notifyOwner(`Problem on austintxhomes.co: ${send[0].title}`, send.map(p => ({
      title: p.title,
      detail: `${p.detail} First seen ${new Date(p.since).toLocaleString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}.`,
    })));
    // Recorded only after the send worked, so a mail failure is retried next time.
    for (const p of send) { const a = getAlert.get(p.kind); putAlert.run(p.kind, a.strikes, a.since, now); }
  }
  if (cleared && !problems.length) {
    await notifyOwner('Fixed: austintxhomes.co is back to normal', [{ title: 'The problem has cleared', detail: 'Photos and listing updates are working normally again.' }]);
  }
  return problems;
}

// One email the first time this runs in production, so it is known to arrive.
const FLAG = 'photo_alerts_announced';
async function announceOnce() {
  if (db.prepare('SELECT 1 FROM migration_flags WHERE name = ?').get(FLAG)) return;
  await notifyOwner('Photo alerts are now on for austintxhomes.co', [{
    title: 'Photo alerts are on',
    detail: 'You will get an email like this one if listings show up without photos, visitors cannot load photos, MLS Grid blocks the account, listings stop updating, or photo storage goes down. The site checks every 15 minutes and emails you again when the problem is fixed.',
  }]);
  db.prepare('INSERT OR IGNORE INTO migration_flags (name) VALUES (?)').run(FLAG);
}

let running = false;
async function tick() {
  if (running || Date.now() - bootedAt < 10 * 60 * 1000) return;
  running = true;
  try { await announceOnce(); await check(); }
  catch (e) { console.error('[HEALTH] check failed:', e.message); }
  finally { running = false; }
}

module.exports = { tick, check, findProblems, announceOnce };
