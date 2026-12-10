// Local dev server for austintxhomes pages
// Serves static files from /public and all idx-search routes (merged — no proxy)
const http = require('http');
const path = require('path');
const fs = require('fs');
const PORT = process.env.PORT || 3002;

// ── Phase 1: Open port IMMEDIATELY ──────────────────────────────────
// Replit kills the process if the port isn't open within 60 seconds.
// Heavy modules (WASM SQLite, templates, etc.) take 30+ seconds to load,
// so we open a bare HTTP server first and swap Express in once ready.
let _expressApp = null;
// Stall monitor loads first so it sees boot stalls and every request.
const loopMonitor = require('./lib/loopMonitor');
const _server = http.createServer((req, res) => {
  loopMonitor.trackRequest(req, res);
  if (_expressApp) return _expressApp(req, res);
  res.writeHead(503, { 'Content-Type': 'text/html', 'Retry-After': '5' });
  res.end('<!DOCTYPE html><html><head><meta http-equiv="refresh" content="3"><style>body{font-family:Inter,sans-serif;text-align:center;padding:80px;color:#1a1918}h2{color:#b8935a}</style></head><body><h2>Loading Austin TX Homes...</h2><p>The server is starting up. This page will refresh automatically.</p></body></html>');
});
_server.listen(PORT, () => {
  console.log(`[server] Port ${PORT} open — loading application...`);
});

// ── Phase 2: Load heavy modules ─────────────────────────────────────
const express = require('express');
const compression = require('compression');

// Load email credentials from idx-search .env if present
try {
  const envPath = path.join(__dirname, '../idx-search/.env');
  if (fs.existsSync(envPath)) {
    const lines = fs.readFileSync(envPath, 'utf8').split('\n');
    lines.forEach(line => {
      const m = line.match(/^([A-Z_]+)=(.+)$/);
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim();
    });
  }
} catch (_) {}

// Prevent unhandled errors from crashing the server
process.on('uncaughtException', (err) => {
  console.error('[MAIN] Uncaught exception:', err.message);
  // Exit immediately on port conflicts so the process manager can restart cleanly
  if (err.code === 'EADDRINUSE') {
    console.error('[MAIN] Port in use — exiting for clean restart');
    process.exit(1);
  }
});
process.on('unhandledRejection', (reason) => {
  console.error('[MAIN] Unhandled promise rejection (server kept alive):', reason);
});

const app = express();

// Event-loop stall monitor (see lib/loopMonitor.js). No log text or query strings.
app.get('/api/health/loop', (_req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json(loopMonitor.report());
});
const IDX_SERVER = `http://localhost:${PORT}`; // self-reference for internal HTTP calls
const IDX_PUBLIC = path.join(__dirname, '../idx-search/public');

// MLS sync + alert engine (merged — now runs in this process)
const {
  syncListings, refreshPhotos, syncClosedLeases, syncClosedSales,
  syncInvisibleActive, syncClosedResidential, backfillStoriesFromLevels,
} = require('../idx-search/sync/mlsSync');
const { runAlertJob, runFavoritePriceDropJob } = require('../idx-search/services/alertJob');
const r2Service = require('../idx-search/services/r2');
// Ensure idx-search photo cache directory exists.
// PHOTO_CACHE_DIR can be overridden by env so Render can point it at the
// persistent disk mount. Falls back to in-repo path for Replit / local dev.
const PHOTO_CACHE_DIR = process.env.PHOTO_CACHE_DIR || path.join(__dirname, '../idx-search/cache/photos');
fs.mkdirSync(PHOTO_CACHE_DIR, { recursive: true });

// Neighborhood page system
// Proxy-wrapped so hot-pushed updates to data/neighborhoods.js take effect on the
// next request without a Replit Publish — same pattern as the template thunks.
// Without this, the captured const holds the boot-time data forever.
const neighborhoods = new Proxy({}, {
  get: (_, k) => require('./data/neighborhoods')[k],
  has: (_, k) => k in require('./data/neighborhoods'),
  ownKeys: () => Reflect.ownKeys(require('./data/neighborhoods')),
  getOwnPropertyDescriptor: (_, k) => Object.getOwnPropertyDescriptor(require('./data/neighborhoods'), k)
});
// Wrap template requires in thunks so hot-push.sh's cache-bust takes effect on
// the next request without restarting Node. require() has its own cache so this
// is essentially free when the underlying module hasn't changed.
const renderNeighborhoodPage = (...a) => require('./templates/neighborhood')(...a);

// Round Rock topical web — separate data + templates for /round-rock/*
const roundRockNeighborhoods = require('./data/round-rock-neighborhoods');
const roundRockTemplates = new Proxy({}, { get: (_, k) => require('./templates/round-rock')[k] });

// Blog system
const renderBlogPost = (...a) => require('./templates/blog-post')(...a);
const renderBlogIndex = (...a) => require('./templates/blog-index')(...a);
let blogPosts = require('./data/blog-posts');

// The old generated weekly blog reports (data/weekly-reports.json +
// scripts/generate-weekly-report.js) were retired 2026-11-12: they published
// capped samples as totals ("1,000 active", "0 days on market"), closed-price
// figures, and outside numbers, and their writer and reader used different
// files, so new posts vanished on every restart. Replaced by the Austin Market
// Pulse (lib/marketPulse.js); the old /blog/austin-market-report-* URLs 301 to it.
const allBlogPosts = () => blogPosts;
const marketPulse = require('./lib/marketPulse');

// Luxury listing page system (programmatic SEO for $1M+ properties)
const renderListingPage = (...a) => require('./templates/listing').renderListingPage(...a);
const enrichListing = (...a) => require('./templates/listing').enrichListing(...a);
const slugifyAddress = (...a) => require('./templates/listing').slugifyAddress(...a);
const listingDb = require('../idx-search/db/database');

// Deal Radar engine + alert system
const dealEngine  = require('./lib/dealRadar/dealEngine');
const alertEngine = require('./lib/dealRadar/alertEngine');
const ADMIN_KEY   = process.env.DEAL_RADAR_ADMIN_KEY || 'austin-admin-2026';
app.use(compression());
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));

// westlakehomesatx.com is a separate Westlake/Eanes ISD site served from this
// same process and DB. It answers its own hosts and lets only /api/* through.
// The westlake/ module is intentionally not committed to git; on deploy targets
// that don't have it (Render), skip mounting rather than crashing on startup.
try {
  app.use(require('./westlake').hostRouter);
} catch (err) {
  if (err && err.code === 'MODULE_NOT_FOUND') {
    console.warn('[server] westlake module not present; skipping westlakehomesatx.com host router');
  } else {
    throw err;
  }
}

// Redirect non-canonical hostnames (e.g. replit.app subdomains) to the real
// domain. Allowlist: canonical austintxhomes.co, localhost/127.* for dev,
// and *.onrender.com so we can test the Render deploy before DNS cutover
// (after cutover this stays useful as a staging/backup URL).
app.use((req, res, next) => {
  const host = req.hostname;
  const allowed = !host
    || req.isWestlake
    || host === 'austintxhomes.co'
    || host === 'localhost'
    || host.startsWith('127.')
    || host.endsWith('.onrender.com');
  if (!allowed) {
    return res.redirect(301, `https://austintxhomes.co${req.originalUrl}`);
  }
  next();
});

// Edge-cache HTML pages at Cloudflare so visitors and Googlebot don't notice
// origin sync windows. Browser caches 60s, CF caches 10min, serves
// stale-while-revalidate for 24h. Excludes API, admin, account, search, listing
// detail, and the CMS edit interface — all of which need live data per request.
const UNCACHED_PREFIXES = ['/api', '/admin', '/account', '/search', '/property', '/edit'];
app.use((req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  for (const p of UNCACHED_PREFIXES) {
    if (req.path === p || req.path.startsWith(p + '/')) return next();
  }
  res.set('Cache-Control', 'public, max-age=60, s-maxage=600, stale-while-revalidate=86400');
  next();
});

// ── Live market numbers ({{live:...}} tokens) ─────────────────────────────────
// RULE: no stale numbers on undated pages. Market figures on evergreen pages are
// written as tokens and resolved here from the ACTRIS snapshot (lib/liveStats.js).
// Registered BEFORE the author-block middleware so its wrappers sit inside the
// author block's: the block (which carries its own {{asof}} token) is injected
// first, then every token in the finished page is resolved.
const liveStats = require('./lib/liveStats');
const { areaForPath } = require('./lib/liveAreas');
const { renderMarketWidget, WIDGET_MARKER } = require('./templates/market-widget');
// Start building/loading the snapshot immediately; refresh every 30 minutes.
setImmediate(() => liveStats.warm());
setInterval(() => liveStats.warm(), 30 * 60 * 1000);
setTimeout(() => liveStats.backfillSchoolDistrict(), 3 * 60 * 1000);
// One-time backfill of `stories` from MLS Levels for the search Stories
// filter. No-op once it has finished (migration_flags row).
setTimeout(() => {
  backfillStoriesFromLevels().catch(err => console.error('[STORIES-BACKFILL]', err.message));
}, 5 * 60 * 1000);

// Every neighborhood / ZIP / ISD page gets the live snapshot widget, placed
// just above the author block (or the footer script when there is no block).
function injectLiveWidget(html, reqPath) {
  if (html.includes(WIDGET_MARKER) || html.includes('id="live-market"')) return html;
  const area = areaForPath(reqPath);
  if (!area) return html;
  const widget = renderMarketWidget(area.scope, { areaName: area.name, pageUrl: 'https://austintxhomes.co' + reqPath });
  if (!widget.includes(WIDGET_MARKER)) return html; // thin sample: skip
  let at = html.indexOf(AUTHOR_BLOCK_MARKER);
  if (at === -1) at = html.indexOf('<script src="/js/footer.js"');
  if (at === -1) at = html.lastIndexOf('</body>');
  if (at === -1) return html;
  return html.slice(0, at) + widget + '\n' + html.slice(at);
}

app.use((req, res, next) => {
  const realSend = res.send.bind(res);
  res.send = function (body, ...rest) {
    if (typeof body === 'string' && req.method === 'GET' && body.length > 500 && body.includes('</body>')) {
      try { body = injectLiveWidget(body, req.path); } catch (e) { console.warn('[live-widget]', req.path, e.message); }
    }
    if (typeof body === 'string' && body.indexOf('{{') !== -1) {
      // First boot after a deploy builds the snapshot in the background (~1 min).
      // Never let the edge cache a page whose live numbers are still pending.
      if (!liveStats.isReady() && liveStats.hasLiveTokens(body)) res.set('Cache-Control', 'no-store');
      const unresolved = [];
      body = liveStats.applyLiveTokens(body, unresolved);
      if (unresolved.length) {
        console.warn('[live-tokens]', req.path, 'unresolved:', unresolved.join(' ; '));
        // Machine-checkable marker for scripts/check-live-tokens.js (prod check).
        body = body.replace('</body>', `<!-- live-unresolved: ${unresolved.length} -->\n</body>`);
      }
    }
    return realSend(body, ...rest);
  };
  const realSendFile = res.sendFile.bind(res);
  res.sendFile = function (fp, ...rest) {
    if (typeof fp === 'string' && fp.endsWith('.html')) {
      try {
        const html = fs.readFileSync(fp, 'utf8');
        if (html.indexOf('{{') !== -1 || areaForPath(req.path)) {
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          return res.send(html);
        }
      } catch { /* fall through to the real sendFile */ }
    }
    return realSendFile(fp, ...rest);
  };
  next();
});

// ── E-E-A-T author block injection ────────────────────────────────────────────
// Wraps res.sendFile so any HTML page in public/site/ gets a visible "About the
// Author" block injected before the footer script tag. Adds visible SQEG /
// E-E-A-T signals (author identity, credentials, reputation, contact, last
// updated) to every page without editing 237 individual routes.
//
// Skip conditions:
//  1. Response already includes the block sentinel (dynamic templates that
//     inject the block themselves - blog-post, listing, market pages)
//  2. URL is on the skip-list (About / Luke Allen pages already ARE the
//     author page; the apartment-form has its own trust bar)
//  3. File isn't HTML (images, favicons, etc.)
const { authorBlockHTML, AUTHOR_BLOCK_MARKER } = require('./lib/author-block');
const AUTHOR_BLOCK_SKIP = new Set([
  '/',
  '/about',
  '/luke-allen',
  '/find-my-apartment',
  '/contact',
  '/admin',
  '/account',
  '/search',
]);
// Real "last content change" dates from git (scripts/build-page-dates.js).
// File mtime is NOT used: Render resets it on every deploy, which made every
// page claim it was updated today.
let PAGE_DATES = {};
try { PAGE_DATES = require('./data/page-dates.json'); } catch { console.warn('[author-block] data/page-dates.json missing; run scripts/build-page-dates.js'); }
function injectAuthorBlock(html, lastUpdated) {
  if (typeof html !== 'string' || !html.includes('<body')) return html;
  if (html.includes(AUTHOR_BLOCK_MARKER)) return html;
  const block = authorBlockHTML({ lastUpdated: lastUpdated || null, liveData: liveStats.hasLiveTokens(html) });
  const footerAnchor = html.indexOf('<script src="/js/footer.js"');
  const bodyClose = html.lastIndexOf('</body>');
  const anchor = footerAnchor !== -1 ? footerAnchor : bodyClose;
  if (anchor !== -1) return html.slice(0, anchor) + block + '\n' + html.slice(anchor);
  return html + block;
}

app.use((req, res, next) => {
  if (AUTHOR_BLOCK_SKIP.has(req.path)) return next();

  // Wrap res.sendFile — covers the 237 direct-sendFile routes for static HTML.
  const origSendFile = res.sendFile.bind(res);
  res.sendFile = function (fp, ...rest) {
    if (typeof fp !== 'string' || !fp.endsWith('.html') || !fp.includes('/public/site/')) {
      return origSendFile(fp, ...rest);
    }
    try {
      let html = require('fs').readFileSync(fp, 'utf8');
      if (html.includes(AUTHOR_BLOCK_MARKER)) return origSendFile(fp, ...rest);
      const d = PAGE_DATES[path.basename(fp)];
      html = injectAuthorBlock(html, d ? new Date(d + 'T12:00:00-06:00') : null);
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      return res.send(html);
    } catch (e) {
      console.warn('[author-block sendFile]', fp, 'fallback:', e.message);
      return origSendFile(fp, ...rest);
    }
  };

  // Wrap res.send — covers routes that read + template HTML themselves
  // (sienna floorplans, ssrInject.renderHomepage, indexnow, etc.). Only
  // acts on full HTML strings that contain <body>; JSON, text/api, and
  // fragment responses pass through untouched.
  const origSend = res.send.bind(res);
  res.send = function (body, ...rest) {
    if (typeof body === 'string' && body.length > 500 && body.includes('<body') && !body.includes(AUTHOR_BLOCK_MARKER)) {
      try { body = injectAuthorBlock(body); } catch (e) {
        console.warn('[author-block send]', req.path, 'fallback:', e.message);
      }
    }
    return origSend(body, ...rest);
  };

  next();
});

// Start scheduled alert checks (2-hour interval, first run after 10 min warmup)
alertEngine.startScheduledChecks(dealEngine.getDeals);

const cron = require('node-cron');

// ── Cash Flow Subscribers ─────────────────────────────────────────────────────
// DATA_DIR can be overridden by env so Render persists state across deploys
// on its mounted disk. Falls back to in-repo data/ for Replit / local dev.
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const CASH_FLOW_SUBS_FILE = path.join(DATA_DIR, 'cash-flow-subscribers.json');

function loadCashFlowSubs() {
  try { return JSON.parse(fs.readFileSync(CASH_FLOW_SUBS_FILE, 'utf8')); } catch { return []; }
}
function saveCashFlowSubs(subs) {
  fs.mkdirSync(path.dirname(CASH_FLOW_SUBS_FILE), { recursive: true });
  fs.writeFileSync(CASH_FLOW_SUBS_FILE, JSON.stringify(subs, null, 2));
}

// Austin Market Pulse: weekly dated market report (lib/marketPulse.js).
// Due every Monday 9am Central; checked every 20 minutes so a restart or a
// still-loading snapshot never skips a week. Emails Luke a Google Business
// Profile blurb when a new edition publishes.
function emailTransport() {
  const nodemailer = require('nodemailer');
  return nodemailer.createTransport({
    host: process.env.EMAIL_HOST || 'smtp.gmail.com',
    port: parseInt(process.env.EMAIL_PORT || '587'),
    secure: process.env.EMAIL_SECURE === 'true',
    auth: { user: process.env.EMAIL_USER, pass: process.env.EMAIL_PASS }
  });
}
async function publishMarketPulse({ force = false, sendEmail = true } = {}) {
  const before = marketPulse.editions()[0];
  const ed = marketPulse.generate({ force });
  if (!ed) return null;
  const isNew = force || !before || before.id !== ed.id;
  if (isNew) {
    console.log(`[MarketPulse] published ${marketPulse.editionUrl(ed)}`);
    if (sendEmail && process.env.EMAIL_USER) {
      try {
        await emailTransport().sendMail({
          from: `"Austin TX Homes" <${process.env.EMAIL_USER}>`,
          to: 'Luke@austinmdg.com',
          subject: `Austin Market Pulse is live: week of ${ed.weekStart}`,
          text: `This week's Austin Market Pulse is live:\nhttps://austintxhomes.co${marketPulse.editionUrl(ed)}\n\nGoogle Business Profile post (copy and paste):\n\n${marketPulse.gbpBlurb(ed)}\n`,
        });
      } catch (e) { console.error('[MarketPulse] email failed:', e.message); }
    }
  }
  return ed;
}
function checkMarketPulse() {
  try {
    if (!liveStats.isReady() || !marketPulse.isDue()) return;
    publishMarketPulse().catch(e => console.error('[MarketPulse] publish failed:', e.message));
  } catch (e) { console.error('[MarketPulse] check failed:', e.message); }
}
setTimeout(checkMarketPulse, 4 * 60 * 1000);
setInterval(checkMarketPulse, 20 * 60 * 1000);

