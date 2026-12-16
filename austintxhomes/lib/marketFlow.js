'use strict';

/**
 * Where listings go when they leave the market, week by week.
 *
 * "Active inventory fell" can mean homes sold or sellers gave up, and those are
 * opposite signals. This counts both from the ACTRIS feed: new listings,
 * closings, and homes that left WITHOUT selling (withdrawn, expired, or put on
 * hold by the seller). MLS GRID stops sending off-market listings after about a
 * week, so the running record in our own listings table is the only history.
 *
 * Counts only. No closed prices (CLAUDE.md s13).
 */

const listingDb = require('../../idx-search/db/database');
const ssrInject = require('./ssrInject');

const TYPES = ['Single Family Residence', 'Condominium', 'Townhouse', 'Duplex', 'Manufactured Home'];
const UNSOLD = ['Withdrawn', 'Expired', 'Hold', 'Canceled'];
const TTL_MS = 6 * 3600 * 1000;
const cache = new Map();

const median = a => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const ph = a => a.map(() => '?').join(',');

/** Weekly counts since `since` (YYYY-MM-DD). Weeks start Monday. area: 'austin' | 'metro'. */
function flow(area = 'austin', since = '2026-11-09') {
  const key = area + since, hit = cache.get(key);
  if (hit && Date.now() - hit.t < TTL_MS) return hit.v;
  const cities = area === 'metro' ? ssrInject.AUSTIN_METRO_CITIES : ['Austin'];
  const rows = listingDb.prepare(`
    SELECT standard_status AS s, list_price AS p, listing_contract_date AS listed, close_date AS closed,
           modification_timestamp AS m, original_list_price AS o
    FROM listings
    WHERE modification_timestamp >= ? AND standard_status IN ('Closed', ${ph(UNSOLD)})
      AND property_type = 'Residential' AND property_sub_type IN (${ph(TYPES)})
      AND city IN (${ph(cities)}) AND list_price >= 75000`).all(since, ...UNSOLD, ...TYPES, ...cities);
  const added = listingDb.prepare(`
    SELECT listing_contract_date AS listed, COUNT(*) AS n FROM listings
    WHERE listing_contract_date >= ? AND property_type = 'Residential' AND property_sub_type IN (${ph(TYPES)})
      AND city IN (${ph(cities)}) AND list_price >= 75000 GROUP BY 1`).all(since, ...TYPES, ...cities);
  const monday = iso => { const d = new Date(String(iso).slice(0, 10) + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10); };
  const weeks = {};
  const wk = iso => (weeks[monday(iso)] = weeks[monday(iso)] || { week: monday(iso), listed: 0, closed: 0, unsold: 0, withdrawn: 0, expired: 0, hold: 0 });
  const left = [];
  for (const r of rows) {
    if (r.s === 'Closed') { if (r.closed && r.closed.slice(0, 10) >= since) wk(r.closed).closed++; continue; }
    const w = wk(r.m); w.unsold++;
    if (r.s === 'Withdrawn' || r.s === 'Canceled') w.withdrawn++; else if (r.s === 'Expired') w.expired++; else w.hold++;
    left.push(r);
  }
  for (const r of added) wk(r.listed).listed += r.n;
  const v = {
    area, since, asOf: new Date().toISOString(),
    weeks: Object.values(weeks).filter(w => w.week >= monday(since)).sort((a, b) => a.week.localeCompare(b.week)),
    totals: {
      listed: added.reduce((n, r) => n + r.n, 0),
      closed: rows.filter(r => r.s === 'Closed' && r.closed && r.closed.slice(0, 10) >= since).length,
      unsold: left.length,
      unsoldMedianDays: median(left.filter(r => r.listed).map(r => (Date.parse(r.m) - Date.parse(r.listed)) / 864e5).map(Math.round)),
      unsoldHadCutPct: left.length ? Math.round(1000 * left.filter(r => r.o > r.p).length / left.length) / 10 : null,
    },
  };
  cache.set(key, { t: Date.now(), v });
  return v;
}

module.exports = { flow };
