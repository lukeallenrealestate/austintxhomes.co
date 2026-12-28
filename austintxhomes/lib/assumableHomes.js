// Data + rendering for /assumable-mortgage-homes-austin.
//
// What it does
//   Finds Active for-sale homes in the five-county Austin metro whose public
//   remarks advertise an assumable mortgage, reads the rate / loan type /
//   balance the listing agent wrote, and renders the list, the summary tables
//   and the JSON-LD for the page template.
//
// Why it is built this way
//   * The old route ran `public_remarks LIKE '%assumable%'` synchronously on
//     every uncached request: a multi-second full scan that blocked the whole
//     server. Here the scan runs in small background steps, the result is held
//     in memory for 30 minutes and persisted next to the DB, so a request never
//     waits on SQLite.
//   * The old parser took the LOWEST percentage anywhere near a loan word, so a
//     "1.79% tax rate" was published as the mortgage rate of a 5.25% loan. The
//     parser below only accepts a percentage sitting next to the assumption
//     wording, and shows "not stated" whenever it is unsure. A wrong rate on a
//     real listing is worse than a missing one.
//   * "No solar lease to assume" is not an assumable mortgage. Mentions are
//     classified one by one and a listing needs at least one real one.
//
// Everything shown is what the listing says. Nothing here is verified with a
// loan servicer, and the page says so next to every figure.

const fs = require('fs');
const path = require('path');
const listingDb = require('../../idx-search/db/database');

const METRO_COUNTIES = ['Travis', 'Williamson', 'Hays', 'Bastrop', 'Caldwell'];
const HOME_TYPES = ['Single Family Residence', 'Condominium', 'Townhouse'];
const TYPE_LABEL = { 'Single Family Residence': 'House', Condominium: 'Condo', Townhouse: 'Townhome' };

const TTL_MS = 30 * 60 * 1000;          // matches the MLS sync cadence
const MAX_DISK_AGE_MS = 48 * 3600 * 1000;
const STEP_ROWIDS = 1500;               // rowids scanned per background step
const STEP_PAUSE_MS = 120;
const SNAP_VERSION = 4;               // bump whenever the parser changes
const SNAP_FILE = path.join(
  path.dirname(listingDb.name || path.join(__dirname, '..', '..', 'idx-search', 'db', 'idx.db')),
  'assumable-snapshot.json'
);
const TZ = 'America/Chicago';

// ── remark parsing ───────────────────────────────────────────────────

const MENTION_RE = /\b(non[\s-]?)?assum(able|ptions?|es|ed|ing|e)\b/gi;
const SOLAR_RE = /solar|panel|powerwall|batter(y|ies)|sunrun|sunnova|water softener|security system|\bppa\b/i;
const HOME_LOAN_RE = /\b(va|fha|usda)\b|mortgage/i;
const LOAN_WORD_RE = /loan|mortgage|\brate\b|interest|\bnote\b|financ|lender|servicer|\bva\b|\bfha\b|\busda\b|%/i;
const NEGATION_RE = /\b(no|not|non|zero|without|never|nothing|won'?t|wouldn'?t|doesn'?t|isn'?t|cannot|can'?t)\s+(?:[\w'’/$-]+\s+){0,4}$/i;