// Weekly new-construction cash-flow scan, emailed to Luke Monday 7:30am CST
// (13:30 UTC). Built-in-2026 homes vs closed MLS leases within half a mile,
// 25% down. Logic: idx-search/services/newBuildCashFlow.js. Same data on
// demand: GET /api/internal/deals/new-build-cashflow (internal key).
async function emailNewBuildCashFlow() {
  if (!process.env.EMAIL_USER) return;
  const { scanAndVerify } = require('../idx-search/services/newBuildCashFlow');
  const { fetchLiveMortgageRate } = require('../idx-search/routes/properties');
  const ratePct = await fetchLiveMortgageRate();
  const out = await scanAndVerify({ ratePct });
  const a = out.assumptions, t = out.totals;
  const $ = n => (n < 0 ? '-$' : '$') + Math.abs(Math.round(n)).toLocaleString();
  const esc = v => String(v == null ? '' : v).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const rows = out.cashFlowing.map(r => `
    <tr>
      <td style="padding:10px 8px;border-bottom:1px solid #eee"><a href="https://austintxhomes.co/homes/${encodeURIComponent(r.listingKey)}">${esc(r.address)}</a><br><span style="color:#777">${esc(r.city)} ${esc(r.zip)} · ${esc(r.subdivision || '')}</span></td>
      <td style="padding:10px 8px;border-bottom:1px solid #eee">${$(r.listPrice)}<br><span style="color:#777">${r.beds}bd · ${r.sqft ? r.sqft.toLocaleString() + ' sf' : ''}</span></td>
      <td style="padding:10px 8px;border-bottom:1px solid #eee">${$(r.monthly.total)}<br><span style="color:#777">P&amp;I ${$(r.monthly.principalInterest)} · tax ${$(r.monthly.tax)} · HOA ${$(r.monthly.hoa)}</span></td>
      <td style="padding:10px 8px;border-bottom:1px solid #eee">${$(r.comps.medianRent)}<br><span style="color:#777">${r.comps.count} leases, ${$(r.comps.lowRent)} to ${$(r.comps.highRent)}</span></td>
      <td style="padding:10px 8px;border-bottom:1px solid #eee;color:#2a7a2a;font-weight:600">+${$(r.marginAtMedian)}<br><span style="font-weight:400;color:${r.marginAfterInsurance >= 0 ? '#2a7a2a' : '#b23'}">after ins. ${$(r.marginAfterInsurance)}</span><br><span style="font-weight:400;color:${r.marginAtInvestorRate >= 0 ? '#2a7a2a' : '#b23'}">at ${a.investorRatePct.toFixed(2)}% ${$(r.marginAtInvestorRate)}</span></td>
    </tr>`).join('');
  const html = `<div style="font-family:sans-serif;font-size:14px;color:#222">
    <h2 style="margin:0 0 8px">${t.cashFlowing} new builds cash flow this week</h2>
    <p>Scanned ${t.newBuildsScanned.toLocaleString()} active homes built in ${a.yearBuilt}. ${t.withEnoughComps} had at least ${a.minComps} closed leases within ${a.radiusMi} mi (same bedrooms, same home type). A home passes when the median of those leases beats principal + interest + tax + HOA at ${Math.round(a.downPct * 100)}% down, ${a.termYears}-year fixed at ${a.ratePct}% (Mortgage News Daily).</p>
    <p style="color:#777;font-size:12px">Every home below was confirmed Active in the live MLS feed when this email was built${out.liveCheck && out.liveCheck.removedNotActive ? ` (${out.liveCheck.removedNotActive.length} dropped as no longer active)` : ''}. Rent = final price on closed MLS leases from the last 12 months (ACTRIS does not send a separate lease close price). Tax = upper-quartile effective rate for the ZIP from our MLS tax data, applied to the list price. "After ins." subtracts ${(a.insuranceRate * 100).toFixed(1)}% of price per year for insurance. The second line reruns the loan at an investor rate of ${a.investorRatePct.toFixed(2)}%. Vacancy, repairs and management are not included.</p>
    ${rows ? `<table style="width:100%;border-collapse:collapse;font-size:13px"><tr style="text-align:left;color:#777"><th style="padding:6px 8px">Home</th><th style="padding:6px 8px">Price</th><th style="padding:6px 8px">Monthly cost</th><th style="padding:6px 8px">Median lease</th><th style="padding:6px 8px">Margin</th></tr>${rows}</table>` : '<p>None passed this week.</p>'}
  </div>`;
  await emailTransport().sendMail({
    from: `"Austin TX Homes" <${process.env.EMAIL_USER}>`,
    to: 'Luke@austinmdg.com',
    subject: `New-build cash flow: ${t.cashFlowing} of ${t.withEnoughComps} homes pass at ${a.ratePct}%`,
    html,
  });
  console.log(`[NewBuildCF] emailed: ${t.cashFlowing} cash flowing of ${t.withEnoughComps} with comps`);
}
cron.schedule('30 13 * * 1', () => {
  emailNewBuildCashFlow().catch(e => console.error('[NewBuildCF] failed:', e.message));
});

// Daily cash flow alert — 8:30am CDT (13:30 UTC)
cron.schedule('30 13 * * *', async () => {
  const subs = loadCashFlowSubs();
  if (!subs.length) return;
  try {
    const r = await fetch(`${IDX_SERVER}/api/properties/cash-flowing`);
    const data = await r.json();
    if (!data.listings?.length) return;
    const top10 = data.listings.slice(0, 10);
    const listingsHtml = top10.map(l => `
      <tr>
        <td style="padding:12px 0;border-bottom:1px solid #eee">
          <strong>${l.unparsed_address}</strong><br>
          <span style="color:#888">$${l.list_price.toLocaleString()} · ${l.bedrooms_total}bd/${l.bathrooms_total}ba</span><br>
          Monthly mortgage: $${l.monthlyMortgage.toLocaleString()}<br>
          <span style="color:#2a7a2a;font-weight:600">Best nearby rent (${l.compCount} comps): $${l.bestNearbyRent.toLocaleString()}/mo · Cash flow: +$${l.cashFlowMargin.toLocaleString()}/mo</span>
        </td>
      </tr>`).join('');
    for (const sub of subs) {
      if (!process.env.SENDGRID_API_KEY) break;
      await fetch('https://api.sendgrid.com/v3/mail/send', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${process.env.SENDGRID_API_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to: [{ email: sub.email }],
          from: { email: process.env.EMAIL_FROM || 'Luke@austinmdg.com', name: 'Luke Allen · AustinTXHomes' },
          subject: `${data.count} Cash-Flowing Properties in Austin Today`,
          html: `<h2>Today's Cash-Flowing Austin Properties</h2>
                 <p>Properties where nearby rents exceed your estimated mortgage payment (20% down, ${data.mortgageRate}% rate).</p>
                 <table style="width:100%;font-family:sans-serif;font-size:14px">${listingsHtml}</table>
                 <p><a href="https://austintxhomes.co/cash-flowing-properties-austin">View all ${data.count} properties →</a></p>
                 <p style="font-size:11px;color:#aaa"><a href="https://austintxhomes.co/cash-flow-unsubscribe/${sub.id}">Unsubscribe</a></p>`
        })
      });
    }
    console.log(`[CashFlow] Emailed ${subs.length} subscribers (${data.count} properties)`);
  } catch (e) {
    console.error('[CashFlow] Daily email failed:', e.message);
  }
});

// MLS incremental sync every 30 minutes
cron.schedule('*/30 * * * *', () => {
  console.log('[SYNC] Scheduled incremental sync...');
  syncListings(false).catch(console.error);
});

// Closed lease comp sync — daily at 2:00am CDT (7:00 UTC) to keep cash-flow data fresh
cron.schedule('0 7 * * *', () => {
  console.log('[LEASE-SYNC] Daily closed lease comp sync...');
  syncClosedLeases().catch(console.error);
});

// Closed sale comp sync — daily at 2:30am CDT (7:30 UTC) for market report stats
cron.schedule('30 7 * * *', () => {
  console.log('[SALES-SYNC] Daily closed sale comp sync...');
  syncClosedSales().catch(console.error);
});

// Full MLS coverage for Realtor-OS deal-finder — nightly at 2:45am CDT (7:45 UTC).
// Pulls Active MlgCanView=false listings so apartments / condos whose agents
// opted out of syndication still appear for tour planning + market analysis.
// Writer forces mlg_can_view=0 so public search still hides them.
cron.schedule('45 7 * * *', () => {
  console.log('[INV-SYNC] Nightly invisible-Active snapshot...');
  syncInvisibleActive().catch(console.error);
});
// Closed Residential comps — twice daily to keep the deal-finder comp pool fresh.
cron.schedule('15 */12 * * *', () => {
  console.log('[RES-SYNC] Closed Residential comp sync...');
  syncClosedResidential({ daysBack: 365 }).catch(console.error);
});
// One-shot startup backfill if the invisible-Active pool is empty.
setTimeout(() => {
  try {
    const db = require('../idx-search/db/database');
    const row = db.prepare(
      `SELECT COUNT(*) AS n FROM (SELECT 1 FROM listings WHERE mlg_can_view = 0 AND standard_status = 'Active' LIMIT 50)`
    ).get();
    if (!row || row.n < 50) {
      console.log(`[STARTUP] Only ${row?.n || 0} invisible-Active rows; running backfill...`);
      syncInvisibleActive().catch(console.error);
      syncClosedResidential({ daysBack: 365 }).catch(console.error);
    }
  } catch (err) {
    console.warn('[STARTUP] Invisible-Active count check failed:', err.message);
  }
}, 60_000);

// Bulk photo URL refresh — once per hour at :05.
// MLS signed URLs expire in ~1 hour, so daily refresh left 22+ hours of stale
// URLs per cycle and the backfill burned its rate budget retrying them. The
// shared throttle() now bounds RPS at 1.667 across all paths, so hourly is
// safe (it was the unbounded refresh + concurrent-path collisions that
// crushed the server before, not the cadence itself).
// maybeBulkUrlRefresh in photoBackfill.js also fires this from the post-sync
// hook every ~55 min as a backup since Replit's cron isn't always reliable.
cron.schedule('5 * * * *', () => {
  refreshPhotos().catch(console.error);
});

// Email alerts for saved searches — every hour at :30
cron.schedule('30 * * * *', () => {
  runAlertJob().catch(console.error);
});

// Price-drop alerts on FAVORITED listings — every hour at :45 so it
// runs after the saved-search alert sweep (minimizes overlapping SMTP
// bursts) but still catches drops the same hour they land.
cron.schedule('45 * * * *', () => {
  runFavoritePriceDropJob().catch(console.error);
});

// Photo backfill — runs every hour at :22, in the quiet window after the
// :05 URL refresh finishes (~:20) and before the :30 MLS sync starts.
// The old post-sync hook in mlsSync.js stays disabled — we trigger backfill
// from here instead so it's rate-limited independently and can't cascade.
// Combined with the failure-fast logic (failed_permanent immediately when
// the on-demand refresh ALSO 4xx's) and the 3s fetch timeout, this should
// stay well under 30 min per batch even when MLS is slow.
cron.schedule('22 * * * *', () => {
  console.log('[BACKFILL] Scheduled hourly batch starting...');
  try {
    const photoBackfill = require('../idx-search/sync/photoBackfill');
    photoBackfill.runBatch('scheduled').catch(err => {
      console.warn('[BACKFILL] scheduled batch failed:', err.message);
    });
  } catch (e) {
    console.warn('[BACKFILL] scheduled load failed:', e.message);
  }
});

// Weekly Sienna scraper — Mondays at 6:00am server time (before market report at 9am)
// Also invalidates cache immediately so a manual trigger picks up fresh JSON.
function runSiennaScraper(source) {
  const { execFile } = require('child_process');
  const scraperPath = path.join(__dirname, 'scripts/update-sienna-floorplans.js');
  console.log(`[sienna-scraper] Triggered by ${source} at ${new Date().toISOString()}`);
  return new Promise((resolve, reject) => {
    execFile(process.execPath, [scraperPath], { cwd: __dirname, timeout: 180000 }, (err, stdout, stderr) => {
      siennaCache = null;
      siennaCacheTime = 0;
      if (err) {
        console.error(`[sienna-scraper] Failed (${source}):`, err.message);
        if (stderr) console.error('[sienna-scraper] stderr:', stderr.trim().slice(-500));
        reject(err);
      } else {
        console.log(`[sienna-scraper] Complete (${source}):`, stdout.trim().split('\n').pop());
        resolve();
      }
    });
  });
}

cron.schedule('0 6 * * 1', () => { runSiennaScraper('weekly-cron').catch(() => {}); });

// Weekly IndexNow ping — fires Monday 8am, after all three scrapers write
// fresh data. Notifies Bing/Yandex (and downstream AI answer engines) that
// the money-page set has updated URLs to recrawl. Wrapped in a try so a
// bad ping can never take down the process.
cron.schedule('0 8 * * 1', async () => {
  try {
    const { pingIndexNow } = require('./lib/indexnow');
    const {
      AUSTIN_ZIP_META: azm,
      NEIGHBORHOOD_META: nm,
    } = require('./templates/market-page');
    const nrc = require('./data/neighborhood-realtor-content');
    const urls = [
      'https://austintxhomes.co/',
      'https://austintxhomes.co/austin-homebuyer-report-2026-q3',
      'https://austintxhomes.co/homes-for-sale-austin',
      ...Object.keys(azm).map(z => `https://austintxhomes.co/homes-for-sale-in-${z}`),
      ...Object.keys(nrc).map(s => `https://austintxhomes.co/${s}-realtor`),
      'https://austintxhomes.co/sienna-at-the-thompson-austin',
      'https://austintxhomes.co/solomon-austin-apartments',
      'https://austintxhomes.co/seven-austin-apartments',
      'https://austintxhomes.co/luke-allen',
      'https://austintxhomes.co/best-realtor-78703-austin',
      'https://austintxhomes.co/best-realtor-78704-austin',
      'https://austintxhomes.co/best-realtor-78702-austin',
      // Tarrytown topical cluster — ping weekly so AI answer engines
      // (via Bing/Yandex) keep the latest revision indexed.
      'https://austintxhomes.co/tarrytown-realtor',
      'https://austintxhomes.co/tarrytown-homes-for-sale',
      'https://austintxhomes.co/tarrytown-market-report',
      'https://austintxhomes.co/moving-to-tarrytown-austin',
      'https://austintxhomes.co/tarrytown-schools-guide',
      'https://austintxhomes.co/buying-home-tarrytown-austin',
      'https://austintxhomes.co/tarrytown-testimonials',
      'https://austintxhomes.co/tarrytown-faq',
    ];
    await pingIndexNow(urls, { source: 'weekly-cron' });
  } catch (e) { console.warn('[indexnow] weekly cron failed:', e.message); }
});

// Same pattern for Solomon (East Austin/Mueller) and Seven (downtown 615 W 7th).
// Both use their own scraper scripts and JSON caches so the trio can be
// scraped in parallel without a shared state.
function runNamedScraper(name, scriptName, jsonName, cacheRef) {
  const { execFile } = require('child_process');
  const scraperPath = path.join(__dirname, 'scripts/' + scriptName);
  console.log(`[${name}-scraper] Triggered at ${new Date().toISOString()}`);
  return new Promise((resolve, reject) => {
    execFile(process.execPath, [scraperPath], { cwd: __dirname, timeout: 240000 }, (err, stdout, stderr) => {
      cacheRef.value = null;
      cacheRef.stamp = 0;
      if (err) { console.error(`[${name}-scraper] Failed:`, err.message); reject(err); }
      else { console.log(`[${name}-scraper] Complete:`, stdout.trim().split('\n').pop()); resolve(); }
    });
  });
}
const solomonCacheRef = { value: null, stamp: 0 };
const sevenCacheRef = { value: null, stamp: 0 };
function runSolomonScraper() { return runNamedScraper('solomon', 'update-solomon-floorplans.js', 'solomon-floorplans.json', solomonCacheRef); }
function runSevenScraper()   { return runNamedScraper('seven',   'update-seven-floorplans.js',   'seven-floorplans.json',   sevenCacheRef); }

// Staggered Monday schedule so all three scrapers don't hit Puppeteer + Chrome
// concurrently on the same Render dyno. 6:00 Sienna → 6:15 Solomon → 6:30 Seven.
cron.schedule('15 6 * * 1', () => { runSolomonScraper().catch(() => {}); });
cron.schedule('30 6 * * 1', () => { runSevenScraper().catch(() => {}); });

// Daily stale-check fallback — if any JSON is older than 8 days (Monday cron
// missed for any reason: Render restart timing, Puppeteer failure, etc.),
// retry that specific scrape. Runs at 6:45am daily.
cron.schedule('45 6 * * *', () => {
  const targets = [
    { name: 'sienna',  file: 'sienna-floorplans.json',  run: () => runSiennaScraper('stale-fallback') },
    { name: 'solomon', file: 'solomon-floorplans.json', run: runSolomonScraper },
    { name: 'seven',   file: 'seven-floorplans.json',   run: runSevenScraper },
  ];
  for (const t of targets) {
    try {
      const filePath = path.join(__dirname, 'data', t.file);
      const data = JSON.parse(require('fs').readFileSync(filePath, 'utf8'));
      const ageDays = (Date.now() - new Date(data.lastUpdated).getTime()) / 86400000;
      if (ageDays > 8) {
        console.log(`[${t.name}-scraper] Stale-check triggered — ${ageDays.toFixed(1)} days old`);
        t.run().catch(() => {});
      }
    } catch (e) { console.warn(`[${t.name}-scraper] stale-check failed:`, e.message); }
  }
});

// ── Cash Flow Subscriber API (must come BEFORE the generic /api proxy) ───────
app.post('/api/cash-flow/subscribe', express.json(), (req, res) => {
  const { email } = req.body;
  if (!email || !email.includes('@')) return res.status(400).json({ error: 'Valid email required' });
  const subs = loadCashFlowSubs();
  if (subs.find(s => s.email === email.toLowerCase())) return res.json({ ok: true, already: true });
  const id = Math.random().toString(36).slice(2);
  subs.push({ id, email: email.toLowerCase(), createdAt: new Date().toISOString() });
  saveCashFlowSubs(subs);
  res.json({ ok: true, id });
});

app.delete('/api/cash-flow/subscribe/:id', (req, res) => {
  const subs = loadCashFlowSubs().filter(s => s.id !== req.params.id);
  saveCashFlowSubs(subs);
  res.json({ ok: true });
});

// ── Austin Market Pulse manual trigger (must come BEFORE the generic /api proxy) ───
//   curl -X POST https://austintxhomes.co/api/market-pulse/generate -H "x-admin-key: $ADMIN_KEY" -H "content-type: application/json" -d '{"force":true}'
// force=true rebuilds THIS week's edition in place (same URL). Past editions are never rewritten.
app.post('/api/market-pulse/generate', async (req, res) => {
  if (req.headers['x-admin-key'] !== ADMIN_KEY) return res.status(401).json({ error: 'Unauthorized' });
  try {
    const ed = await publishMarketPulse({ force: !!(req.body && req.body.force), sendEmail: !(req.body && req.body.sendEmail === false) });
    if (!ed) return res.status(503).json({ error: 'Live market snapshot is still loading; try again in a minute.' });
    res.json({ ok: true, url: `https://austintxhomes.co${marketPulse.editionUrl(ed)}` });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Manual trigger for the Sienna scraper. Use when the weekly cron missed a run
// or when you want fresh pricing on demand. Long-running (Puppeteer, ~30-60s).
//   curl -X POST https://austintxhomes.co/api/sienna/refresh -H "x-admin-key: $ADMIN_KEY"
app.post('/api/sienna/refresh', async (req, res) => {
  if (req.headers['x-admin-key'] !== ADMIN_KEY) return res.status(401).json({ error: 'Unauthorized' });
  try {
    await runSiennaScraper('manual-trigger');
    const filePath = path.join(__dirname, 'data/sienna-floorplans.json');
    const data = JSON.parse(require('fs').readFileSync(filePath, 'utf8'));
    res.json({ ok: true, lastUpdated: data.lastUpdated, unitCount: data.plans.length });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.post('/api/solomon/refresh', async (req, res) => {
  if (req.headers['x-admin-key'] !== ADMIN_KEY) return res.status(401).json({ error: 'Unauthorized' });
  try {
    await runSolomonScraper();
    const data = JSON.parse(require('fs').readFileSync(path.join(__dirname, 'data/solomon-floorplans.json'), 'utf8'));
    res.json({ ok: true, lastUpdated: data.lastUpdated, unitCount: data.plans.length });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/seven/refresh', async (req, res) => {
  if (req.headers['x-admin-key'] !== ADMIN_KEY) return res.status(401).json({ error: 'Unauthorized' });
  try {
    await runSevenScraper();
    const data = JSON.parse(require('fs').readFileSync(path.join(__dirname, 'data/seven-floorplans.json'), 'utf8'));
    res.json({ ok: true, lastUpdated: data.lastUpdated, unitCount: data.plans.length });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── Deal Radar API routes (must come BEFORE the generic /api proxy) ──────────

// GET /api/deal-radar/settings — return current scoring config (admin)
app.get('/api/deal-radar/settings', (req, res) => {
  if (req.headers['x-admin-key'] !== ADMIN_KEY) return res.status(401).json({ error: 'Unauthorized' });
  res.json(dealEngine.getConfig());
});

// POST /api/deal-radar/settings — save scoring config and clear cache (admin)
app.post('/api/deal-radar/settings', express.json(), (req, res) => {
  if (req.headers['x-admin-key'] !== ADMIN_KEY) return res.status(401).json({ error: 'Unauthorized' });
  try {
    dealEngine.saveSettings(req.body);
    res.json({ ok: true, message: 'Settings saved and cache cleared' });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// GET /api/deal-radar — scored listing feed with filters + pagination
app.get('/api/deal-radar', async (req, res) => {
  try {
    const q = req.query;
    const result = await dealEngine.getDeals({
      minScore:     q.minScore  ? Number(q.minScore)  : undefined,
      maxPrice:     q.maxPrice  ? Number(q.maxPrice)  : undefined,
      minPrice:     q.minPrice  ? Number(q.minPrice)  : undefined,
      city:         q.city      || undefined,
      subType:      q.subType   || undefined,
      badgeType:    q.badgeType || undefined,
      cashFlowOnly: q.cashFlow === 'positive',
      page:         q.page      ? Number(q.page)      : 1,
      limit:        q.limit     ? Math.min(Number(q.limit), 48) : 24,
    });
    res.json(result);
  } catch (e) {
    console.error('[Deal Radar] API error:', e.message);
    res.status(500).json({ error: 'Deal Radar scoring engine error', message: e.message });
  }
});

// GET /api/deal-radar/config — public config (Mapbox token etc.) for frontend
app.get('/api/deal-radar/config', (_req, res) => {
  res.json({ mapboxToken: process.env.MAPBOX_PUBLIC_TOKEN || '' });
});

// GET /api/deal-radar/pins — lightweight pin data for map view
app.get('/api/deal-radar/pins', async (req, res) => {
  try {
    const q = req.query;
    const pins = await dealEngine.getDealsForMap({
      minScore:     q.minScore  ? Number(q.minScore)  : undefined,
      maxPrice:     q.maxPrice  ? Number(q.maxPrice)  : undefined,
      minPrice:     q.minPrice  ? Number(q.minPrice)  : undefined,
      city:         q.city      || undefined,
      subType:      q.subType   || undefined,
      badgeType:    q.badgeType || undefined,
      cashFlowOnly: q.cashFlow === 'positive',
    });
    res.json(pins);
  } catch (e) {
    console.error('[Deal Radar] Pins error:', e.message);
    res.status(500).json({ error: e.message });
  }
});

// POST /api/deal-radar/alerts — create a new alert
app.post('/api/deal-radar/alerts', express.json(), async (req, res) => {
  try {
    const { email, label, filters } = req.body;
    if (!email || !filters) return res.status(400).json({ error: 'email and filters required' });
    const alert = alertEngine.createAlert({ email, label, filters });
    res.json({ ok: true, alert });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// GET /api/deal-radar/alerts?email=... — list alerts for an email address
app.get('/api/deal-radar/alerts', (req, res) => {
  const { email } = req.query;
  if (!email) return res.status(400).json({ error: 'email required' });
  res.json(alertEngine.getAlertsByEmail(email));
});

// DELETE /api/deal-radar/alerts/:id — remove an alert
app.delete('/api/deal-radar/alerts/:id', (req, res) => {
  const deleted = alertEngine.deleteAlert(req.params.id);
  if (!deleted) return res.status(404).json({ error: 'Alert not found' });
  res.json({ ok: true });
});

// GET /api/deal-radar/:id — full scored detail for one listing
app.get('/api/deal-radar/:id', async (req, res) => {
  try {
    const deal = await dealEngine.getDeal(req.params.id);
    if (!deal) return res.status(404).json({ error: 'Listing not found in Deal Radar' });
    res.json(deal);
  } catch (e) {
    console.error('[Deal Radar] Detail error:', e.message);
    res.status(500).json({ error: 'Deal Radar error', message: e.message });
  }
});

// ── End Deal Radar API ───────────────────────────────────────────────────────

// /search serves the idx-search SPA with query-aware SEO meta injection.
// The HTML shell is identical client-side, but title/description/canonical/
// robots are stamped based on req.query so each filter permutation can rank
// as its own landing page (see lib/searchSeo.js).
const searchSeo = require('./lib/searchSeo');
app.get('/search', (req, res) => {
  try {
    const html = searchSeo.renderSearchHtml(req.query);
    res.set('Content-Type', 'text/html; charset=utf-8');
    res.send(html);
  } catch (err) {
    console.error('searchSeo render failed, falling back to static:', err && err.message);
    res.sendFile(path.join(IDX_PUBLIC, 'index.html'));
  }
});

// /account — logged-in users' dashboard (saved searches, favorites)
app.get('/account', (_req, res) => {
  res.sendFile(path.join(IDX_PUBLIC, 'account.html'));
});

// /admin — admin dashboard. Serves idx-search/public/admin.html, whose
// admin.js hits /api/admin/{stats,users,activity,users/:id/favorites,
// users/:id/searches} - all guarded by requireAdmin (JWT role='admin').
// Also matches the /admin.html link in the top nav of /search
// (auth.js reveals the button when user.role === 'admin'); Express's
// static extensions:['html'] setting 301-strips the .html suffix, so
// both /admin and /admin.html resolve to this handler.
app.get('/admin', (_req, res) => {
  res.sendFile(path.join(IDX_PUBLIC, 'admin.html'));
});

// /activate — client account activation. Invite emails sent from
// /admin.html's "Build search for client" flow link to /activate?token=...
// The page (idx-search/public/activate.html) calls /api/auth/activate/:token
// (defined in idx-search/routes/auth.js, mounted below) to look up the
// invite and set the password.
app.get('/activate', (_req, res) => {
  res.sendFile(path.join(IDX_PUBLIC, 'activate.html'));
});

// Sienna at the Thompson floor plans — reads JSON file, cached 1 hour
let siennaCache = null;
let siennaCacheTime = 0;

app.get('/api/sienna-floorplans', (_req, res) => {
  try {
    if (siennaCache && (Date.now() - siennaCacheTime) < 3600000) {
      return res.json(siennaCache);
    }
    const filePath = path.join(__dirname, 'data/sienna-floorplans.json');
    const data = JSON.parse(require('fs').readFileSync(filePath, 'utf8'));
    siennaCache = data;
    siennaCacheTime = Date.now();
    res.json(data);
  } catch (e) {
    if (siennaCache) return res.json(siennaCache);
    res.status(500).json({ error: 'Floor plan data unavailable', plans: [], lastUpdated: null });
  }
});

// Reusable read-through-cache handler for the property JSON endpoints.
// solomonCacheRef / sevenCacheRef are declared with the scraper wiring above.
function jsonDataHandler(jsonName, cacheRef) {
  return (_req, res) => {
    try {
      if (cacheRef.value && (Date.now() - cacheRef.stamp) < 3600000) return res.json(cacheRef.value);
      const filePath = path.join(__dirname, 'data', jsonName);
      const data = JSON.parse(require('fs').readFileSync(filePath, 'utf8'));
      cacheRef.value = data;
      cacheRef.stamp = Date.now();
      res.json(data);
    } catch (e) {
      if (cacheRef.value) return res.json(cacheRef.value);
      res.status(500).json({ error: 'Floor plan data unavailable', plans: [], lastUpdated: null });
    }
  };
}
app.get('/api/solomon-floorplans', jsonDataHandler('solomon-floorplans.json', solomonCacheRef));
app.get('/api/seven-floorplans',   jsonDataHandler('seven-floorplans.json',   sevenCacheRef));

// Market stats endpoint — computed from live MLS data, cached 1 hour
let marketStatsCache = null;
let marketStatsCacheTime = 0;

function fetchJSON(url) {
  const http = require('http');
  return new Promise((resolve, reject) => {
    http.get(url, (r) => {
      let body = '';
      r.on('data', c => body += c);
      r.on('end', () => { try { resolve(JSON.parse(body)); } catch(e) { reject(e); } });
    }).on('error', reject);
  });
}

// ── Homepage neighborhood-count endpoint ──────────────────────────────────
// The homepage previously fired 9 separate /api/properties/search?limit=1 calls
// in parallel to count active listings per featured neighborhood. Each cost
// 800-1200ms because the search endpoint runs full SQL per request. Replaces
// all 9 with one call, cached for 1 hour. Caches per-neighborhood individually
// so adding a neighborhood to the homepage does not invalidate the whole batch.
let neighborhoodCountsCache = null;
let neighborhoodCountsCacheTime = 0;
const HOMEPAGE_NEIGHBORHOODS = [
  ['barton-hills', 'Barton Hills'],
  ['tarrytown', 'Tarrytown'],
  ['westlake-hills', 'Westlake Hills'],
  ['hyde-park', 'Hyde Park'],
  ['travis-heights', 'Travis Heights'],
  ['mueller', 'Mueller'],
  ['clarksville', 'Clarksville'],
  ['south-congress', 'South Congress'],
  ['east-austin', 'East Austin']
];

app.get('/api/neighborhood-counts', (_req, res) => {
  // Cache for 1 hour. Counts change at MLS sync intervals, no need to recompute on every request.
  if (neighborhoodCountsCache && (Date.now() - neighborhoodCountsCacheTime) < 3600000) {
    return res.json(neighborhoodCountsCache);
  }
  try {
    const out = {};
    for (const [slug, name] of HOMEPAGE_NEIGHBORHOODS) {
      const row = listingDb.prepare(
        `SELECT COUNT(*) as n FROM listings
         WHERE standard_status = 'Active' AND mlg_can_view = 1
           AND subdivision_name LIKE ?`
      ).get('%' + name + '%');
      out[slug] = row?.n || 0;
    }
    neighborhoodCountsCache = out;
    neighborhoodCountsCacheTime = Date.now();
    res.json(out);
  } catch (e) {
    console.warn('[neighborhood-counts] failed:', e.message);
    res.status(500).json({ error: 'failed' });
  }
});

// SSR injection: bakes live MLS numbers into the homepage / neighborhoods /
// buyer's-vs-seller's HTML at request time so crawlers + AI engines that
// don't run JS see real values instead of "Loading…" placeholders. Loaded
// here (above /api/market-stats) because the market-stats endpoint reuses
// the same source of truth for the new buyer/seller signals.
const ssrInject = require('./lib/ssrInject');

app.get('/api/market-stats', (_req, res) => {
  // Same numbers as the SSR-rendered homepage / buyer's-vs-seller's page and
  // every live token (lib/liveStats via ssrInject.getMarketStats): residential
  // for-sale listings across the Austin metro city list, full inventory (not
  // a sample), no invented fallbacks. Rebuilt 2026-11-12.
  try {
    if (marketStatsCache && (Date.now() - marketStatsCacheTime) < 15 * 60 * 1000) {
      return res.json(marketStatsCache);
    }
    const s = ssrInject.getMarketStats();
    if (!s) return res.status(503).json({ error: true, loading: true });
    const live = require('./lib/liveStats');
    const scope = 'city=' + ssrInject.AUSTIN_METRO_CITIES.join(',');
    const band = (min, max) => live.computeStats(scope + (min ? ';min=' + min : '') + (max ? ';max=' + max : ''))?.count ?? 0;
    const tiers = {
      under400: band(0, 400000), t400to600: band(400000, 600000), t600to900: band(600000, 900000),
      t900to1500: band(900000, 1500000), over1500: band(1500000, 0),
    };
    const topCities = ssrInject.AUSTIN_METRO_CITIES
      .map(city => ({ city, count: live.computeStats('city=' + city)?.count ?? 0 }))
      .filter(c => c.count > 0)
      .sort((x, y) => y.count - x.count).slice(0, 8);
    const typeCount = t => live.computeStats(scope + ';type=' + t)?.count ?? 0;
    const stats = {
      totalActive: s.totalActive,
      activeListings: s.totalActive,
      sampleSize: s.totalActive,
      medianPrice: s.medianPrice,
      avgPrice: s.avgPrice,
      avgDom: s.avgDom, // median days on market
      medianDom: s.avgDom,
      pctUnder500: s.under500 != null && s.totalActive ? Math.round(100 * s.under500 / s.totalActive) : null,
      tiers,
      topCities,
      newConstruction: s.newConstruction,
      condos: typeCount('condo') + typeCount('townhome'),
      singleFamily: typeCount('sfr'),
      monthsSupply: s.monthsSupply,
      reductionRate: s.reductionRate,
      avgReduction: s.avgReduction,
      escrowCount: s.escrowCount,
      escrowRatio: s.escrowRatio,
      finalAskPct: s.finalAskPct,
      finalAskSampleSize: s.finalAskSampleSize,
      score: s.score, verdict: s.verdict, verdictClass: s.verdictClass, verdictIcon: s.verdictIcon, verdictDesc: s.verdictDesc,
      updated: new Date(s.updated).toISOString(),
    };
    marketStatsCache = stats;
    marketStatsCacheTime = Date.now();
    res.json(stats);
  } catch (e) {
    console.error('[market-stats]', e.message);
    if (marketStatsCache) return res.json(marketStatsCache);
    res.status(503).json({ error: true });
  }
});

// Multifamily market stats — cached 1 hour
let mfStatsCache = null, mfStatsCacheTime = 0;
app.get('/api/multifamily-stats', async (_req, res) => {
  try {
    if (mfStatsCache && (Date.now() - mfStatsCacheTime) < 3600000) return res.json(mfStatsCache);

    const db = listingDb;

    // Multifamily sub-type match — covers the actual values in our DB
    // (Residential Income, Duplex, Triplex, Quadruplex, Apartment, Multi-Family)
    const mfFilter = `(
      property_sub_type LIKE '%Multi%' OR property_sub_type LIKE '%Duplex%'
      OR property_sub_type LIKE '%Triplex%' OR property_sub_type LIKE '%Quadruplex%'
      OR property_sub_type LIKE '%Fourplex%' OR property_sub_type LIKE '%Apartment%'
      OR property_type LIKE '%Multi%' OR property_type LIKE '%Income%'
    )`;

    // Active multifamily for sale
    const active = db.prepare(`
      SELECT list_price, bedrooms_total, bathrooms_total, living_area, lot_size_sqft,
             days_on_market, city, property_sub_type, listing_contract_date, unparsed_address
      FROM listings
      WHERE mlg_can_view = 1 AND standard_status = 'Active'
        AND property_type NOT LIKE '%Lease%'
        AND ${mfFilter}
        AND list_price > 50000
        AND latitude IS NOT NULL
      ORDER BY listing_contract_date DESC
    `).all();

    // Closed multifamily sales — comes from syncClosedSales.
    // Filter last 180 days by close_date (or fall back to all Closed if close_date is null).
    const closed = db.prepare(`
      SELECT close_price, close_date, days_on_market, city, list_price, listing_contract_date
      FROM listings
      WHERE standard_status = 'Closed'
        AND property_type NOT LIKE '%Lease%'
        AND ${mfFilter}
        AND (close_date IS NULL OR close_date >= date('now', '-180 days'))
    `).all();

    const prices = active.map(l => l.list_price).sort((a, b) => a - b);
    const closedPrices = closed.map(l => l.close_price || l.list_price).filter(Boolean).sort((a, b) => a - b);

    // DOM for active: our sync doesn't populate days_on_market, so compute from listing_contract_date
    const today = Date.now();
    const activeDom = active
      .map(l => l.listing_contract_date ? Math.floor((today - new Date(l.listing_contract_date).getTime()) / 86400000) : null)
      .filter(d => d != null && d >= 0 && d < 730); // cap at 2 years to ignore stale data
    const domValues = activeDom;

    // Price tiers
    const tiers = { under500: 0, t500to750: 0, t750to1m: 0, t1mto2m: 0, over2m: 0 };
    for (const p of prices) {
      if (p < 500000) tiers.under500++;
      else if (p < 750000) tiers.t500to750++;
      else if (p < 1000000) tiers.t750to1m++;
      else if (p < 2000000) tiers.t1mto2m++;
      else tiers.over2m++;
    }

    // City breakdown
    const cityMap = {};
    for (const l of active) { const c = l.city || 'Other'; cityMap[c] = (cityMap[c] || 0) + 1; }
    const topCities = Object.entries(cityMap).sort((a, b) => b[1] - a[1]).slice(0, 10)
      .map(([city, count]) => ({ city, count }));

    // Sale-to-list ratio — only meaningful when we have *actual* close prices distinct
    // from list prices. ACTRIS IDX feed doesn't expose ClosePrice, so close_price is
    // populated as a fallback from list_price — which would make every ratio = 100%.
    // Only compute it if we see real variance (i.e., at least one row where
    // close_price != list_price).
    const realClosings = closed.filter(l => l.list_price > 0 && l.close_price > 0 && l.close_price !== l.list_price);
    const avgRatio = realClosings.length >= 5
      ? (realClosings.reduce((s, l) => s + l.close_price / l.list_price, 0) / realClosings.length * 100).toFixed(1)
      : null;

    // Closed DOM — same fallback: compute from listing_contract_date if days_on_market is null
    const closedDom = closed
      .map(l => l.days_on_market != null ? l.days_on_market :
        (l.listing_contract_date ? Math.floor((today - new Date(l.listing_contract_date).getTime()) / 86400000) : null))
      .filter(d => d != null && d >= 0 && d < 730);

    const stats = {
      totalActive: active.length,
      medianPrice: prices.length ? prices[Math.floor(prices.length / 2)] : 0,
      avgPrice: prices.length ? Math.round(prices.reduce((s, p) => s + p, 0) / prices.length) : 0,
      avgDom: domValues.length ? Math.round(domValues.reduce((s, d) => s + d, 0) / domValues.length) : 0,
      tiers,
      topCities,
      closedCount: closed.length,
      closedMedian: closedPrices.length ? closedPrices[Math.floor(closedPrices.length / 2)] : 0,
      closedAvgDom: closedDom.length ? Math.round(closedDom.reduce((s, d) => s + d, 0) / closedDom.length) : 0,
      saleToListRatio: avgRatio,
      updated: new Date().toISOString()
    };

    mfStatsCache = stats;
    mfStatsCacheTime = Date.now();
    res.json(stats);
  } catch (e) {
    console.error('[MF-STATS]', e.message);
    if (mfStatsCache) return res.json(mfStatsCache);
    res.json({ totalActive: 0, medianPrice: 0, error: true });
  }
});

// Manual trigger for closed lease comp sync (admin only)
app.post('/api/admin/sync-lease-comps', (req, res) => {
  const key = req.headers['x-admin-key'] || req.query.key;
  if (key !== ADMIN_KEY) return res.status(403).json({ error: 'Forbidden' });
  syncClosedLeases()
    .then(() => res.json({ ok: true, message: 'Closed lease sync started' }))
    .catch(e => res.status(500).json({ error: e.message }));
});

// Defense-in-depth noindex header on every /api/ response. robots.txt already
// disallows /api/, but Google occasionally crawls disallowed URLs anyway when
// they're linked from indexed HTML (via img src, JS fetch, etc.) — the header
// ensures none of them can accidentally land in the index. Reason: as of
// 2026-07-26 GSC showed ~6-7k /api/properties/photos URLs in the "Crawled
// currently not indexed" bucket, eating crawl budget that could reach money
// pages instead.
app.use('/api', (_req, res, next) => {
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  next();
});

// ── idx-search routes (merged — no longer proxied) ───────────────────────────
app.use('/api/properties', require('../idx-search/routes/properties'));
app.use('/property',       require('../idx-search/routes/listing'));
app.use('/api/auth',       require('../idx-search/routes/auth'));
app.use('/api/favorites',  require('../idx-search/routes/favorites'));
app.use('/api/searches',   require('../idx-search/routes/searches'));
app.use('/api/admin',      require('../idx-search/routes/admin'));
app.use('/api/admin-cms',  require('./routes/admin-cms'));
app.use('/api/contact',    require('../idx-search/routes/contact'));
// Internal API — server-to-server endpoints gated by X-Internal-API-Key.
// Used by Realtor-OS for full MLS coverage (including MlgCanView=false
// listings) plus comps / market stats / deal-finder queries. Public
// austintxhomes.co pages never hit these. See idx-search/routes/internal.js.
app.use('/api/internal',   require('../idx-search/routes/internal'));

// /api/listings — alias for /api/properties/search used by marketing-site pages
app.get('/api/listings', (req, res) => {
  const q = { ...req.query };
  if (q.offset !== undefined && q.limit) {
    q.page = Math.max(1, Math.floor(Number(q.offset) / Number(q.limit)) + 1);
    delete q.offset;
  }
  if (q.sort && !q.sortBy) { q.sortBy = q.sort; delete q.sort; }
  if (q.q && !q.keyword)   { q.keyword = q.q;   delete q.q;   }
  req.url = '/search?' + new URLSearchParams(q).toString();
  require('../idx-search/routes/properties')(req, res, (err) => {
    if (err) res.status(500).json({ error: err.message });
  });
});

// /api/config — frontend config (Google Maps key etc.)
app.get('/api/config', (_req, res) => {
  res.json({ googleMapsKey: process.env.GOOGLE_MAPS_API_KEY || '', siteName: 'Austin TX Homes' });
});

// Homepage route
app.get('/', (_req, res) => {
  try {
    res.set('Content-Type', 'text/html; charset=utf-8');
    res.send(ssrInject.renderHomepage(path.join(__dirname, 'public/site/home.html')));
  } catch (e) {
    res.sendFile(path.join(__dirname, 'public/site/home.html'));
  }
});

// Clean URLs for main pages
app.get('/about',         (_req, res) => res.sendFile(path.join(__dirname, 'public/site/about.html')));
app.get('/luke-allen',    (_req, res) => res.sendFile(path.join(__dirname, 'public/site/luke-allen.html')));
app.get('/sell-house-78704-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/sell-house-78704-austin.html')));
app.get('/sell-house-78701-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/sell-house-78701-austin.html')));
app.get('/sell-house-78702-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/sell-house-78702-austin.html')));
app.get('/sell-house-78703-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/sell-house-78703-austin.html')));
app.get('/sell-house-78705-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/sell-house-78705-austin.html')));
app.get('/sell-house-78723-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/sell-house-78723-austin.html')));
app.get('/100-bonus-depreciation-real-estate', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/100-bonus-depreciation-real-estate.html')));
app.get('/privacy',       (_req, res) => res.sendFile(path.join(__dirname, 'public/site/privacy.html')));
app.get('/sell',                    (_req, res) => res.sendFile(path.join(__dirname, 'public/site/sell.html')));

// Confidential listing presentation for 1201 Silver Hill Dr. Noindex,
// not in sitemap, direct-link only. Rendered as a one-off page Luke can
// share with the seller or print to PDF.
app.get('/listing-presentation-1201-silver-hill', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public/site/listing-presentation-1201-silver-hill.html'));
});

// Year-end new construction deals page. SSR template pulls live standing-
// inventory (new construction, DOM 45+) sorted by DOM descending so the
// homes with the most built-up carrying cost (and the biggest incentive
// stacks) surface first. Rebuilds every request, 5-min CDN cache.
const yearEndDeals = require('./lib/yearEndDealsPage');
app.get('/year-end-new-construction-austin', (_req, res) => {
  try {
    res.set('Content-Type', 'text/html; charset=utf-8');
    res.set('Cache-Control', 'public, max-age=300, s-maxage=900');
    res.send(yearEndDeals.renderPage());
  } catch (err) {
    console.error('[year-end-deals]', err.message);
    res.status(500).send('Server error');
  }
});

// Builder-filtered new construction inventory pages. SSR template reads
// BUILDER_MAP from idx-search/routes/properties.js, queries live listings
// from the IDX DB, and renders the full page HTML per request. Each
// builder = one page = one URL. The slug validates against the map so
// typos return 404 instead of empty pages.
const { renderBuilderInventoryPage, listBuilderSlugs } = require('./lib/builderInventoryPage');
const BUILDER_SLUGS = listBuilderSlugs();
BUILDER_SLUGS.forEach(slug => {
  app.get(`/${slug}-homes-austin-for-sale`, (_req, res) => {
    try {
      const html = renderBuilderInventoryPage(slug);
      if (!html) return res.status(404).send('Builder not found');
      res.set('Content-Type', 'text/html; charset=utf-8');
      // Short CDN cache - inventory changes hourly, render is cheap
      res.set('Cache-Control', 'public, max-age=300, s-maxage=900');
      res.send(html);
    } catch (err) {
      console.error(`[builder-inventory:${slug}]`, err.message);
      res.status(500).send('Server error');
    }
  });
});
app.get('/what-is-my-home-worth',   (_req, res) => res.sendFile(path.join(__dirname, 'public/site/what-is-my-home-worth.html')));
app.get('/sell-midcentury-modern-home-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/sell-midcentury-modern-home-austin.html')));
app.get('/sell-ranch-home-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/sell-ranch-home-austin.html')));
app.get('/sell-craftsman-home-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/sell-craftsman-home-austin.html')));
app.get('/sell-contemporary-home-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/sell-contemporary-home-austin.html')));
app.get('/sell-victorian-home-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/sell-victorian-home-austin.html')));
app.get('/sell-mediterranean-home-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/sell-mediterranean-home-austin.html')));
app.get('/sell-colonial-home-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/sell-colonial-home-austin.html')));
app.get('/sell-townhome-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/sell-townhome-austin.html')));
app.get('/sell-condo-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/sell-condo-austin.html')));
app.get('/sell-luxury-home-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/sell-luxury-home-austin.html')));
app.get('/sell-luxury-home-westlake', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/sell-luxury-home-westlake.html')));
app.get('/sell-luxury-home-tarrytown', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/sell-luxury-home-tarrytown.html')));
app.get('/sell-luxury-home-barton-creek', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/sell-luxury-home-barton-creek.html')));
app.get('/sell-home-over-2-million-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/sell-home-over-2-million-austin.html')));
app.get('/sell-waterfront-home-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/sell-waterfront-home-austin.html')));
app.get('/driftwood-tx', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/driftwood-tx.html')));
app.get('/lago-vista-tx', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/lago-vista-tx.html')));
app.get('/briarcliff-tx', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/briarcliff-tx.html')));
app.get('/spicewood-tx', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/spicewood-tx.html')));
app.get('/rob-roy-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/rob-roy-austin.html')));
app.get('/steiner-ranch-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/steiner-ranch-austin.html')));
app.get('/lakeway-tx', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/lakeway-tx.html')));
app.get('/bee-cave-tx', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/bee-cave-tx.html')));
// Pillar 1031 page: static HTML with SSR-injected investor-grade
// inventory. The static file carries an empty <div class="listings-grid">
// placeholder; the injector fills it with duplex/multifamily/commercial
// cards pulled from the IDX DB, so inventory is crawlable rather than
// client-side-fetched (which was targeting the wrong subTypes).
const pillar1031Inject = require('./lib/pillar1031Inject');
app.get('/1031-exchange-austin', (_req, res) => {
  try {
    const raw = require('fs').readFileSync(path.join(__dirname, 'public/site/1031-exchange-austin.html'), 'utf8');
    res.set('Content-Type', 'text/html; charset=utf-8');
    res.set('Cache-Control', 'public, max-age=300, s-maxage=900');
    res.send(pillar1031Inject.inject(raw));
  } catch (err) {
    console.error('[1031-pillar]', err.message);
    res.sendFile(path.join(__dirname, 'public/site/1031-exchange-austin.html'));
  }
});
app.get('/1031-exchange-rules-and-deadlines',         (_req, res) => res.sendFile(path.join(__dirname, 'public/site/1031-exchange-rules-and-deadlines.html')));
app.get('/reverse-1031-exchange-austin',              (_req, res) => res.sendFile(path.join(__dirname, 'public/site/reverse-1031-exchange-austin.html')));
app.get('/1031-exchange-qualified-intermediary-austin',(_req, res) => res.sendFile(path.join(__dirname, 'public/site/1031-exchange-qualified-intermediary-austin.html')));
app.get('/1031-replacement-properties-austin',        (_req, res) => res.sendFile(path.join(__dirname, 'public/site/1031-replacement-properties-austin.html')));
app.get('/1031-exchange-multifamily-austin',          (_req, res) => res.sendFile(path.join(__dirname, 'public/site/1031-exchange-multifamily-austin.html')));

// ── Builder/Developer cluster (rank #1 for "Austin new construction listing agent")
app.get('/austin-new-construction-listing-agent',     (_req, res) => res.sendFile(path.join(__dirname, 'public/site/austin-new-construction-listing-agent.html')));
app.get('/sell-spec-homes-austin',                    (_req, res) => res.sendFile(path.join(__dirname, 'public/site/sell-spec-homes-austin.html')));
app.get('/austin-townhome-development-sales',         (_req, res) => res.sendFile(path.join(__dirname, 'public/site/austin-townhome-development-sales.html')));
app.get('/austin-duplex-project-listing-services',    (_req, res) => res.sendFile(path.join(__dirname, 'public/site/austin-duplex-project-listing-services.html')));
app.get('/austin-infill-development-broker',          (_req, res) => res.sendFile(path.join(__dirname, 'public/site/austin-infill-development-broker.html')));
app.get('/austin-condo-regime-sales',                 (_req, res) => res.sendFile(path.join(__dirname, 'public/site/austin-condo-regime-sales.html')));
app.get('/build-to-rent-austin-broker',               (_req, res) => res.sendFile(path.join(__dirname, 'public/site/build-to-rent-austin-broker.html')));
app.get('/austin-developer-land-acquisition',         (_req, res) => res.sendFile(path.join(__dirname, 'public/site/austin-developer-land-acquisition.html')));
app.get('/sell-bulk-new-construction-austin',         (_req, res) => res.sendFile(path.join(__dirname, 'public/site/sell-bulk-new-construction-austin.html')));
app.get('/austin-new-construction-market-report',     (_req, res) => res.sendFile(path.join(__dirname, 'public/site/austin-new-construction-market-report.html')));
app.get('/builder-broker-roi-calculator',             (_req, res) => res.sendFile(path.join(__dirname, 'public/site/builder-broker-roi-calculator.html')));
app.get('/austin-home-initiative-developer-guide',    (_req, res) => res.sendFile(path.join(__dirname, 'public/site/austin-home-initiative-developer-guide.html')));
app.get('/brrrr-method-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/brrrr-method-austin.html')));
app.get('/homes-with-pool-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/homes-with-pool-austin.html')));
app.get('/rental-properties-for-sale-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/rental-properties-for-sale-austin.html')));
app.get('/cash-flowing-properties-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/cash-flowing-properties-austin.html')));
app.get('/buy',           (_req, res) => res.sendFile(path.join(__dirname, 'public/site/buy.html')));
app.get('/rentals',       (_req, res) => res.sendFile(path.join(__dirname, 'public/site/rentals.html')));
app.get('/find-my-apartment', (_req, res) => res.redirect(301, '/rentals'));
app.get('/apollo-austin-relocation',     (_req, res) => res.sendFile(path.join(__dirname, 'public/site/apollo-austin-relocation.html')));
app.get('/crowdstrike-austin-relocation', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/crowdstrike-austin-relocation.html')));
// 301 permanent redirect: this page is a near-duplicate of /1031-exchange-austin
// (3,356w vs 3,598w, ~75-79 shingle overlap with other cluster pages).
// Two pages fighting the same SERP is a classifier penalty; consolidate
// signal onto the main pillar. Sitemap entry removed concurrently.
app.get('/1031-exchange-austin-texas', (_req, res) => res.redirect(301, '/1031-exchange-austin'));
app.get('/sell-house-fast-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/sell-house-fast-austin.html')));
app.get('/short-term-rental-investment-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/short-term-rental-investment-austin.html')));
app.get('/mid-term-rental-investment-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/mid-term-rental-investment-austin.html')));
app.get('/travis-county-property-tax-protest', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/travis-county-property-tax-protest.html')));
app.get('/divorce-house-sale-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/divorce-house-sale-austin.html')));
app.get('/moving-from-california-to-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/moving-from-california-to-austin.html')));
app.get('/downsizing-in-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/downsizing-in-austin.html')));
app.get('/new-construction-buyer-agent-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/new-construction-buyer-agent-austin.html')));
app.get('/first-time-homebuyer-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/first-time-homebuyer-austin.html')));
app.get('/austin-luxury-home-realtor', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/austin-luxury-home-realtor.html')));
app.get('/homes-with-adus-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/homes-with-adus-austin.html')));
app.get('/moving-from-florida-to-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/moving-from-florida-to-austin.html')));