function clean(s) {
  return String(s || '').replace(/&#160;|&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim();
}

// Sentence around an index. Periods inside numbers (2.75%) do not end one.
function sentenceAt(text, idx) {
  const isBreak = i => {
    const c = text[i];
    if (c === '!' || c === '?' || c === '\n') return true;
    if (c === '*' && text[i + 1] === '*') return true;
    if (c === '.') return !(/\d/.test(text[i - 1] || '') && /\d/.test(text[i + 1] || ''));
    return false;
  };
  let a = idx, b = idx;
  while (a > 0 && !isBreak(a - 1)) a--;
  while (b < text.length && !isBreak(b)) b++;
  return { start: a, end: b, text: text.slice(a, b) };
}

// Each "assum..." word, judged on its own sentence.
function findMentions(text) {
  const out = [];
  MENTION_RE.lastIndex = 0;
  let m, lastSolarEnd = -1e9;
  while ((m = MENTION_RE.exec(text))) {
    const idx = m.index;
    const word = m[0].toLowerCase();
    const sent = sentenceAt(text, idx);
    const before = text.slice(Math.max(sent.start, idx - 60), idx);
    const namesHomeLoan = HOME_LOAN_RE.test(sent.text);
    let ok = true;
    if (m[1]) ok = false;                                   // "non-assumable"
    else if (NEGATION_RE.test(before)) ok = false;          // "no lease to assume", "not assumable"
    else if (SOLAR_RE.test(sent.text) && !namesHomeLoan) { ok = false; lastSolarEnd = idx + m[0].length; }
    // "an assumable solar system at 1.49%. ... assuming this loan saves" is still the solar loan
    else if (idx - lastSolarEnd < 260 && !namesHomeLoan) { ok = false; lastSolarEnd = idx + m[0].length; }
    else if (!/^assumable/.test(word) && !LOAN_WORD_RE.test(sent.text)) ok = false; // "assumes $100K in site costs"
    out.push({ idx, end: idx + m[0].length, ok, sent });
  }
  return out;
}

// A number counts as the loan rate only when it sits beside the assumption
// wording and is not a down payment, a tax rate, a fee, a credit, a second
// loan or a comparison to market rates.
const RATE_AFTER_NO = /^\s*(down|financing|va funding|funding|of the|of loan|tax|commission|closing|toward|towards|in (seller|closing)|credit|concession|seller|buyer|cash ?back|off\b)/;
const RATE_PRE_NO = new RegExp('(' + [
  'below', 'under', 'less than', 'lower than', 'up to', 'as low as', 'approximately', 'over', 'above',
  'tax rate[^.%]{0,30}', 'tax(es)? (of|at|only|around|about)[^.%]{0,12}',
  'funding fee[^.%]{0,12}', 'closing costs?[^.%]{0,12}', 'commission[^.%]{0,15}',
  'second (mortgage|loan|lien)[^.%]{0,25}', "today'?s[^.%]{0,25}",
  'compared (to|with)[^.%]{0,25}', 'versus[^.%]{0,25}', '(current|market) rates[^.%]{0,12}',
  'seller (will |to |may )?(pay|contribut|credit)\\w*[^.%]{0,25}', 'buyer.?s? agent[^.%]{0,20}',
].join('|') + ')\\s*$');
const RATE_NUM_RE = /(\d{1,2}(?:\.\d{1,3})?)\s?(?:%|percent\b|(?=\s+(?:fixed\s+)?(?:interest|intrest)\s+rate))/gi;

function parseRate(text, mentions) {
  const picks = [];
  for (const mn of mentions) {
    if (!mn.ok) continue;
    const lo = Math.max(0, mn.idx - 70), hi = Math.min(text.length, mn.end + 120);
    const win = text.slice(lo, hi);
    RATE_NUM_RE.lastIndex = 0;
    let m;
    while ((m = RATE_NUM_RE.exec(win))) {
      if (!m[0].length) { RATE_NUM_RE.lastIndex++; continue; }
      const val = parseFloat(m[1]);
      if (!(val >= 1.5 && val <= 8.5)) continue;
      const at = lo + m.index, len = m[0].length;
      if (!/[%t]$/i.test(m[0]) && !/\./.test(m[1])) continue;   // a bare "3 interest rate" is too loose
      const after = text.slice(at + len, at + len + 26).toLowerCase();
      const pre = text.slice(Math.max(0, at - 40), at).toLowerCase();
      if (RATE_AFTER_NO.test(after) || RATE_PRE_NO.test(pre)) continue;
      const dist = at >= mn.end ? at - mn.end : Math.max(0, mn.idx - (at + len));
      picks.push({ val, dist });
    }
  }
  if (!picks.length) return null;
  picks.sort((a, b) => a.dist - b.dist);
  const best = picks[0];
  // A different number about as close to the wording: do not guess.
  if (picks.some(p => p.val !== best.val && p.dist - best.dist <= 12)) return null;
  return best.val;
}

const FILL = "(?:(?:a|an|the|this|seller'?s'?|sellers'?|existing|current|low|fixed|rate|30[- ]?(?:year|yr)|year|yr|[\\d.]+\\s?%)\\s+){0,6}";
const TYPE_PATTERNS = [
  new RegExp('assum\\w*\\s+' + FILL + '\\b(VA|FHA|USDA)\\b', 'gi'),           // "assumable 3.5% VA loan", "assume the seller's existing FHA mortgage"
  /assum\w*\s+(?:[\w']+\s+){0,6}?(?:existing|seller'?s'?)\s+(?:[\d.]+\s?%\s+)?\b(VA|FHA|USDA)\b\s+(?:loan|mortgage)/gi,
  /(?:existing|seller'?s'?)\s+(?:[\d.]+\s?%\s+)?\b(VA|FHA|USDA)\b\s+(?:loan|mortgage)(?:[^.!?]|\.\d){0,70}assum/gi,
  /assumable loan\W{1,4}[\d.]+\s?%\s+\b(VA|FHA|USDA)\b/gi,
];
// "VA assumable", "FHA loan is assumable", "a VA loan that is assumable". The
// words in between must be loan filler, so "USDA eligible and assumable" or
// "VA buyers ... assume" never label the loan.
const TYPE_BEFORE_RE = /\b(VA|FHA|USDA)\b[\s-]+((?:[\w'%.]+[\s-]+){0,5})assum/gi;
const TYPE_BETWEEN_OK = /^(loan|loans|mortgage|that|which|is|are|may|can|be|fully|an|a|at|with|under|below|low|rate|financing|fixed|interest|30|year|yr|[\d.]+%)$/i;
function parseLoanType(text) {
  const found = new Set();
  for (const re of TYPE_PATTERNS) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text))) found.add(m[1].toUpperCase());
  }
  TYPE_BEFORE_RE.lastIndex = 0;
  let m;
  while ((m = TYPE_BEFORE_RE.exec(text))) {
    if (m[2].trim().split(/[\s-]+/).filter(Boolean).every(w => TYPE_BETWEEN_OK.test(w))) found.add(m[1].toUpperCase());
    TYPE_BEFORE_RE.lastIndex = m.index + m[1].length;   // allow overlapping candidates
  }
  return found.size === 1 ? [...found][0] : null;          // "USDA, VA, FHA ... and assumable": say nothing
}

const AMT = '\\$\\s?(\\d{2,3}(?:,\\d{3})+|\\d{2,3}\\s?k)\\b';
const APPROX = '(?:approximately|approximate|approx\\.?|about|around|roughly|only|just)?';
const BALANCE_PATTERNS = [
  new RegExp('balance\\s+(?:of|is|at|is at)?\\s*' + APPROX + '\\s*' + AMT, 'i'),              // "balance of approximately $199,000"
  new RegExp(AMT + '\\s+(?:remaining\\s+|loan\\s+|principal\\s+|mortgage\\s+)?balance', 'i'), // "$316,000 balance"
  new RegExp('assumable\\s+(?:\\w+\\s+){0,2}(?:loan|mortgage)\\s+(?:is|of)\\s+' + APPROX + '\\s*' + AMT, 'i'),
  new RegExp(AMT + '\\s+assumable\\s+(?:\\w+\\s+)?(?:loan|mortgage)', 'i'),                   // "$207K assumable loan"
];
function parseBalance(text, mentions, price) {
  if (!mentions.some(m => m.ok)) return null;
  if (/(list|purchase|asking|sales?)\s+price\s+is\s+(the\s+)?(remaining\s+balance|what'?s\s+left|loan\s+balance|the\s+balance)/i.test(text)) {
    return { amount: price, priced: true };
  }
  for (const re of BALANCE_PATTERNS) {
    const m = re.exec(text);
    if (!m) continue;
    if (SOLAR_RE.test(text.slice(Math.max(0, m.index - 60), m.index + m[0].length + 20))) continue;
    const raw = m[1].toLowerCase();
    const amount = /k$/.test(raw) ? parseInt(raw, 10) * 1000 : parseInt(raw.replace(/,/g, ''), 10);
    if (amount >= 30000 && amount <= price * 1.02) return { amount, priced: false };
  }
  return null;
}

function quoteFor(text, mentions) {
  const mn = mentions.find(m => m.ok);
  if (!mn) return '';
  const trim = q => q.replace(/^[\s*\-–—:|,]+|[\s*\-–—:|,]+$/g, '').trim();
  let { start, end } = mn.sent;
  if (end - start < 28) end = Math.min(text.length, sentenceAt(text, Math.min(text.length - 1, end + 2)).end); // "Assumable rate - 5.75%"
  if (end - start <= 170) return trim(text.slice(start, end));
  // Long sentence: keep the part around the assumption wording, cut on word boundaries.
  let a = Math.max(start, mn.idx - 80), b = Math.min(end, mn.end + 110);
  if (a > start) { const sp = text.indexOf(' ', a); if (sp !== -1 && sp < mn.idx) a = sp + 1; }
  if (b < end) { const sp = text.lastIndexOf(' ', b); if (sp > mn.end) b = sp; }
  return (a > start ? '… ' : '') + trim(text.slice(a, b)) + (b < end ? ' …' : '');
}

function classify(remarks, price) {
  const text = clean(remarks);
  const mentions = findMentions(text);
  if (!mentions.some(m => m.ok)) return null;
  return {
    rate: parseRate(text, mentions),
    loanType: parseLoanType(text),
    balance: parseBalance(text, mentions, price),
    quote: quoteFor(text, mentions),
  };
}

// ── snapshot (background build, in-memory + disk) ────────────────────

let DATA = null;      // { builtAt, denom, rows: [...] }
let loading = false;
let triedDisk = false;

function cleanAddress(a) {
  return String(a || '').replace(/,?\s*(TX|Texas)\b.*$/i, '').replace(/\bNone\b/g, '').replace(/\b(\w+)\s+\1\b/g, '$1').replace(/\s{2,}/g, ' ').trim();
}

function loadFromDisk() {
  if (triedDisk) return false;
  triedDisk = true;
  try {
    const j = JSON.parse(fs.readFileSync(SNAP_FILE, 'utf8'));
    if (!j || j.v !== SNAP_VERSION || !Array.isArray(j.rows) || Date.now() - j.builtAt > MAX_DISK_AGE_MS) return false;
    DATA = { builtAt: j.builtAt, denom: j.denom, rows: j.rows };
    return true;
  } catch { return false; }
}

function persist() {
  try {
    const tmp = SNAP_FILE + '.' + process.pid + '.tmp';
    fs.writeFile(tmp, JSON.stringify({ v: SNAP_VERSION, ...DATA }), err => {
      if (err) return console.warn('[assumable] persist failed', err.message);
      fs.rename(tmp, SNAP_FILE, () => {});
    });
  } catch (e) { console.warn('[assumable] persist failed', e.message); }
}

function build(done) {
  if (loading) return;
  loading = true;
  const t0 = Date.now();
  let maxId = 0;
  try { maxId = listingDb.prepare('SELECT MAX(rowid) AS m FROM listings').get().m || 0; }
  catch (e) { loading = false; console.error('[assumable] build failed:', e.message); return; }

  const scan = listingDb.prepare(`
    SELECT rowid AS rid, county, property_sub_type AS st, (public_remarks LIKE '%assum%') AS hit
    FROM listings
    WHERE rowid > ? AND rowid <= ?
      AND property_type = 'Residential' AND standard_status = 'Active'
      AND mlg_can_view = 1 AND list_price >= 75000`);
  const detail = listingDb.prepare(`
    SELECT listing_key, listing_id, property_sub_type, list_price, bedrooms_total, bathrooms_total,
           living_area, year_built, unparsed_address, city, postal_code, county, public_remarks,
           list_office_name, listing_contract_date,
           (photos IS NOT NULL AND photos != '' AND photos != '[]') AS has_photo
    FROM listings WHERE rowid = ?`);

  let cursor = 0, denom = 0;
  const hits = [], rows = [];
  const fail = e => { loading = false; console.error('[assumable] build failed:', e.message); };

  const detailStep = () => {
    try {
      for (const rid of hits.splice(0, 20)) {
        const l = detail.get(rid);
        if (!l) continue;
        const c = classify(l.public_remarks, l.list_price);
        if (!c) continue;
        rows.push({
          key: l.listing_key, mls: String(l.listing_id || '').replace(/^ACT/i, ''),
          type: l.property_sub_type, price: l.list_price,
          beds: l.bedrooms_total, baths: l.bathrooms_total, sqft: l.living_area, year: l.year_built,
          address: cleanAddress(l.unparsed_address), city: l.city, zip: l.postal_code, county: l.county,
          office: l.list_office_name || '', listed: l.listing_contract_date || null, photo: !!l.has_photo,
          rate: c.rate, loan: c.loanType, balance: c.balance ? c.balance.amount : null,
          priced: !!(c.balance && c.balance.priced), quote: c.quote,
        });
      }
      if (hits.length) return setTimeout(detailStep, STEP_PAUSE_MS);
      DATA = { builtAt: Date.now(), denom, rows };
      loading = false;
      console.log(`[assumable] built: ${rows.length} of ${denom} metro homes in ${Date.now() - t0}ms`);
      persist();
      if (done) done();
    } catch (e) { fail(e); }
  };

  const scanStep = () => {
    try {
      for (const r of scan.all(cursor, cursor + STEP_ROWIDS)) {
        if (!METRO_COUNTIES.includes(r.county) || !HOME_TYPES.includes(r.st)) continue;
        denom++;
        if (r.hit) hits.push(r.rid);
      }
      cursor += STEP_ROWIDS;
      if (cursor < maxId) return setTimeout(scanStep, STEP_PAUSE_MS);
      detailStep();
    } catch (e) { fail(e); }
  };
  setTimeout(scanStep, 0);
}

// Never blocks. Returns whatever is in memory (possibly null on a first boot)
// and starts a background refresh when the copy is missing or older than TTL.
function getData() {
  if (!DATA) loadFromDisk();
  if (!DATA || Date.now() - DATA.builtAt > TTL_MS) build();
  return DATA;
}
function warm() { getData(); }
function isReady() { return !!DATA; }

// ── summary numbers ──────────────────────────────────────────────────

const BANDS = [
  { id: 'u3', label: 'Under 3%', test: r => r < 3 },
  { id: '3', label: '3% to 3.99%', test: r => r >= 3 && r < 4 },
  { id: '4', label: '4% to 4.99%', test: r => r >= 4 && r < 5 },
  { id: '5', label: '5% and up', test: r => r >= 5 },
];
function bandOf(rate) { return rate == null ? 'ns' : BANDS.find(b => b.test(rate)).id; }

function median(a) {
  if (!a.length) return null;
  const s = a.slice().sort((x, y) => x - y), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function summarize(d) {
  const rows = d.rows;
  const rated = rows.filter(r => r.rate != null);
  const by = (fn) => rows.reduce((o, r) => { const k = fn(r); (o[k] = o[k] || []).push(r); return o; }, {});
  const byBand = by(r => bandOf(r.rate));
  const byLoan = by(r => r.loan || 'ns');
  const byCounty = by(r => r.county);
  const byCity = by(r => r.city);
  return {
    count: rows.length, denom: d.denom,
    share: d.denom ? (rows.length / d.denom * 100) : 0,
    rated: rated.length,
    minRate: rated.length ? Math.min(...rated.map(r => r.rate)) : null,
    medRate: median(rated.map(r => r.rate)),
    under4: rated.filter(r => r.rate < 4).length,
    under3: rated.filter(r => r.rate < 3).length,
    balanceStated: rows.filter(r => r.balance != null).length,
    medPrice: median(rows.map(r => r.price)),
    minPrice: rows.length ? Math.min(...rows.map(r => r.price)) : null,
    byBand, byLoan, byCounty,
    topCities: Object.entries(byCity).sort((a, b) => b[1].length - a[1].length).slice(0, 6).map(([c, l]) => ({ city: c, n: l.length })),
    builtAt: d.builtAt,
  };
}

// ── rendering ────────────────────────────────────────────────────────

const esc = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const money = n => '$' + Math.round(n).toLocaleString('en-US');
const moneyShort = n => n >= 1e6 ? '$' + (n / 1e6).toFixed(2).replace(/\.?0+$/, '') + 'M' : '$' + Math.round(n / 1000) + 'K';
const pct = r => String(r) + '%';
const slugify = s => String(s || '').toLowerCase().replace(/[^a-z0-9\s-]/g, '').trim().replace(/\s+/g, '-').replace(/-+/g, '-');
const homeUrl = r => `/homes/${slugify(r.address)}--${r.key}`;
const plural = (n, one, many) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

function dateLong(ts) { return new Date(ts).toLocaleDateString('en-US', { timeZone: TZ, month: 'long', day: 'numeric', year: 'numeric' }); }
function dateTime(ts) { return new Date(ts).toLocaleString('en-US', { timeZone: TZ, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' CT'; }
function dateIso(ts) { return new Date(ts).toLocaleDateString('en-CA', { timeZone: TZ }); }

function sortRows(rows) {
  return rows.slice().sort((a, b) => {
    if (a.rate != null && b.rate != null) return a.rate - b.rate || a.price - b.price;
    if (a.rate != null) return -1;
    if (b.rate != null) return 1;
    return a.price - b.price;
  });
}

const FIRST_PAGE = 18;

function card(r, i) {
  const where = [r.address, r.city].filter(Boolean).join(', ');
  const specs = [
    r.beds ? `${r.beds} bd` : '', r.baths ? `${r.baths} ba` : '',
    r.sqft ? `${Number(r.sqft).toLocaleString('en-US')} sq ft` : '',
    r.year ? `built ${r.year}` : '', TYPE_LABEL[r.type] || '',
  ].filter(Boolean).join(' · ');
  const loanLabel = r.loan ? `${r.loan} loan` : 'Loan type not stated';
  const rateHtml = r.rate != null
    ? `<span class="am-rate">${esc(r.rate)}<i>%</i></span><span class="am-rate-cap">rate stated in listing</span>`
    : `<span class="am-rate am-rate-ns">Rate</span><span class="am-rate-cap">not stated in listing</span>`;
  let bal = '';
  if (r.priced) bal = `<p class="am-bal"><b>Priced at the loan balance.</b> The listing says the asking price equals what is left on the loan.</p>`;
  else if (r.balance != null) bal = `<p class="am-bal"><b>Balance stated: about ${money(r.balance)}.</b> At the asking price, the buyer covers about ${money(r.price - r.balance)}.</p>`;
  const img = r.photo
    ? `<img src="/api/properties/photos/${esc(r.key)}/0" alt="${esc(where)}, assumable mortgage home" loading="lazy" width="320" height="240" onerror="this.outerHTML='&lt;span class=&quot;am-noimg&quot;&gt;Photo on listing page&lt;/span&gt;'" />`
    : `<span class="am-noimg">Photo on listing page</span>`;
  return `<article class="am-card${i >= FIRST_PAGE ? ' am-more' : ''}" data-rate="${r.rate == null ? '' : r.rate}" data-band="${bandOf(r.rate)}" data-loan="${r.loan || 'ns'}" data-county="${esc(r.county)}" data-price="${r.price}" data-bal="${r.balance == null ? '' : r.balance}" data-mls="${esc(r.mls)}" data-addr="${esc(where)}">
 <a class="am-photo" href="${homeUrl(r)}" aria-label="${esc(where)}">${img}</a>
 <div class="am-main">
  <div class="am-top">
   <div class="am-ratebox">${rateHtml}</div>
   <div class="am-pricebox"><span class="am-price">${money(r.price)}</span><span class="am-loan">${esc(loanLabel)}</span></div>
  </div>
  <h3 class="am-addr"><a href="${homeUrl(r)}">${esc(where)}</a></h3>
  <p class="am-specs">${esc(specs)}${r.county ? ` · ${esc(r.county)} County` : ''}</p>
  ${r.quote ? `<p class="am-quote">&ldquo;${esc(r.quote)}&rdquo;</p>` : ''}
  ${bal}
  <div class="am-foot">
   <span class="am-src">MLS&nbsp;#${esc(r.mls)}${r.office ? ` · Listed by ${esc(r.office)}` : ''}</span>
   <span class="am-acts"><button type="button" class="am-ask" data-act="ask">Get the balance</button><button type="button" class="am-run" data-act="run">Run the payment</button></span>
  </div>
 </div>
</article>`;
}

function listHtml(d) {
  const rows = sortRows(d.rows);
  if (!rows.length) {
    return `<div class="am-empty"><strong>No Austin-area listing mentions an assumable mortgage right now.</strong> They come and go weekly. Leave your email below and I will send the next one that is listed.</div>`;
  }
  const more = rows.length > FIRST_PAGE
    ? `<div class="am-morewrap"><button type="button" id="amShowAll" class="am-showall">Show all ${rows.length} homes</button></div>` : '';
  return rows.map(card).join('\n') + '\n' + more;
}

function bandTable(s) {
  const line = (label, list) => {
    if (!list || !list.length) return '';
    const prices = list.map(r => r.price);
    return `<tr><th scope="row">${label}</th><td>${list.length}</td><td>${money(Math.min(...prices))}</td><td>${money(median(prices))}</td></tr>`;
  };
  return `<table class="am-table">
 <caption>Assumable mortgage listings in the Austin metro by stated rate, ${dateLong(s.builtAt)}</caption>
 <thead><tr><th scope="col">Rate stated in the listing</th><th scope="col">Homes</th><th scope="col">Lowest asking price</th><th scope="col">Median asking price</th></tr></thead>
 <tbody>
 ${BANDS.map(b => line(b.label, s.byBand[b.id])).join('\n ')}
 ${line('Rate not stated', s.byBand.ns)}
 </tbody>
</table>`;
}

function loanTable(s) {
  const line = (label, list) => {
    if (!list || !list.length) return '';
    const rates = list.filter(r => r.rate != null).map(r => r.rate);
    return `<tr><th scope="row">${label}</th><td>${list.length}</td><td>${rates.length ? pct(Math.min(...rates)) + ' to ' + pct(Math.max(...rates)) : 'not stated'}</td></tr>`;
  };
  return `<table class="am-table">
 <caption>By loan type named in the listing</caption>
 <thead><tr><th scope="col">Loan type</th><th scope="col">Homes</th><th scope="col">Stated rates</th></tr></thead>
 <tbody>
 ${line('VA', s.byLoan.VA)}
 ${line('FHA', s.byLoan.FHA)}
 ${line('USDA', s.byLoan.USDA)}
 ${line('Not stated', s.byLoan.ns)}
 </tbody>
</table>`;
}

function countyTable(s) {
  const rows = METRO_COUNTIES.map(c => [c, s.byCounty[c] || []]).filter(x => x[1].length).sort((a, b) => b[1].length - a[1].length);
  return `<table class="am-table">
 <caption>By county</caption>
 <thead><tr><th scope="col">County</th><th scope="col">Homes</th><th scope="col">Lowest stated rate</th></tr></thead>
 <tbody>
 ${rows.map(([c, l]) => { const rt = l.filter(r => r.rate != null).map(r => r.rate); return `<tr><th scope="row">${c}</th><td>${l.length}</td><td>${rt.length ? pct(Math.min(...rt)) : 'not stated'}</td></tr>`; }).join('\n ')}
 </tbody>
</table>`;
}

// One plain-text answer, reused by the hero, the FAQ and the FAQ schema so the
// three can never disagree.
function answerText(s) {
  const loans = ['VA', 'FHA', 'USDA'].filter(t => s.byLoan[t]).map(t => `${s.byLoan[t].length} name ${t === 'FHA' ? 'an' : 'a'} ${t} loan`);
  const cities = s.topCities.slice(0, 4).map(c => `${c.city} (${c.n})`).join(', ');
  let t = `As of ${dateLong(s.builtAt)}, ${plural(s.count, 'home', 'homes')} for sale in the Austin metro ${s.count === 1 ? 'advertises' : 'advertise'} an assumable mortgage in ${s.count === 1 ? 'its' : 'their'} MLS listing. `;
  if (s.denom) t += `That is ${s.share < 1 ? s.share.toFixed(1) : Math.round(s.share)}% of the ${s.denom.toLocaleString('en-US')} houses, condos and townhomes on the market across Travis, Williamson, Hays, Bastrop and Caldwell counties. `;
  if (s.rated) t += `${s.rated} of them state the rate, from ${pct(s.minRate)} up, and ${s.under4} are below 4%. `;
  if (loans.length) t += `${loans.join(', ').replace(/, ([^,]*)$/, ' and $1')}. `;
  if (cities) t += `The most are in ${cities}.`;
  return t.trim();
}

function itemListLd(d) {
  const rows = sortRows(d.rows).slice(0, 40);
  return JSON.stringify({
    '@context': 'https://schema.org', '@type': 'ItemList',
    name: 'Austin metro homes for sale that advertise an assumable mortgage',
    numberOfItems: d.rows.length,
    itemListElement: rows.map((r, i) => ({
      '@type': 'ListItem', position: i + 1,
      url: 'https://austintxhomes.co' + homeUrl(r),
      name: `${r.address}, ${r.city}, TX${r.rate != null ? `: ${r.rate}% assumable ${r.loan ? r.loan + ' ' : ''}loan stated in listing` : ': assumable loan advertised'}`,
    })),
  });
}

// Live question-and-answer pairs. The same text feeds the visible FAQ and the
// FAQ schema, so the two cannot disagree.
function liveFaqs(s) {
  const out = [['How many homes in Austin have an assumable mortgage right now?', answerText(s) + ' The count updates from the MLS through the day.']];
  const typed = (t, extra) => {
    const list = s.byLoan[t];
    if (!list || !list.length) return;
    const rates = list.filter(r => r.rate != null).map(r => r.rate);
    const cities = Object.entries(list.reduce((o, r) => { o[r.city] = (o[r.city] || 0) + 1; return o; }, {})).sort((x, y) => y[1] - x[1]).slice(0, 3).map(([c]) => c);
    out.push([`Are there homes for sale in Austin with an assumable ${t} loan?`,
      `Yes. As of ${dateLong(s.builtAt)}, ${plural(list.length, 'home', 'homes')} for sale in the Austin metro ${list.length === 1 ? 'advertises' : 'advertise'} an assumable ${t} loan in the MLS listing.` +
      (rates.length ? ` ${rates.length === list.length ? 'They state' : `${rates.length} of them state`} the rate, from ${pct(Math.min(...rates))} to ${pct(Math.max(...rates))}.` : '') +
      ` Asking prices start at ${money(Math.min(...list.map(r => r.price)))}, and the most are in ${cities.join(', ').replace(/, ([^,]*)$/, ' and $1')}. ${extra}`]);
  };
  typed('FHA', 'The buyer has to qualify with the loan servicer and live in the home. Use the FHA filter on this page to see them.');
  typed('VA', 'A buyer does not have to be a veteran to take one over, though some sellers ask for one. Use the VA filter on this page to see them.');
  return out;
}

/**
 * Fill the page template. `ready` is false only on a first-ever boot before the
 * background scan finishes; the page then reads correctly without numbers and
 * the route must not let it be cached.
 */
function render(template) {
  const d = getData();
  const ready = !!d;
  let h = template;
  const put = (marker, html) => { h = h.split(marker).join(html); };

  if (!ready) {
    put('<!-- __AM_STRIP__ -->', '<span class="dot"></span><span>Live list from the Austin MLS</span>');
    put('<!-- __AM_ANSWER__ -->', 'This page lists every home for sale in the Austin metro whose MLS listing advertises an assumable mortgage, with the rate and loan type the listing states.');
    put('<!-- __AM_LISTINGS__ -->', '<div class="am-empty"><strong>The list is refreshing from the MLS.</strong> Reload in a minute, or send me your price range below and I will email you the current list.</div>');
    put('<!-- __AM_TABLES__ -->', '');
    put('<!-- __AM_BALANCE_COUNT__ -->', 'Only a handful of listings state the balance.');
    put('<!-- __AM_FAQ_LIVE__ -->', '');
    put('<!-- __AM_TYPES__ -->', '');
    put('/* __AM_FAQ_LIVE_LD__ */', '');
    put('/* __AM_ITEMLIST_LD__ */', '{"@context":"https://schema.org","@type":"ItemList","name":"Austin metro homes for sale that advertise an assumable mortgage","itemListElement":[]}');
    put('__AM_COUNT__', '');
    put('__AM_TITLE__', 'Assumable Mortgage Homes for Sale in Austin (FHA &amp; VA)');
    put('__AM_UPDATED__', 'through the day');
    put('__AM_LASTMOD__', dateIso(Date.now()));
    return { html: h, ready };
  }

  const s = summarize(d);
  const strip = `<span class="dot"></span><span><strong>${plural(s.count, 'home', 'homes')}</strong> listed today${s.minRate != null ? ` · stated rates from <strong>${pct(s.minRate)}</strong>` : ''}${s.under4 ? ` · <strong>${s.under4}</strong> under 4%` : ''}</span>`;
  const balanceCount = s.balanceStated
    ? `Of the ${s.count} listings on this page today, only ${s.balanceStated} ${s.balanceStated === 1 ? 'states' : 'state'} the balance.`
    : `None of the ${s.count} listings on this page today states the balance.`;
  const tables = `<div class="am-tables">${bandTable(s)}<div class="am-tables-2">${loanTable(s)}${countyTable(s)}</div></div>`;
  const faqs = liveFaqs(s);
  const faqLive = faqs.map(([q, a]) => `<details class="am-faq-item"><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join('\n  ');
  const n = t => (s.byLoan[t] || []).length;
  const types = `<p class="am-types">${[['FHA', 'fha'], ['VA', 'va']].filter(([t]) => n(t)).map(([t, h]) => `<a href="#${h}"><strong>${n(t)}</strong> with an assumable ${t} loan</a>`).join('')}${n('ns') ? `<span><strong>${n('ns')}</strong> where the listing does not name the loan type</span>` : ''}</p>`;

  put('<!-- __AM_STRIP__ -->', strip);
  put('<!-- __AM_ANSWER__ -->', esc(answerText(s)));
  put('<!-- __AM_LISTINGS__ -->', listHtml(d));
  put('<!-- __AM_TABLES__ -->', tables);
  put('<!-- __AM_BALANCE_COUNT__ -->', balanceCount);
  put('<!-- __AM_FAQ_LIVE__ -->', faqLive);
  put('/* __AM_FAQ_LIVE_LD__ */', faqs.map(([q, a]) => JSON.stringify({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } }) + ',').join('\n   '));
  put('<!-- __AM_TYPES__ -->', types);
  put('/* __AM_ITEMLIST_LD__ */', itemListLd(d));
  put('__AM_COUNT__', String(s.count));
  put('__AM_TITLE__', `${s.count} Assumable Mortgage Homes for Sale in Austin (FHA &amp; VA)`);
  put('__AM_UPDATED__', dateTime(s.builtAt));
  put('__AM_LASTMOD__', dateIso(s.builtAt));
  return { html: h, ready };
}

module.exports = { render, warm, isReady, getData, classify, summarize, METRO_COUNTIES, HOME_TYPES };