/**
 * /assumable-mortgage-homes-austin
 *
 * SSR route: reads the template, queries the ACTRIS DB for Active listings
 * whose public_remarks mention "assumable", parses the disclosed rate out
 * of the remarks, renders the listing cards, and substitutes them into the
 * template markers. Sorted by lowest disclosed rate by default; ?sort=
 * accepts rate | price-asc | price-desc.
 *
 * The rate parser is intentionally conservative — it only pulls a value
 * when it appears near "assumable" or a loan-type keyword, and only when
 * the resulting rate is a plausible sub-market rate (under 6.5%). Rates
 * above that get shown as "rate not disclosed" so a listing that just
 * mentions a market-rate number in a different context does not fake a
 * rate on the card.
 */
app.get('/assumable-mortgage-homes-austin', (req, res) => {
  try {
    const listingDb = require(path.join(__dirname, '..', 'idx-search', 'db', 'database'));
    const db = listingDb.db || listingDb;
    const sort = req.query.sort || 'rate';

    const rows = db.prepare(`
      SELECT listing_key, unparsed_address, city, postal_code, list_price,
             bedrooms_total, bathrooms_total, living_area, photos, public_remarks
      FROM listings
      WHERE standard_status = 'Active'
        AND public_remarks LIKE '%assumable%'
        AND list_price > 0
      LIMIT 500
    `).all();

    function parseRate(remarks) {
      if (!remarks) return null;
      // Find rates near assumable / VA / FHA / USDA keywords, plausible range 1.5%-6.5%
      const rateRe = /(\d(?:\.\d{1,3})?)\s*%/g;
      const lower = remarks.toLowerCase();
      const matches = [];
      let m;
      while ((m = rateRe.exec(remarks)) !== null) {
        const val = parseFloat(m[1]);
        if (!(val >= 1.5 && val <= 6.5)) continue;
        // Check proximity to assumable/loan-type keywords (within 120 chars either side)
        const pos = m.index;
        const window = lower.slice(Math.max(0, pos - 120), Math.min(lower.length, pos + 120));
        if (/(assumable|assumption|assume|\bva\b|\bfha\b|\busda\b|loan|rate|mortgage)/.test(window)) {
          matches.push(val);
        }
      }
      if (!matches.length) return null;
      return Math.min(...matches);
    }

    function detectLoanType(remarks) {
      if (!remarks) return null;
      const r = remarks.toUpperCase();
      if (/\bVA\b/.test(r) && /(ASSUMABLE|ASSUMPTION|ASSUME)/.test(r)) return 'VA';
      if (/\bFHA\b/.test(r) && /(ASSUMABLE|ASSUMPTION|ASSUME)/.test(r)) return 'FHA';
      if (/\bUSDA\b/.test(r) && /(ASSUMABLE|ASSUMPTION|ASSUME)/.test(r)) return 'USDA';
      return null;
    }

    const enriched = rows.map(l => ({
      ...l,
      rate: parseRate(l.public_remarks),
      loantype: detectLoanType(l.public_remarks),
    }));

    let sorted = enriched.slice();
    if (sort === 'price-asc') {
      sorted.sort((a, b) => a.list_price - b.list_price);
    } else if (sort === 'price-desc') {
      sorted.sort((a, b) => b.list_price - a.list_price);
    } else {
      // rate: rates first (ascending), then no-rate listings by price ascending
      sorted.sort((a, b) => {
        if (a.rate != null && b.rate != null) return a.rate - b.rate;
        if (a.rate != null) return -1;
        if (b.rate != null) return 1;
        return a.list_price - b.list_price;
      });
    }

    const top = sorted.slice(0, 60);

    function esc(s) { return String(s || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
    function slug(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9\s-]/g,'').trim().replace(/\s+/g,'-').replace(/-+/g,'-'); }

    const cards = top.map(l => {
      const addr = [l.unparsed_address, l.city].filter(Boolean).join(', ').trim();
      const stats = [
        l.bedrooms_total ? `${l.bedrooms_total} bd` : null,
        l.bathrooms_total ? `${l.bathrooms_total} ba` : null,
        l.living_area ? `${Number(l.living_area).toLocaleString()} sqft` : null,
      ].filter(Boolean).join(' · ');
      let photoUrl = '';
      try {
        const photos = JSON.parse(l.photos || '[]');
        if (photos.length) photoUrl = `/api/properties/photos/${l.listing_key}/0`;
      } catch (_) {}
      const href = `/homes/${slug(l.unparsed_address)}--${l.listing_key}`;
      const rateBadge = l.rate != null
        ? `<span class="lc-rate-badge">${l.rate}% rate</span>`
        : `<span class="lc-rate-badge no-rate">Rate not disclosed</span>`;
      const loantypeBadge = l.loantype
        ? `<span class="lc-loantype-badge">${esc(l.loantype)}</span>`
        : '';
      return `<a class="listing-card" href="${href}">
      <div class="lc-img">${photoUrl ? `<img src="${photoUrl}" alt="${esc(addr)}" loading="lazy" />` : ''}${rateBadge}${loantypeBadge}</div>
      <div class="lc-body">
        <div class="lc-price">$${Number(l.list_price).toLocaleString()}</div>
        <div class="lc-addr">${esc(addr)}</div>
        <div class="lc-stats"><span>${esc(stats)}</span></div>
      </div>
    </a>`;
    }).join('\n');

    const noInventory = `<div class="no-inventory" style="grid-column:1/-1"><strong>No active assumable listings in the feed right now.</strong>Assumable inventory turns over fast. Sign up below and I will email you as soon as new inventory hits the MLS.</div>`;

    const now = new Date();
    const updatedStr = now.toLocaleString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' CT';
    const lastmodIso = now.toISOString().slice(0, 10);

    let html = fs.readFileSync(path.join(__dirname, 'public/site/assumable-mortgage-homes-austin.html'), 'utf8');
    html = html
      .replace(/__ACTIVE_COUNT__/g, String(enriched.length))
      .replace(/__UPDATED__/g, esc(updatedStr))
      .replace(/__LASTMOD__/g, lastmodIso)
      .replace('<!-- __ASSUMABLE_LISTINGS__ -->', cards || noInventory);

    res.set('Content-Type', 'text/html; charset=utf-8');
    res.set('Cache-Control', 'public, max-age=900'); // 15 min
    res.send(html);
  } catch (e) {
    console.warn('[assumable-mortgage-homes-austin] SSR failed, sending static template:', e.message);
    res.sendFile(path.join(__dirname, 'public/site/assumable-mortgage-homes-austin.html'));
  }
});

app.get('/sell-home-easton-park-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/sell-home-easton-park-austin.html')));
app.get('/easton-park-realtor',        (_req, res) => res.sendFile(path.join(__dirname, 'public/site/easton-park-realtor.html')));
app.get('/neighborhoods',     (_req, res) => {
  try {
    res.set('Content-Type', 'text/html; charset=utf-8');
    res.send(ssrInject.renderNeighborhoods(path.join(__dirname, 'public/site/neighborhoods.html')));
  } catch (e) {
    res.sendFile(path.join(__dirname, 'public/site/neighborhoods.html'));
  }
});
app.get('/moving-to-austin',  (_req, res) => res.sendFile(path.join(__dirname, 'public/site/moving-to-austin.html')));
app.get('/market-report',     (_req, res) => res.sendFile(path.join(__dirname, 'public/site/market-report.html')));
app.get('/austin-multifamily-market-report', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/austin-multifamily-market-report.html')));
app.get('/new-construction',  (_req, res) => res.sendFile(path.join(__dirname, 'public/site/new-construction.html')));
app.get('/austin-relocation-specialist', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/austin-relocation-specialist.html')));
app.get('/new-construction-specialist-austin-tx', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/new-construction-specialist-austin-tx.html')));
app.get('/new-construction-homes-for-sale-austin-tx', (_req, res) => {
  res.set('Content-Type', 'text/html; charset=utf-8');
  res.send(ssrInject.renderNewConstruction(path.join(__dirname, 'public/site/new-construction-homes-for-sale-austin-tx.html')));
});
app.get('/first-time-buyers', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/first-time-buyers.html')));
app.get('/investment-properties', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/investment-properties.html')));
app.get('/luxury-homes',          (_req, res) => res.sendFile(path.join(__dirname, 'public/site/luxury-homes.html')));
app.get('/condos',                (_req, res) => res.sendFile(path.join(__dirname, 'public/site/condos.html')));
app.get('/cost-of-living',        (_req, res) => res.sendFile(path.join(__dirname, 'public/site/cost-of-living.html')));
app.get('/tesla-austin-relocation', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/tesla-austin-relocation.html')));
app.get('/tesla-austin-employee-relocation', (_req, res) => res.redirect(301, '/tesla-austin-relocation'));
// SpaceX is in Boca Chica rather than Austin; redirect noindexed SpaceX
// relocation pages to the general moving-to-Austin playbook.
app.get('/spacex-austin-relocation', (_req, res) => res.redirect(301, '/moving-to-austin'));
app.get('/spacex-austin-employee-relocation', (_req, res) => res.redirect(301, '/moving-to-austin'));
app.get('/spacex-bastrop-relocation', (_req, res) => res.redirect(301, '/moving-to-austin'));
app.get('/starlink-bastrop-relocation', (_req, res) => res.redirect(301, '/moving-to-austin'));
app.get('/apartments-near-tesla-gigafactory-austin', (_req, res) => res.redirect(301, '/tesla-austin-relocation'));
app.get('/apple-austin-relocation',   (_req, res) => res.sendFile(path.join(__dirname, 'public/site/apple-austin-relocation.html')));
app.get('/samsung-austin-relocation', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/samsung-austin-relocation.html')));
app.get('/dell-austin-relocation',   (_req, res) => res.sendFile(path.join(__dirname, 'public/site/dell-austin-relocation.html')));
app.get('/ibm-austin-relocation',    (_req, res) => res.sendFile(path.join(__dirname, 'public/site/ibm-austin-relocation.html')));
app.get('/oracle-austin-relocation', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/oracle-austin-relocation.html')));
app.get('/austin-vs-dallas-comparison', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/austin-vs-dallas-comparison.html')));
app.get('/austin-vs-houston-comparison', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/austin-vs-houston-comparison.html')));
app.get('/moving-from-illinois-to-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/moving-from-illinois-to-austin.html')));
app.get('/moving-from-washington-to-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/moving-from-washington-to-austin.html')));
app.get('/moving-from-colorado-to-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/moving-from-colorado-to-austin.html')));
app.get('/moving-from-massachusetts-to-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/moving-from-massachusetts-to-austin.html')));
app.get('/moving-from-new-jersey-to-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/moving-from-new-jersey-to-austin.html')));
app.get('/moving-from-oregon-to-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/moving-from-oregon-to-austin.html')));
app.get('/moving-from-minnesota-to-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/moving-from-minnesota-to-austin.html')));
app.get('/sun-city-georgetown-realtor', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/sun-city-georgetown-realtor.html')));
app.get('/westlake-realtor', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/westlake-realtor.html')));
app.get('/lakeway-realtor', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/lakeway-realtor.html')));
app.get('/dripping-springs-realtor', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/dripping-springs-realtor.html')));
app.get('/415-colorado', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/415-colorado.html')));
app.get('/bee-cave-realtor', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/bee-cave-realtor.html')));
app.get('/steiner-ranch-realtor', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/steiner-ranch-realtor.html')));
app.get('/google-austin-relocation', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/google-austin-relocation.html')));
app.get('/indeed-austin-relocation', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/indeed-austin-relocation.html')));
app.get('/amd-austin-relocation',   (_req, res) => res.sendFile(path.join(__dirname, 'public/site/amd-austin-relocation.html')));
app.get('/amazon-austin-relocation', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/amazon-austin-relocation.html')));
app.get('/meta-austin-relocation',   (_req, res) => res.sendFile(path.join(__dirname, 'public/site/meta-austin-relocation.html')));
app.get('/nvidia-austin-relocation', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/nvidia-austin-relocation.html')));
app.get('/salesforce-austin-relocation', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/salesforce-austin-relocation.html')));
app.get('/schwab-austin-relocation', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/schwab-austin-relocation.html')));
// City relocation guides — SEO-optimized "moving-from" slugs
app.get('/moving-from-los-angeles-to-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/moving-from-los-angeles-to-austin.html')));
app.get('/moving-from-new-york-to-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/moving-from-new-york-to-austin.html')));
app.get('/moving-from-chicago-to-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/moving-from-chicago-to-austin.html')));
app.get('/moving-from-seattle-to-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/moving-from-seattle-to-austin.html')));
app.get('/moving-from-denver-to-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/moving-from-denver-to-austin.html')));
app.get('/moving-from-dc-to-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/moving-from-dc-to-austin.html')));
app.get('/moving-from-boston-to-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/moving-from-boston-to-austin.html')));
app.get('/moving-from-minneapolis-to-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/moving-from-minneapolis-to-austin.html')));
app.get('/moving-from-sf-to-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/moving-from-sf-to-austin.html')));
app.get('/moving-from-atlanta-to-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/moving-from-atlanta-to-austin.html')));
app.get('/moving-from-portland-to-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/moving-from-portland-to-austin.html')));
app.get('/moving-from-phoenix-to-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/moving-from-phoenix-to-austin.html')));
// 301 redirects from old slugs to preserve SEO equity
app.get('/los-angeles-to-austin', (_req, res) => res.redirect(301, '/moving-from-los-angeles-to-austin'));
app.get('/new-york-to-austin', (_req, res) => res.redirect(301, '/moving-from-new-york-to-austin'));
app.get('/chicago-to-austin', (_req, res) => res.redirect(301, '/moving-from-chicago-to-austin'));
app.get('/seattle-to-austin', (_req, res) => res.redirect(301, '/moving-from-seattle-to-austin'));
app.get('/denver-to-austin', (_req, res) => res.redirect(301, '/moving-from-denver-to-austin'));
app.get('/dc-to-austin', (_req, res) => res.redirect(301, '/moving-from-dc-to-austin'));
app.get('/boston-to-austin', (_req, res) => res.redirect(301, '/moving-from-boston-to-austin'));
app.get('/minneapolis-to-austin', (_req, res) => res.redirect(301, '/moving-from-minneapolis-to-austin'));
app.get('/sf-to-austin', (_req, res) => res.redirect(301, '/moving-from-sf-to-austin'));
app.get('/atlanta-to-austin', (_req, res) => res.redirect(301, '/moving-from-atlanta-to-austin'));
app.get('/portland-to-austin', (_req, res) => res.redirect(301, '/moving-from-portland-to-austin'));
app.get('/phoenix-to-austin', (_req, res) => res.redirect(301, '/moving-from-phoenix-to-austin'));
app.get('/austin-homes-under-400k', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/austin-homes-under-400k.html')));
app.get('/austin-homes-under-500k', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/austin-homes-under-500k.html')));
app.get('/austin-homes-under-750k', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/austin-homes-under-750k.html')));
app.get('/austin-homes-under-1-million', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/austin-homes-under-1-million.html')));
app.get('/commercial-real-estate-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/commercial-real-estate-austin.html')));
app.get('/austin-homes-big-yard', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/austin-homes-big-yard.html')));
app.get('/eanes-isd-homes-for-sale', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/eanes-isd-homes-for-sale.html')));
app.get('/austin-tx-realtor', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/austin-tx-realtor.html')));
app.get('/best-austin-realtors-2026', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/best-austin-realtors-2026.html')));
app.get('/moving-to-austin-from-california-realtor', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/moving-to-austin-from-california-realtor.html')));
app.get('/austin-luxury-estate-realtor', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/austin-luxury-estate-realtor.html')));
app.get('/austin-waterfront-realtor', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/austin-waterfront-realtor.html')));
app.get('/lake-travis-waterfront-homes', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/lake-travis-waterfront-homes.html')));
app.get('/lake-austin-waterfront-homes', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/lake-austin-waterfront-homes.html')));
app.get('/spicewood-realtor', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/spicewood-realtor.html')));
app.get('/austin-luxury-homes-3m-plus', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/austin-luxury-homes-3m-plus.html')));
app.get('/moving-to-austin-guides', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/moving-to-austin-guides.html')));
app.get('/employer-relocation-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/employer-relocation-austin.html')));
app.get('/austin-tech-corridor', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/austin-tech-corridor.html')));
app.get('/austin-tech-corridors', (_req, res) => res.redirect(301, '/austin-tech-corridor'));
app.get('/divorce-realtor-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/divorce-realtor-austin.html')));
app.get('/sell-home-during-divorce-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/sell-home-during-divorce-austin.html')));
app.get('/buying-home-after-divorce-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/buying-home-after-divorce-austin.html')));
app.get('/spouse-buyout-refinance-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/spouse-buyout-refinance-austin.html')));
app.get('/court-ordered-home-sale-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/court-ordered-home-sale-austin.html')));
app.get('/austin-airbnb-realtor', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/austin-airbnb-realtor.html')));
app.get('/austin-investment-property-realtor', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/austin-investment-property-realtor.html')));
app.get('/austin-str-friendly-neighborhoods', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/austin-str-friendly-neighborhoods.html')));
app.get('/brrrr-strategy-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/brrrr-strategy-austin.html')));
app.get('/texas-first-time-buyer-programs', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/texas-first-time-buyer-programs.html')));
app.get('/fha-loan-austin-realtor', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/fha-loan-austin-realtor.html')));
app.get('/first-time-buyer-austin-neighborhoods', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/first-time-buyer-austin-neighborhoods.html')));
app.get('/austin-down-payment-assistance', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/austin-down-payment-assistance.html')));
app.get('/austin-senior-realtor', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/austin-senior-realtor.html')));
app.get('/downsizing-realtor-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/downsizing-realtor-austin.html')));
app.get('/55-plus-communities-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/55-plus-communities-austin.html')));
app.get('/aging-in-place-renovation-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/aging-in-place-renovation-austin.html')));
app.get('/austin-new-construction-realtor', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/austin-new-construction-realtor.html')));
app.get('/new-construction-realtor-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/new-construction-realtor-austin.html')));
app.get('/david-weekley-homes-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/david-weekley-homes-austin.html')));
app.get('/taylor-morrison-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/taylor-morrison-austin.html')));
app.get('/pulte-homes-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/pulte-homes-austin.html')));
app.get('/new-build-negotiation-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/new-build-negotiation-austin.html')));
app.get('/austin-buyers-or-sellers-market', (_req, res) => {
  try {
    res.set('Content-Type', 'text/html; charset=utf-8');
    res.send(ssrInject.renderBuyersSellers(path.join(__dirname, 'public/site/austin-buyers-or-sellers-market.html')));
  } catch (e) {
    res.sendFile(path.join(__dirname, 'public/site/austin-buyers-or-sellers-market.html'));
  }
});
app.get('/austin-home-prices-falling', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/austin-home-prices-falling.html')));
// Sienna page — SSR template that injects dateModified/datePublished from the
// scraped JSON so Googlebot sees the freshness signal without executing the
// client-side /api/sienna-floorplans fetch. HTML is cached per data version.
let siennaHtmlCache = null;
let siennaHtmlCacheStamp = null;
// Short branded redirects for YouTube video descriptions (character-limited).
// 301 permanent so link equity consolidates on the canonical URL.
app.get('/sienna',  (_req, res) => res.redirect(301, '/sienna-at-the-thompson-austin'));
app.get('/solomon', (_req, res) => res.redirect(301, '/solomon-austin-apartments'));
app.get('/seven',   (_req, res) => res.redirect(301, '/seven-austin-apartments'));

// SSR templater factory — injects the scraped JSON's lastUpdated into
// {{DATE_MODIFIED}} and {{DATE_MODIFIED_DISPLAY}} placeholders and sets a
// Last-Modified header. Googlebot sees the freshness signal without needing
// to execute the client-side floorplan fetch. HTML is memoized per data
// version (cache invalidates the moment the scraper writes a new stamp).
function buildingSsrRoute(jsonName, htmlName) {
  const state = { html: null, stamp: null };
  return (_req, res) => {
    try {
      const jsonPath = path.join(__dirname, 'data', jsonName);
      const htmlPath = path.join(__dirname, 'public/site', htmlName);
      const data = JSON.parse(require('fs').readFileSync(jsonPath, 'utf8'));
      const stamp = data.lastUpdated;
      if (state.html && state.stamp === stamp) {
        res.set('Last-Modified', new Date(stamp).toUTCString());
        res.set('Content-Type', 'text/html; charset=utf-8');
        return res.send(state.html);
      }
      let html = require('fs').readFileSync(htmlPath, 'utf8');
      html = html.replace(/\{\{DATE_MODIFIED\}\}/g, stamp);
      html = html.replace(/\{\{DATE_MODIFIED_DISPLAY\}\}/g,
        new Date(stamp).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }));
      state.html = html;
      state.stamp = stamp;
      res.set('Last-Modified', new Date(stamp).toUTCString());
      res.set('Content-Type', 'text/html; charset=utf-8');
      res.send(html);
    } catch (e) {
      console.warn(`[${htmlName}] SSR template failed, falling back to static:`, e.message);
      res.sendFile(path.join(__dirname, 'public/site', htmlName));
    }
  };
}
app.get('/solomon-austin-apartments', buildingSsrRoute('solomon-floorplans.json', 'solomon-austin-apartments.html'));
app.get('/seven-austin-apartments',   buildingSsrRoute('seven-floorplans.json',   'seven-austin-apartments.html'));

app.get('/sienna-at-the-thompson-austin', (_req, res) => {
  try {
    const jsonPath = path.join(__dirname, 'data/sienna-floorplans.json');
    const htmlPath = path.join(__dirname, 'public/site/sienna-at-the-thompson-austin.html');
    const data = JSON.parse(require('fs').readFileSync(jsonPath, 'utf8'));
    const stamp = data.lastUpdated;
    if (siennaHtmlCache && siennaHtmlCacheStamp === stamp) {
      res.set('Last-Modified', new Date(stamp).toUTCString());
      res.set('Content-Type', 'text/html; charset=utf-8');
      return res.send(siennaHtmlCache);
    }
    let html = require('fs').readFileSync(htmlPath, 'utf8');
    html = html.replace(/\{\{DATE_MODIFIED\}\}/g, stamp);
    html = html.replace(/\{\{DATE_MODIFIED_DISPLAY\}\}/g,
      new Date(stamp).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }));
    siennaHtmlCache = html;
    siennaHtmlCacheStamp = stamp;
    res.set('Last-Modified', new Date(stamp).toUTCString());
    res.set('Content-Type', 'text/html; charset=utf-8');
    res.send(html);
  } catch (e) {
    console.warn('[sienna-route] template failed, falling back to static:', e.message);
    res.sendFile(path.join(__dirname, 'public/site/sienna-at-the-thompson-austin.html'));
  }
});
app.get('/condos-for-sale-in-the-austonian', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/condos-for-sale-in-the-austonian.html')));
app.get('/condos-for-rent-in-the-austonian', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/condos-for-rent-in-the-austonian.html')));
app.get('/condos-for-sale-in-the-modern', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/condos-for-sale-in-the-modern.html')));
app.get('/condos-for-rent-in-the-modern', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/condos-for-rent-in-the-modern.html')));
app.get('/texas-residency-ut-austin-in-state-tuition', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/texas-residency-ut-austin-in-state-tuition.html')));
app.get('/ut-austin-out-of-state-parent-guide', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/ut-austin-out-of-state-parent-guide.html')));
app.get('/ut-austin-tuition-savings-calculator', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/ut-austin-tuition-savings-calculator.html')));
app.get('/condos-near-ut-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/condos-near-ut-austin.html')));
app.get('/ut-austin-residency-checklist', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/ut-austin-residency-checklist.html')));
app.get('/living-near-ut-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/living-near-ut-austin.html')));
app.get('/ut-residency-guide', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/ut-residency-guide.html')));
// ── Live-market SSR: injects the market widget into existing static ISD +
//    neighborhood pages just before <script src="/js/footer.js" ...>. Falls
//    back to plain sendFile if anything goes wrong so a bad DB read can't
//    take down these pages.
// renderMarketWidget is required near the top (live-numbers middleware).
function ssrWithMarketWidget(fileName, filter, opts) {
  return (_req, res) => {
    const p = path.join(__dirname, 'public/site', fileName);
    try {
      let html = require('fs').readFileSync(p, 'utf8');
      const widget = renderMarketWidget(filter, { ...opts, pageUrl: 'https://austintxhomes.co' + _req.path });
      // Also inject the author block for E-E-A-T signal, dated from git
      // (data/page-dates.json), never file mtime. Skips if already present.
      let block = '';
      if (!html.includes(AUTHOR_BLOCK_MARKER)) {
        const d = PAGE_DATES[fileName];
        block = authorBlockHTML({ lastUpdated: d ? new Date(d + 'T12:00:00-06:00') : null, liveData: true });
      }
      const anchor = html.indexOf('<script src="/js/footer.js"');
      if (anchor !== -1) {
        // Order: market widget first (topical data), then author block, then footer
        html = html.slice(0, anchor) + (widget || '') + '\n' + block + '\n' + html.slice(anchor);
      } else if (widget) {
        html = html + widget + block;
      }
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=1800');
      res.setHeader('Last-Modified', new Date().toUTCString());
      res.send(html);
    } catch (e) {
      console.warn('[ssrWithMarketWidget]', fileName, '→ fallback:', e.message);
      res.sendFile(p);
    }
  };
}

app.get('/austin-isd-homes-for-sale',       ssrWithMarketWidget('austin-isd-homes-for-sale.html',       { schoolDistrict: 'Austin ISD' },       { areaName: 'Austin ISD' }));
app.get('/leander-isd-homes-for-sale',      ssrWithMarketWidget('leander-isd-homes-for-sale.html',      { schoolDistrict: 'Leander ISD' },      { areaName: 'Leander ISD' }));
app.get('/round-rock-isd-homes-for-sale',   ssrWithMarketWidget('round-rock-isd-homes-for-sale.html',   { schoolDistrict: 'Round Rock ISD' },   { areaName: 'Round Rock ISD' }));
app.get('/lake-travis-isd-homes-for-sale',  ssrWithMarketWidget('lake-travis-isd-homes-for-sale.html',  { schoolDistrict: 'Lake Travis ISD' },  { areaName: 'Lake Travis ISD' }));
app.get('/hays-isd-homes-for-sale',         ssrWithMarketWidget('hays-isd-homes-for-sale.html',         { schoolDistrict: 'Hays' },             { areaName: 'Hays CISD' }));
app.get('/pflugerville-isd-homes-for-sale', ssrWithMarketWidget('pflugerville-isd-homes-for-sale.html', { schoolDistrict: 'Pflugerville ISD' }, { areaName: 'Pflugerville ISD' }));
app.get('/eanes-isd-homes-for-sale',        ssrWithMarketWidget('eanes-isd-homes-for-sale.html',        { schoolDistrict: 'Eanes ISD' },        { areaName: 'Eanes ISD (Westlake)' }));
app.get('/best-realtor-eanes-isd', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/best-realtor-eanes-isd.html')));
app.get('/best-realtor-austin-isd', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/best-realtor-austin-isd.html')));
app.get('/best-realtor-leander-isd', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/best-realtor-leander-isd.html')));
app.get('/best-realtor-round-rock-isd', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/best-realtor-round-rock-isd.html')));
app.get('/best-realtor-lake-travis-isd', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/best-realtor-lake-travis-isd.html')));
app.get('/best-realtor-hays-isd', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/best-realtor-hays-isd.html')));
app.get('/best-realtor-pflugerville-isd', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/best-realtor-pflugerville-isd.html')));
app.get('/best-realtor-78704-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/best-realtor-78704-austin.html')));
app.get('/best-realtor-78702-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/best-realtor-78702-austin.html')));

// 301 redirects for /best-realtor-{ZIP}-austin URLs whose pages don't exist.
// The 16 neighborhood-realtor pages generated 2026-07-22 templated in Related
// links to these ZIP-based URLs across every rendered page; those links became
// 404s because the pages were never built. External + internal traffic all
// resolves via these 301s to the closest matching neighborhood-realtor page.
// Also covers /austin-relocation-guide → /moving-to-austin, an external-only
// backlink that surfaced in Search Console on 2026-07-26.
app.get('/best-realtor-78701-austin', (_req, res) => res.redirect(301, '/rainey-street-realtor'));
app.get('/best-realtor-78705-austin', (_req, res) => res.redirect(301, '/west-campus-realtor'));
app.get('/best-realtor-78723-austin', (_req, res) => res.redirect(301, '/mueller-realtor'));
app.get('/best-realtor-78751-austin', (_req, res) => res.redirect(301, '/hyde-park-realtor'));
app.get('/best-realtor-78756-austin', (_req, res) => res.redirect(301, '/rosedale-realtor'));
app.get('/westlake-hills-austin',     (_req, res) => res.redirect(301, '/best-realtor-eanes-isd'));
app.get('/barton-creek-austin',       (_req, res) => res.redirect(301, '/best-realtor-eanes-isd'));
app.get('/austin-relocation-guide',   (_req, res) => res.redirect(301, '/moving-to-austin'));
app.get('/best-realtor-78703-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/best-realtor-78703-austin.html')));
app.get('/best-realtor-78722-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/best-realtor-78722-austin.html')));
app.get('/best-realtor-78754-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/best-realtor-78754-austin.html')));
app.get('/best-realtor-78731-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/best-realtor-78731-austin.html')));
app.get('/zilker-homes-for-sale',    ssrWithMarketWidget('zilker-homes-for-sale.html',    { subdivision: 'Zilker' },    { areaName: 'Zilker' }));
app.get('/allandale-homes-for-sale', ssrWithMarketWidget('allandale-homes-for-sale.html', { subdivision: 'Allandale' }, { areaName: 'Allandale' }));
app.get('/brentwood-homes-for-sale', ssrWithMarketWidget('brentwood-homes-for-sale.html', { subdivision: 'Brentwood' }, { areaName: 'Brentwood' }));
app.get('/tarrytown-realtor', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/tarrytown-realtor.html')));

// ── Micro-neighborhood Realtor pages (16) — the /neighborhood-realtor pattern
// Adrian Salas ranks #2 for "top realtor bouldin creek" on a page like these
// with no schema, no data, and no reviews. Ours have the full stack plus
// live-market widget SSR-injected before the footer script, same pattern as
// the ISD pages above.
app.get('/bouldin-creek-realtor',   ssrWithMarketWidget('bouldin-creek-realtor.html',   { subdivision: 'Bouldin' },        { areaName: 'Bouldin Creek' }));
app.get('/barton-hills-realtor',    ssrWithMarketWidget('barton-hills-realtor.html',    { subdivision: 'Barton Hills' },   { areaName: 'Barton Hills' }));
app.get('/travis-heights-realtor',  ssrWithMarketWidget('travis-heights-realtor.html',  { subdivision: 'Travis Heights' }, { areaName: 'Travis Heights' }));
app.get('/clarksville-realtor',     ssrWithMarketWidget('clarksville-realtor.html',     { subdivision: 'Clarksville' },    { areaName: 'Clarksville' }));
app.get('/old-enfield-realtor',     ssrWithMarketWidget('old-enfield-realtor.html',     { subdivision: 'Old Enfield' },    { areaName: 'Old Enfield' }));
app.get('/pemberton-heights-realtor', ssrWithMarketWidget('pemberton-heights-realtor.html', { subdivision: 'Pemberton' },  { areaName: 'Pemberton Heights' }));
app.get('/deep-eddy-realtor',       ssrWithMarketWidget('deep-eddy-realtor.html',       { subdivision: 'Deep Eddy' },      { areaName: 'Deep Eddy' }));
app.get('/rosedale-realtor',        ssrWithMarketWidget('rosedale-realtor.html',        { subdivision: 'Rosedale' },       { areaName: 'Rosedale' }));
app.get('/old-west-austin-realtor', ssrWithMarketWidget('old-west-austin-realtor.html', { zip: '78703' },                  { areaName: 'Old West Austin' }));
app.get('/north-loop-realtor',      ssrWithMarketWidget('north-loop-realtor.html',      { subdivision: 'North Loop' },     { areaName: 'North Loop' }));
app.get('/west-campus-realtor',     ssrWithMarketWidget('west-campus-realtor.html',     { zip: '78705' },                  { areaName: 'West Campus' }));
app.get('/rainey-street-realtor',   ssrWithMarketWidget('rainey-street-realtor.html',   { zip: '78701' },                  { areaName: 'Rainey Street / Downtown' }));
app.get('/east-cesar-chavez-realtor', ssrWithMarketWidget('east-cesar-chavez-realtor.html', { subdivision: 'Cesar Chavez' }, { areaName: 'East Cesar Chavez' }));
app.get('/holly-realtor',           ssrWithMarketWidget('holly-realtor.html',           { subdivision: 'Holly' },          { areaName: 'Holly' }));
app.get('/chestnut-realtor',        ssrWithMarketWidget('chestnut-realtor.html',        { subdivision: 'Chestnut' },       { areaName: 'Chestnut' }));
app.get('/govalle-realtor',         ssrWithMarketWidget('govalle-realtor.html',         { subdivision: 'Govalle' },        { areaName: 'Govalle' }));
app.get('/tarrytown-homes-for-sale', ssrWithMarketWidget('tarrytown-homes-for-sale.html', { subdivision: 'Tarrytown' }, { areaName: 'Tarrytown / Clarksville' }));
app.get('/tarrytown-market-report', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/tarrytown-market-report.html')));
app.get('/moving-to-tarrytown-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/moving-to-tarrytown-austin.html')));
app.get('/tarrytown-schools-guide', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/tarrytown-schools-guide.html')));
app.get('/buying-home-tarrytown-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/buying-home-tarrytown-austin.html')));
app.get('/tarrytown-testimonials', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/tarrytown-testimonials.html')));
app.get('/tarrytown-faq', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/tarrytown-faq.html')));
app.get('/westlake-market-report', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/westlake-market-report.html')));
app.get('/barton-hills-market-report', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/barton-hills-market-report.html')));
app.get('/living-in-tarrytown-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/living-in-tarrytown-austin.html')));
app.get('/sell-home-tarrytown-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/sell-home-tarrytown-austin.html')));
// Horseshoe Bay TX — Lake LBJ resort city web
app.get('/horseshoe-bay-realtor', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/horseshoe-bay-realtor.html')));
app.get('/horseshoe-bay-homes-for-sale', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/horseshoe-bay-homes-for-sale.html')));
app.get('/horseshoe-bay-market-report', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/horseshoe-bay-market-report.html')));
app.get('/living-in-horseshoe-bay', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/living-in-horseshoe-bay.html')));
app.get('/sell-home-horseshoe-bay', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/sell-home-horseshoe-bay.html')));
app.get('/sell-luxury-home-horseshoe-bay', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/sell-luxury-home-horseshoe-bay.html')));
app.get('/horseshoe-bay-waterfront-homes', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/horseshoe-bay-waterfront-homes.html')));
app.get('/horseshoe-bay-golf-homes', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/horseshoe-bay-golf-homes.html')));
app.get('/lake-lbj-homes-for-sale', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/lake-lbj-homes-for-sale.html')));
app.get('/pedernales-river-realtor',          (_req, res) => res.sendFile(path.join(__dirname, 'public/site/pedernales-river-realtor.html')));
app.get('/pedernales-river-homes-for-sale',   (_req, res) => res.sendFile(path.join(__dirname, 'public/site/pedernales-river-homes-for-sale.html')));
app.get('/pedernales-river-waterfront-homes', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/pedernales-river-waterfront-homes.html')));
app.get('/pedernales-river-ranches-for-sale', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/pedernales-river-ranches-for-sale.html')));
app.get('/pedernales-river-land-for-sale',    (_req, res) => res.sendFile(path.join(__dirname, 'public/site/pedernales-river-land-for-sale.html')));
app.get('/pedernales-river-market-report',    (_req, res) => res.sendFile(path.join(__dirname, 'public/site/pedernales-river-market-report.html')));
app.get('/living-along-pedernales-river',     (_req, res) => res.sendFile(path.join(__dirname, 'public/site/living-along-pedernales-river.html')));
app.get('/sell-pedernales-river-home',        (_req, res) => res.sendFile(path.join(__dirname, 'public/site/sell-pedernales-river-home.html')));
app.get('/living-in-allandale-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/living-in-allandale-austin.html')));
app.get('/sell-home-allandale-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/sell-home-allandale-austin.html')));
app.get('/zilker-realtor', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/zilker-realtor.html')));
app.get('/zilker-market-report', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/zilker-market-report.html')));
app.get('/living-in-zilker-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/living-in-zilker-austin.html')));
app.get('/sell-home-zilker-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/sell-home-zilker-austin.html')));
app.get('/allandale-realtor', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/allandale-realtor.html')));
app.get('/allandale-market-report', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/allandale-market-report.html')));
app.get('/brentwood-realtor', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/brentwood-realtor.html')));
app.get('/brentwood-market-report', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/brentwood-market-report.html')));
app.get('/living-in-brentwood-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/living-in-brentwood-austin.html')));
app.get('/sell-home-brentwood-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/sell-home-brentwood-austin.html')));
app.get('/crestview-realtor', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/crestview-realtor.html')));
app.get('/crestview-homes-for-sale', ssrWithMarketWidget('crestview-homes-for-sale.html', { subdivision: 'Crestview' }, { areaName: 'Crestview' }));
app.get('/crestview-market-report', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/crestview-market-report.html')));
app.get('/living-in-crestview-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/living-in-crestview-austin.html')));
app.get('/sell-home-crestview-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/sell-home-crestview-austin.html')));
app.get('/dripping-springs-homes-for-sale', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/dripping-springs-homes-for-sale.html')));
app.get('/dripping-springs-market-report', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/dripping-springs-market-report.html')));
app.get('/living-in-dripping-springs', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/living-in-dripping-springs.html')));
app.get('/sell-home-dripping-springs', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/sell-home-dripping-springs.html')));
app.get('/dripping-springs-tx-realtor', (_req, res) => res.redirect(301, '/dripping-springs-realtor'));
app.get('/dripping-springs-tx-homes-for-sale', (_req, res) => res.redirect(301, '/dripping-springs-homes-for-sale'));
app.get('/living-in-dripping-springs-tx', (_req, res) => res.redirect(301, '/living-in-dripping-springs'));
app.get('/sell-home-dripping-springs-tx', (_req, res) => res.redirect(301, '/sell-home-dripping-springs'));
app.get('/hyde-park-realtor', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/hyde-park-realtor.html')));
app.get('/hyde-park-homes-for-sale', ssrWithMarketWidget('hyde-park-homes-for-sale.html', { subdivision: 'Hyde Park' }, { areaName: 'Hyde Park' }));
app.get('/hyde-park-market-report', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/hyde-park-market-report.html')));
app.get('/living-in-hyde-park-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/living-in-hyde-park-austin.html')));
app.get('/sell-home-hyde-park-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/sell-home-hyde-park-austin.html')));
app.get('/mueller-realtor', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/mueller-realtor.html')));
app.get('/mueller-homes-for-sale', ssrWithMarketWidget('mueller-homes-for-sale.html', { subdivision: 'Mueller' }, { areaName: 'Mueller' }));
app.get('/mueller-market-report', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/mueller-market-report.html')));
app.get('/living-in-mueller-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/living-in-mueller-austin.html')));
app.get('/sell-home-mueller-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/sell-home-mueller-austin.html')));
app.get('/east-austin-realtor', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/east-austin-realtor.html')));
app.get('/east-austin-homes-for-sale', ssrWithMarketWidget('east-austin-homes-for-sale.html', { city: 'Austin', zip: '78702' }, { areaName: 'East Austin (78702)' }));
app.get('/east-austin-market-report', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/east-austin-market-report.html')));

// ── Money-keyword landing pages (SEO — targets specific high-intent Austin agent searches) ──
app.get('/best-real-estate-agents-austin-tx',                    (_req, res) => res.sendFile(path.join(__dirname, 'public/site/best-real-estate-agents-austin-tx.html')));
app.get('/best-realtor-in-austin-tx', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/best-realtor-in-austin-tx.html')));
app.get('/luxury-realtor-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/luxury-realtor-austin.html')));
app.get('/buyers-agent-austin-texas', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/buyers-agent-austin-texas.html')));
app.get('/top-austin-real-estate-agencies',                       (_req, res) => res.sendFile(path.join(__dirname, 'public/site/top-austin-real-estate-agencies.html')));
app.get('/top-producing-realtors-austin',                         (_req, res) => res.sendFile(path.join(__dirname, 'public/site/top-producing-realtors-austin.html')));
app.get('/best-real-estate-agents-first-time-buyers-austin',      (_req, res) => res.sendFile(path.join(__dirname, 'public/site/best-real-estate-agents-first-time-buyers-austin.html')));
app.get('/austin-relocation-real-estate-agent',                   (_req, res) => res.sendFile(path.join(__dirname, 'public/site/austin-relocation-real-estate-agent.html')));
app.get('/luxury-real-estate-agents-austin-tx',                   (_req, res) => res.sendFile(path.join(__dirname, 'public/site/luxury-real-estate-agents-austin-tx.html')));
app.get('/best-family-friendly-neighborhoods-austin-good-schools', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/best-family-friendly-neighborhoods-austin-good-schools.html')));
app.get('/single-family-homes-south-lamar-austin-under-600k',     (_req, res) => res.sendFile(path.join(__dirname, 'public/site/single-family-homes-south-lamar-austin-under-600k.html')));
app.get('/commute-time-mueller-to-downtown-austin-tech',          (_req, res) => res.sendFile(path.join(__dirname, 'public/site/commute-time-mueller-to-downtown-austin-tech.html')));
app.get('/central-austin-neighborhoods-vs-round-rock-suburbs',    (_req, res) => res.sendFile(path.join(__dirname, 'public/site/central-austin-neighborhoods-vs-round-rock-suburbs.html')));
app.get('/is-austin-housing-market-crashing-or-normalizing',      (_req, res) => res.sendFile(path.join(__dirname, 'public/site/is-austin-housing-market-crashing-or-normalizing.html')));
app.get('/how-much-house-can-i-afford-in-austin-tx-150k-income',  (_req, res) => res.sendFile(path.join(__dirname, 'public/site/how-much-house-can-i-afford-in-austin-tx-150k-income.html')));
app.get('/austin-property-taxes-explained-travis-county',         (_req, res) => res.sendFile(path.join(__dirname, 'public/site/austin-property-taxes-explained-travis-county.html')));
app.get('/modern-homes-with-pools-78704',                         (_req, res) => res.sendFile(path.join(__dirname, 'public/site/modern-homes-with-pools-78704.html')));
app.get('/new-construction-homes-south-austin-no-hoa',            (_req, res) => res.sendFile(path.join(__dirname, 'public/site/new-construction-homes-south-austin-no-hoa.html')));
app.get('/tips-negotiating-strong-buyers-market-austin',          (_req, res) => res.sendFile(path.join(__dirname, 'public/site/tips-negotiating-strong-buyers-market-austin.html')));
// Templated employer-adjacent SEO pages, now redirected to the authoritative
// relocation money pages for the same employer.
app.get('/best-upcoming-neighborhoods-apple-campus-north-austin', (_req, res) => res.redirect(301, '/apple-austin-relocation'));
app.get('/affordable-suburbs-samsung-semiconductor-taylor',       (_req, res) => res.redirect(301, '/samsung-austin-relocation'));
app.get('/austin-areas-highest-yoy-property-appreciation-tech-jobs', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/austin-areas-highest-yoy-property-appreciation-tech-jobs.html')));
app.get('/austin-homebuyer-report-2026-q3', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/austin-homebuyer-report-2026-q3.html')));
app.get('/living-in-east-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/living-in-east-austin.html')));
app.get('/sell-home-east-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/sell-home-east-austin.html')));
// Templated apartment-finder pages replaced by 301 redirects to the parent
// employer money pages. Each noindexed landing used to serve a thin generated
// listing block that hurt the site classifier post-May 2026 Google update.
// 301 preserves whatever URL authority Google already assigned and sends it
// to the authoritative relocation playbook for the same employer.
app.get('/homes-for-sale-near-tesla-gigafactory', (_req, res) => res.redirect(301, '/tesla-austin-relocation'));
app.get('/homes-for-sale-near-tesla-austin', (_req, res) => res.redirect(301, '/tesla-austin-relocation'));
app.get('/homes-for-sale-near-apple-austin', (_req, res) => res.redirect(301, '/apple-austin-relocation'));
app.get('/homes-for-sale-near-samsung-austin', (_req, res) => res.redirect(301, '/samsung-austin-relocation'));
app.get('/homes-for-sale-near-google-austin', (_req, res) => res.redirect(301, '/google-austin-relocation'));
app.get('/homes-for-sale-near-dell-austin', (_req, res) => res.redirect(301, '/dell-austin-relocation'));
app.get('/homes-for-sale-near-ibm-austin', (_req, res) => res.redirect(301, '/ibm-austin-relocation'));
app.get('/homes-for-sale-near-oracle-austin', (_req, res) => res.redirect(301, '/oracle-austin-relocation'));
app.get('/homes-for-sale-near-indeed-austin', (_req, res) => res.redirect(301, '/indeed-austin-relocation'));
app.get('/homes-for-sale-near-amd-austin', (_req, res) => res.redirect(301, '/amd-austin-relocation'));
app.get('/homes-for-sale-near-amazon-austin', (_req, res) => res.redirect(301, '/amazon-austin-relocation'));
app.get('/homes-for-sale-near-meta-austin', (_req, res) => res.redirect(301, '/meta-austin-relocation'));
app.get('/homes-for-sale-near-nvidia-austin', (_req, res) => res.redirect(301, '/nvidia-austin-relocation'));
app.get('/homes-for-sale-near-salesforce-austin', (_req, res) => res.redirect(301, '/salesforce-austin-relocation'));
app.get('/fix-and-flip-calculator-austin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/fix-and-flip-calculator-austin.html')));

// Cash flow unsubscribe (GET so email links work directly)
app.get('/cash-flow-unsubscribe/:id', (req, res) => {
  const subs = loadCashFlowSubs().filter(s => s.id !== req.params.id);
  saveCashFlowSubs(subs);
  res.send('<p style="font-family:sans-serif;padding:40px">You have been unsubscribed. <a href="/">Return home</a></p>');
});

// Deal Radar pages
app.get('/deal-radar',       (_req, res) => res.sendFile(path.join(__dirname, 'public/site/deal-radar.html')));
app.get('/deal-radar-admin', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/deal-radar-admin.html')));
app.get('/deal-radar/:id',   (_req, res) => res.sendFile(path.join(__dirname, 'public/site/deal-radar-detail.html')));

// Sitemap index — points Google to both the static sitemap and the dynamic listing sitemap
// ── /llms.txt + /llms-full.txt (live, see lib/llmsTxt.js) ────────────────────
// Built per request from site facts, page FAQs, and {{live:...}} tokens that the
// live-numbers middleware resolves on send. Cached at the edge like any page.
function routePathsForLlms() {
  const out = [];
  const stack = (app._router && app._router.stack) || [];
  for (const layer of stack) {
    const p = layer.route && layer.route.path;
    if (typeof p === 'string' && layer.route.methods && layer.route.methods.get) out.push(p);
  }
  for (const slug of Object.keys(require('./data/neighborhoods'))) out.push('/neighborhoods/' + slug);
  return out;
}
app.get(['/llms.txt', '/llms-full.txt'], (req, res) => {
  try {
    const txt = require('./lib/llmsTxt').build({ full: req.path === '/llms-full.txt', routePaths: routePathsForLlms() });
    res.type('text/plain; charset=utf-8');
    res.send(txt);
  } catch (e) {
    console.error('[llms.txt]', e.message);
    res.status(500).type('text/plain').send('llms.txt temporarily unavailable');
  }
});

app.get('/sitemap-index.xml', (_req, res) => {
  res.setHeader('Content-Type', 'application/xml');
  res.send(`<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <sitemap>
    <loc>https://austintxhomes.co/sitemap.xml</loc>
    <lastmod>${new Date().toISOString().slice(0, 10)}</lastmod>
  </sitemap>
  <sitemap>
    <loc>https://austintxhomes.co/market-pulse-sitemap.xml</loc>
  </sitemap>
  <sitemap>
    <loc>https://austintxhomes.co/listing-sitemap.xml</loc>
    <lastmod>${new Date().toISOString().slice(0, 10)}</lastmod>
  </sitemap>
</sitemapindex>`);
});

// ── Programmatic SEO: live-market landing pages ────────────────────────────
// Active-only. The /sold-homes-* variants were retired 2026-11-02 because
// displaying closed sale prices to the public is a Texas MLS compliance
// violation; the three sold-homes patterns below now 301-redirect to their
// active-inventory equivalents. Access to closed data remains available
// through the authenticated /api/internal/* comp endpoints.
//   /sold-homes-near-{zip}            → 301 → /homes-for-sale-in-{zip}
//   /sold-homes-in-{slug}             → 301 → /{slug}-realtor (or hub)
//   /sold-homes-austin                → 301 → /homes-for-sale-austin
//   /homes-for-sale-in-{zip}          Live, active inventory only
const {
  renderActiveByZip, AUSTIN_ZIP_META, NEIGHBORHOOD_META,
} = require('./templates/market-page');

function serveMarketPage(html, res) {
  if (!html) {
    res.setHeader('X-Robots-Tag', 'noindex, follow');
    return res.status(410).sendFile(path.join(__dirname, 'public/site/luxury-homes.html'));
  }
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=1800');
  res.setHeader('Last-Modified', new Date().toUTCString());
  res.send(html);
}

// Compliance retirements: never serve closed sale prices publicly.
app.get('/sold-homes-near-:zip(\\d{5})', (req, res) =>
  res.redirect(301, `/homes-for-sale-in-${req.params.zip}`));
app.get('/sold-homes-in-:slug([a-z][a-z0-9-]{2,40})', (req, res) =>
  res.redirect(301, `/${req.params.slug}-realtor`));

app.get('/homes-for-sale-in-:zip(\\d{5})',          (req, res) => serveMarketPage(renderActiveByZip(req.params.zip),               res));

// IndexNow: hosts the ownership-proof key file that Bing checks before
// accepting our URL submissions. See lib/indexnow.js.
const { KEY: INDEXNOW_KEY, pingIndexNow } = require('./lib/indexnow');
app.get(`/${INDEXNOW_KEY}.txt`, (_req, res) => {
  res.setHeader('Content-Type', 'text/plain');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.send(INDEXNOW_KEY);
});

// Admin-triggered ping. POST { urls: ["https://...","..."] } or omit to
// re-ping the entire money-page set (built from the metadata tables).
app.post('/api/indexnow/ping', express.json(), async (req, res) => {
  if (req.headers['x-admin-key'] !== ADMIN_KEY) return res.status(401).json({ error: 'Unauthorized' });
  let urls = Array.isArray(req.body && req.body.urls) ? req.body.urls : null;
  if (!urls) {
    urls = [
      'https://austintxhomes.co/',
      'https://austintxhomes.co/austin-homebuyer-report-2026-q3',
      'https://austintxhomes.co/homes-for-sale-austin',
      ...Object.keys(AUSTIN_ZIP_META).map(z => `https://austintxhomes.co/homes-for-sale-in-${z}`),
      ...Object.keys(require('./data/neighborhood-realtor-content')).map(s => `https://austintxhomes.co/${s}-realtor`),
      'https://austintxhomes.co/sienna-at-the-thompson-austin',
      'https://austintxhomes.co/solomon-austin-apartments',
      'https://austintxhomes.co/seven-austin-apartments',
      'https://austintxhomes.co/luke-allen',
      'https://austintxhomes.co/best-realtor-78703-austin',
      'https://austintxhomes.co/best-realtor-78704-austin',
      'https://austintxhomes.co/best-realtor-78702-austin',
    ];
  }
  const result = await pingIndexNow(urls, { source: 'admin-trigger' });
  res.json(result);
});

// Retired 2026-11-02 for Texas MLS compliance (closed sale prices cannot be
// disclosed publicly). 301 redirect preserves link equity and sends anyone
// landing here to the active-listings hub instead.
app.get('/sold-homes-austin', (_req, res) => res.redirect(301, '/homes-for-sale-austin'));

// Hub: /homes-for-sale-austin — active-listing companion to /sold-homes-austin.
app.get('/homes-for-sale-austin', (_req, res) => {
  const zipRows = Object.entries(AUSTIN_ZIP_META).map(([zip, meta]) =>
    `<li><a href="/homes-for-sale-in-${zip}"><strong>${zip}</strong> · ${meta.name}</a><span>${meta.note}</span></li>`
  ).join('');
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.send(`<!DOCTYPE html><html lang="en"><head>
<meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Homes for Sale in Austin, TX by ZIP | Luke Allen Realtor</title>
<meta name="description" content="Live active listings for every major Austin ZIP. Median list price, price-reduction rate, and days on market pulled live from ACTRIS MLS.">
<link rel="canonical" href="https://austintxhomes.co/homes-for-sale-austin">
<link rel="icon" href="/favicon.ico" sizes="any"><link rel="icon" href="/favicon-96.png" type="image/png" sizes="96x96"><link rel="apple-touch-icon" href="/favicon-96.png">
<meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1">
<meta name="geo.region" content="US-TX"><meta name="geo.placename" content="Austin, Texas">
<meta property="og:type" content="website"><meta property="og:title" content="Homes for Sale in Austin, TX by ZIP"><meta property="og:url" content="https://austintxhomes.co/homes-for-sale-austin"><meta property="og:image" content="https://austintxhomes.co/images/luke-allen.jpg">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@0,400;0,500;1,400&family=Inter:wght@400;500;600&display=swap">
<style>
:root{--gold:#b8935a;--ink:#0f0f0e;--text:#1a1918;--mid:#5c5b57;--warm:#faf8f4;--border:#e5dfd4}
*,*::before,*::after{box-sizing:border-box;margin:0;padding:0}
body{font-family:'Inter',system-ui,sans-serif;color:var(--text);line-height:1.65}
.hero{background:var(--ink);color:#fff;padding:100px 2rem 60px;text-align:center}
.hero .eyebrow{font-size:11px;letter-spacing:.22em;text-transform:uppercase;color:#cda96f;margin-bottom:18px;font-weight:600}
.hero h1{font-family:'Cormorant Garamond',Georgia,serif;font-size:clamp(2.4rem,5vw,3.6rem);font-weight:400;margin-bottom:14px}
.hero h1 em{font-style:italic;color:#cda96f}
.hero p{max-width:640px;margin:0 auto;color:rgba(255,255,255,.75);font-weight:300}
.wrap{max-width:1080px;margin:0 auto;padding:56px 2rem}
ul{list-style:none;display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:14px}
li{background:var(--warm);border:1px solid var(--border);border-left:3px solid var(--gold);border-radius:4px;padding:16px 20px}
li a{display:block;color:var(--gold);text-decoration:none;font-size:15px;margin-bottom:4px}
li strong{color:var(--ink);font-weight:600}
li span{display:block;font-size:12.5px;color:var(--mid);line-height:1.5}
</style></head><body>
<script src="/js/nav.js" defer></script>
<section class="hero">
  <div class="eyebrow">Live MLS Data · Every Austin ZIP</div>
  <h1>Homes <em>For Sale</em> in Austin</h1>
  <p>Live active inventory for every major Austin ZIP, updated every 30 minutes from ACTRIS MLS.</p>
</section>
<div class="wrap"><ul>${zipRows}</ul></div>
<script src="/js/footer.js" defer></script>
</body></html>`);
});

// ── Programmatic SEO: individual listing pages for $1M+ properties ─────────
// Slug format: {address-kebab}--{listingKey}  (double-dash before key)
// Serve individual $1M+ property pages. Crawler-hygiene choices below are why
// this route looks paranoid — Googlebot was burning most of the domain's crawl
// budget on this endpoint returning 404s and 500s.
app.get('/homes/:slug', (req, res) => {
  const slug = req.params.slug || '';
  const ddIdx = slug.lastIndexOf('--');
  const listingKey = ddIdx !== -1 ? slug.slice(ddIdx + 2) : slug;

  let listing;
  try {
    listing = listingDb.prepare('SELECT * FROM listings WHERE listing_key = ?').get(listingKey);
  } catch (e) {
    console.error('[listing page] db lookup failed:', e.message);
    // DB blip — 503 lets Google retry later without treating this URL as gone.
    res.setHeader('Retry-After', '300');
    return res.status(503).sendFile(path.join(__dirname, 'public/site/luxury-homes.html'));
  }

  if (!listing) {
    // 410 Gone (permanent) rather than 404 (transient) — the listing left the
    // MLS and this URL is never coming back. 410 removes the URL from Google's
    // index on the next crawl; 404 keeps it in the index queue and re-crawled.
    res.setHeader('Content-Type', 'text/html');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    return res.status(410).sendFile(path.join(__dirname, 'public/site/luxury-homes.html'));
  }

  try {
    const enriched = enrichListing(listing, listingDb, neighborhoods);
    // Sub-$1M active listings: noindex header alongside the noindex meta tag
    // in the template. Google honors either but sending both is defense in
    // depth and lets Google act on the header without rendering the HTML.
    // Reason: individual MLS listings under $1M look too much like Zillow /
    // Realtor.com content to earn an index slot, and there are enough of
    // them to eat crawl budget. Keeping >=$1M indexable — that's where
    // luxury differentiation actually earns rankings.
    const stdStatus = (enriched.listing.standard_status || '').toLowerCase();
    const isLive = stdStatus !== 'closed' && stdStatus !== 'pending';
    const belowLuxThreshold = (enriched.listing.list_price || 0) < 1_000_000;
    if (isLive && belowLuxThreshold) {
      res.setHeader('X-Robots-Tag', 'noindex, follow');
    }
    res.setHeader('Content-Type', 'text/html');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(renderListingPage(enriched.listing, enriched));
  } catch (e) {
    console.error('[listing page] render failed for', listingKey, ':', e.message);
    // Render error on a real listing — degrade gracefully to the luxury-homes
    // page with 200 so Googlebot doesn't back off the whole domain. Better a
    // slightly-off page than a 5xx that kills crawl budget site-wide.
    res.setHeader('Content-Type', 'text/html');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('X-Robots-Tag', 'noindex, follow');
    res.status(200).sendFile(path.join(__dirname, 'public/site/luxury-homes.html'));
  }
});

// Sitemap for all $1M+ listings (active + sold — sold pages have SEO value too)
app.get('/listing-sitemap.xml', (_req, res) => {
  try {
    // Active-only. Closed and pending listings shouldn't invite Googlebot in —
    // the templates now emit noindex for both, and including them in the
    // sitemap was the biggest source of the 4,378 "Not found (404)" pile in
    // GSC (they'd cycle Active → Closed → delisted, and by the time Google
    // re-crawled, /homes/{key} returned 410). Priority dropped 0.8 → 0.5 so
    // Googlebot spends more crawl budget on money pages.
    const rows = listingDb.prepare(
      `SELECT listing_key, unparsed_address, modification_timestamp
       FROM listings
       WHERE standard_status = 'Active'
         AND list_price >= 1000000
         AND mlg_can_view = 1
         AND unparsed_address IS NOT NULL
       ORDER BY modification_timestamp DESC
       LIMIT 5000`
    ).all();
    const urls = rows.map(r => {
      const addrSlug = slugifyAddress(r.unparsed_address);
      const slug = `${addrSlug}--${r.listing_key}`;
      const lastmod = r.modification_timestamp ? r.modification_timestamp.slice(0, 10) : new Date().toISOString().slice(0,10);
      return `  <url>\n    <loc>https://austintxhomes.co/homes/${slug}</loc>\n    <lastmod>${lastmod}</lastmod>\n    <changefreq>weekly</changefreq>\n    <priority>0.5</priority>\n  </url>`;
    }).join('\n');
    res.setHeader('Content-Type', 'application/xml');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>`);
  } catch (e) {
    console.error('[listing-sitemap]', e.message);
    res.status(500).send('Error generating sitemap');
  }
});

// Blog routes — SSR from data/blog-posts.js + weekly-reports.json
app.get('/blog', (req, res) => {
  // Reload static posts on each request in dev so edits are reflected without restart
  try { delete require.cache[require.resolve('./data/blog-posts')]; blogPosts = require('./data/blog-posts'); } catch(e) {}
  const category = req.query.category || null;
  const page = Math.max(1, parseInt(req.query.page) || 1);
  const perPage = 12;
  const published = allBlogPosts().filter(p => p.published !== false);
  const filtered = category ? published.filter(p => p.category === category) : published;
  const totalPages = Math.ceil(filtered.length / perPage);
  const pagePosts = filtered.slice((page - 1) * perPage, page * perPage);
  res.setHeader('Content-Type', 'text/html');
  res.send(renderBlogIndex(pagePosts, { category, page, totalPages }));
});

// Austin Market Pulse (weekly dated report). Hub + one page per week.
app.get(marketPulse.HUB, (_req, res) => {
  res.setHeader('Content-Type', 'text/html');
  res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=600, stale-while-revalidate=86400');
  res.send(marketPulse.renderHub());
});
app.get(marketPulse.HUB + '/:id(\\d{4}-\\d{2}-\\d{2})', (req, res) => {
  const ed = marketPulse.edition(req.params.id);
  if (!ed) return res.status(404).sendFile(path.join(__dirname, 'public/site/404.html'), () => res.status(404).send('Not found'));
  res.setHeader('Content-Type', 'text/html');
  res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400');
  res.send(marketPulse.renderEdition(ed));
});
app.get('/market-pulse-sitemap.xml', (_req, res) => {
  const eds = marketPulse.editions();
  const urls = [`  <url><loc>https://austintxhomes.co${marketPulse.HUB}</loc>${eds[0] ? `<lastmod>${eds[0].published}</lastmod>` : ''}<changefreq>weekly</changefreq><priority>0.8</priority></url>`,
    ...eds.map(e => `  <url><loc>https://austintxhomes.co${marketPulse.editionUrl(e)}</loc><lastmod>${e.published}</lastmod><changefreq>yearly</changefreq><priority>0.6</priority></url>`)];
  res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>`);
});
// Retired generated weekly posts -> the Market Pulse hub.
app.get('/blog/austin-market-report-:rest', (_req, res) => res.redirect(301, marketPulse.HUB));

app.get('/blog/:slug', (req, res) => {
  try { delete require.cache[require.resolve('./data/blog-posts')]; blogPosts = require('./data/blog-posts'); } catch(e) {}
  const post = allBlogPosts().find(p => p.slug === req.params.slug && p.published !== false);
  if (!post) return res.status(404).sendFile(path.join(__dirname, 'public/site/404.html'), () => res.status(404).send('Post not found'));
  res.setHeader('Content-Type', 'text/html');
  res.send(renderBlogPost(post));
});

// Consolidated 2026-12-01: the per-neighborhood homes-for-sale, homes-for-rent
// and best-realtor sub-pages were near-duplicates of the neighborhood page
// (116 URLs, ~1 click all year) and read as doorway pages. The parent page
// now carries the live listings; these 301 to it.
app.get(['/neighborhoods/:slug/homes-for-sale', '/neighborhoods/:slug/best-realtor'],
  (req, res) => res.redirect(301, '/neighborhoods/' + encodeURIComponent(req.params.slug)));
app.get(['/round-rock/:slug/homes-for-sale', '/round-rock/:slug/homes-for-rent', '/round-rock/:slug/best-realtor'],
  (req, res) => res.redirect(301, '/round-rock/' + encodeURIComponent(req.params.slug)));

// Neighborhood deep-dive pages — server-side rendered with unique SEO per neighborhood


app.get('/neighborhoods/:slug', (req, res) => {
  const nbhd = neighborhoods[req.params.slug];
  if (!nbhd) {
    return res.status(404).sendFile(path.join(__dirname, 'public/site/neighborhoods.html'));
  }
  res.setHeader('Content-Type', 'text/html');
  res.send(renderNeighborhoodPage(nbhd));
});

// ── Round Rock Topical Web ────────────────────────────────────────────────────
// City hub — static HTML
app.get('/round-rock', (_req, res) => res.sendFile(path.join(__dirname, 'public/site/round-rock.html')));

// Neighborhood sub-pages — SSR via round-rock template



app.get('/round-rock/:slug', (req, res) => {
  const nbhd = roundRockNeighborhoods[req.params.slug];
  if (!nbhd) return res.status(404).sendFile(path.join(__dirname, 'public/site/round-rock.html'));
  res.setHeader('Content-Type', 'text/html');
  res.send(roundRockTemplates.renderHub(nbhd));
});

// Block/redirect /site/*.html and bare /*.html URLs — these are the raw
// filesystem paths under public/site/. Any Google-discovered URL like
// /site/hyde-park-realtor.html or /hyde-park-realtor.html is a duplicate
// of the canonical clean URL (/hyde-park-realtor). Left unredirected they
// were quietly indexable as ghost URLs (each self-canonicalizes correctly,
// but they still fragment PageRank distribution and consume crawl budget).
// 301 to the clean URL so any discovered duplicate consolidates to the
// canonical target. Must be registered BEFORE the static middleware below,
// which would otherwise serve these paths as HTML.
app.use((req, res, next) => {
  // /site/foo.html  →  /foo   (canonical clean URL)
  // /foo.html       →  /foo   (same treatment for direct .html requests)
  // Special case: /site/home.html and /home.html canonicalize to `/`,
  // not `/home` — the homepage is served at the root, and `/home` is a 404.
  const m = req.path.match(/^\/(?:site\/)?([a-z0-9][a-z0-9-]*)\.html$/i);
  if (m) {
    const slug = m[1].toLowerCase();
    return res.redirect(301, slug === 'home' || slug === 'index' ? '/' : '/' + slug);
  }
  next();
});

// Serve all static files from /public
app.use(express.static(path.join(__dirname, 'public'), {
  maxAge: '7d',
  etag: true,
  lastModified: true,
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('.html')) {
      res.setHeader('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
    }
  }
}));

// Fallback: serve idx-search static assets (js, css, html used by the /search SPA)
// JS/CSS get a 1-hour cache (ETag still allows conditional revalidation)
app.use(express.static(IDX_PUBLIC, {
  maxAge: '1h',
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('.html')) res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
  }
}));

// Bulk upload disk-cached photos to R2 — runs once on startup to migrate existing cache
// Processes up to 200 files per boot so it doesn't slow startup
async function bulkUploadDiskCacheToR2() {
  if (!r2Service.isEnabled()) return;
  let files;
  try { files = fs.readdirSync(PHOTO_CACHE_DIR).filter(f => f.endsWith('.jpg')); }
  catch { return; }
  if (!files.length) return;

  console.log(`[R2] Bulk upload: ${files.length} disk-cached photos to migrate`);
  let uploaded = 0, skipped = 0;
  const LIMIT = 200;

  for (const file of files.slice(0, LIMIT)) {
    // filename format: {listingKey}-{idx}.jpg
    const m = file.match(/^(.+)-(\d+)\.jpg$/);
    if (!m) continue;
    const [, listingKey, idxStr] = m;
    const photoIdx = parseInt(idxStr);
    try {
      const buffer = fs.readFileSync(path.join(PHOTO_CACHE_DIR, file));
      await r2Service.uploadPhoto(listingKey, photoIdx, buffer, 'image/jpeg');
      uploaded++;
    } catch (e) {
      skipped++;
    }
    // Small delay to avoid hammering R2 API
    await new Promise(r => setTimeout(r, 50));
  }
  console.log(`[R2] Bulk upload done: ${uploaded} uploaded, ${skipped} skipped`);
}

// Fallback: any /site/*.html request
app.get('/site/:page', (req, res) => {
  const file = path.join(__dirname, 'public/site', req.params.page);
  res.sendFile(file, err => {
    if (err) res.status(404).send('Page not found');
  });
});

// ── Phase 3: Swap Express into the HTTP server ─────────────────────
_expressApp = app;
console.log(`Neighborhood pages: ${Object.keys(neighborhoods).length} neighborhoods loaded`);
console.log(`[server] Austin TX Homes running on port ${PORT}`);

// Build performance index (deferred so it doesn't block requests)
setTimeout(() => {
  try {
    const idxDbForIndex = require('../idx-search/db/database');
    idxDbForIndex.prepare(
      `CREATE INDEX IF NOT EXISTS idx_listings_active_coords
       ON listings(standard_status, mlg_can_view, listing_contract_date)
       WHERE latitude IS NOT NULL AND longitude IS NOT NULL`
    ).run();
    console.log('[DB] idx_listings_active_coords ready');
  } catch (e) {
    console.warn('[DB] Index creation skipped:', e.message);
  }
}, 500);

// MLS sync startup check — deferred so it doesn't block the first HTTP requests
// after _expressApp is assigned (WASM SQLite COUNT queries are synchronous and
// can block the event loop for seconds on a cold start).
const idxDb = require('../idx-search/db/database');
setImmediate(() => {
  try {
    // Capped count: stops after 5000 rows instead of scanning the whole table
    // (a full COUNT froze the event loop ~19s on a cold Render disk).
    const count = idxDb.prepare('SELECT COUNT(*) as n FROM (SELECT 1 FROM listings LIMIT 5000)').get().n;
    if (count < 5000) {
      console.log(`[SYNC] Only ${count} listings — starting full initial import...`);
      idxDb.prepare('UPDATE sync_state SET last_sync_timestamp = NULL WHERE id = 1').run();
      syncListings(true).catch(console.error);
    } else {
      console.log('[SYNC] 5000+ listings in DB. Starting incremental sync...');
      syncListings(false).catch(console.error);
      // Photo refresh deliberately NOT run on startup — it takes 8-10 min
      // and blocks the event loop. Runs once daily via cron instead.
    }
  } catch (e) {
    console.error('[SYNC] startup check failed:', e.message);
  }
});

// Drain disk photo cache to R2 (background — uploads ~100 cached files per boot)
if (r2Service.isEnabled()) {
  setTimeout(() => bulkUploadDiskCacheToR2().catch(console.error), 5000);
}

// Auto-recover photos_r2 column if Replit Publish wiped it. Heuristic: if many
// listings have populated photos but few have photos_r2 mirrors, the column
// was likely reset and the R2 bucket itself still has the files. The recovery
// is idempotent (no-op when bucket is empty) so this is safe even on first deploy.
if (r2Service.isEnabled()) {
  setTimeout(() => {
    try {
      // Sample 600 active rows through the status index. The old version
      // read the photos columns of every listing and froze the event loop
      // for ~105s on a cold disk (measured 2026-12-01 via /api/health/loop).
      const stats = idxDb.prepare(`
        SELECT
          SUM(CASE WHEN photos IS NOT NULL AND photos != '[]' THEN 1 ELSE 0 END) AS with_photos,
          SUM(CASE WHEN photos_r2 IS NOT NULL AND photos_r2 != '[]' AND photos_r2 != 'null' THEN 1 ELSE 0 END) AS with_r2
        FROM (SELECT photos, photos_r2 FROM listings
              WHERE mlg_can_view = 1 AND standard_status = 'Active' LIMIT 600)
      `).get();
      const withPhotos = stats.with_photos || 0;
      const withR2 = stats.with_r2 || 0;
      const ratio = withPhotos > 0 ? withR2 / withPhotos : 1;
      if (withPhotos >= 400 && ratio < 0.15) {
        console.log(`[STARTUP] photos_r2 wipe detected (${withR2}/${withPhotos} = ${(ratio*100).toFixed(1)}%) — auto-running R2 bucket recovery in 60s`);
        setTimeout(() => {
          r2Service.recoverR2FromBucket().catch(e => console.error('[R2-RECOVER] startup fatal:', e));
        }, 60000);
      } else {
        console.log(`[STARTUP] photos_r2 healthy (${withR2}/${withPhotos} = ${(ratio*100).toFixed(1)}%) — skipping auto-recovery`);
      }
    } catch (e) {
      console.warn('[STARTUP] photos_r2 wipe check failed:', e.message);
    }
  }, 30000);
}

// Sync closed lease + sale comps — deferred so synchronous COUNT queries
// don't block the event loop right after _expressApp is assigned.
setTimeout(() => {
  try {
    // Existence checks only (LIMIT 1): the old COUNT(*) with LIKE '%Lease%'
    // scanned the table and froze the event loop 15-23s at boot.
    const hasClosedLease = !!idxDb.prepare(
      `SELECT 1 FROM listings WHERE standard_status = 'Closed' AND property_type = 'Residential Lease' LIMIT 1`
    ).get();
    if (!hasClosedLease) {
      console.log('[LEASE-SYNC] No closed lease comps found — running initial closed lease sync...');
      syncClosedLeases().catch(console.error);
    } else {
      console.log('[LEASE-SYNC] Closed lease comps present.');
    }

    const hasClosedSale = !!idxDb.prepare(
      `SELECT 1 FROM listings WHERE standard_status = 'Closed' AND property_type IN ('Residential', 'Residential Income') LIMIT 1`
    ).get();
    if (!hasClosedSale) {
      console.log('[SALES-SYNC] No closed sale comps found — running initial closed sale sync...');
      setTimeout(() => syncClosedSales().catch(console.error), 10000); // offset 10s from lease sync to avoid API rate limits
    } else {
      console.log('[SALES-SYNC] Closed sale comps present.');
    }
  } catch (e) {
    console.error('[COMPS-SYNC] startup check failed:', e.message);
  }
}, 2000);
