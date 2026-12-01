require('dotenv').config({ path: require('path').join(__dirname, '../.env') });
const fetch = require('node-fetch');
const db = require('../db/database');
const fs = require('fs');
const path = require('path');

const PHOTO_CACHE_DIR = path.join(__dirname, '../cache/photos');

const BASE_URL = 'https://api.mlsgrid.com/v2';
const SYSTEM = process.env.MLSGRID_ORIGINATING_SYSTEM || 'actris';
const TOKEN = process.env.MLSGRID_ACCESS_TOKEN;

const HEADERS = {
  Authorization: `Bearer ${TOKEN}`,
  'Accept-Encoding': 'gzip'
};

// Fields to select from MLS GRID (reduces payload)
const SELECT_FIELDS = [
  'ListingKey', 'ListingId', 'StandardStatus', 'PropertyType', 'PropertySubType',
  'ListPrice', 'BedroomsTotal', 'BathroomsTotalInteger', 'BathroomsFull', 'BathroomsHalf',
  'LivingArea', 'LotSizeAcres', 'LotSizeSquareFeet', 'YearBuilt', 'GarageSpaces',
  'UnparsedAddress', 'StreetNumber', 'StreetName', 'UnitNumber',
  'City', 'StateOrProvince', 'PostalCode', 'CountyOrParish',
  'SubdivisionName', 'Latitude', 'Longitude',
  'PublicRemarks', 'ListAgentFullName', 'ListAgentDirectPhone', 'ListAgentEmail',
  'ListOfficeName', 'ElementarySchool', 'MiddleOrJuniorSchool', 'HighSchool',
  'DaysOnMarket', 'ListingContractDate', 'CloseDate', 'ClosePrice',
  'OriginalListPrice', 'PreviousListPrice', 'PriceChangeTimestamp',
  'ModificationTimestamp', 'PhotosChangeTimestamp', 'MlgCanView', 'MlgCanUse',
  'PoolFeatures', 'WaterfrontYN', 'NewConstructionYN', 'StoriesTotal',
  'ParkingTotal', 'AssociationFee', 'AssociationFeeFrequency', 'TaxAnnualAmount',
  'BuilderName'
].join(',');

// Upsert preserves photos_r2 (Cloudflare R2 mirror URLs) across syncs.
// INSERT OR REPLACE would wipe photos_r2 to NULL every cycle, defeating the
// CDN cache and causing the persistent "No Photo" cards on /search.
// photos_r2 is only cleared when MLS reports a newer photos_change_timestamp,
// signaling that the cached R2 mirrors are stale and must re-mirror.
const upsertListing = db.prepare(`
  INSERT INTO listings (
    listing_key, listing_id, standard_status, property_type, property_sub_type,
    list_price, bedrooms_total, bathrooms_total, bathrooms_full, bathrooms_half,
    living_area, lot_size_acres, lot_size_sqft, year_built, garage_spaces,
    unparsed_address, street_number, street_name, unit_number,
    city, state_or_province, postal_code, county, subdivision_name,
    latitude, longitude, public_remarks,
    list_agent_full_name, list_agent_direct_phone, list_agent_email, list_office_name,
    elementary_school, middle_school, high_school, school_district,
    days_on_market, listing_contract_date, close_date, close_price,
    original_list_price, previous_list_price, price_change_timestamp,
    modification_timestamp, photos_change_timestamp, mlg_can_view,
    photos, pool_features, waterfront_yn, new_construction_yn,
    stories, parking_total, association_fee, association_fee_frequency,
    tax_annual_amount, builder_name, raw_data, synced_at
  ) VALUES (
    @listing_key, @listing_id, @standard_status, @property_type, @property_sub_type,
    @list_price, @bedrooms_total, @bathrooms_total, @bathrooms_full, @bathrooms_half,
    @living_area, @lot_size_acres, @lot_size_sqft, @year_built, @garage_spaces,
    @unparsed_address, @street_number, @street_name, @unit_number,
    @city, @state_or_province, @postal_code, @county, @subdivision_name,
    @latitude, @longitude, @public_remarks,
    @list_agent_full_name, @list_agent_direct_phone, @list_agent_email, @list_office_name,
    @elementary_school, @middle_school, @high_school, @school_district,
    @days_on_market, @listing_contract_date, @close_date, @close_price,
    @original_list_price, @previous_list_price, @price_change_timestamp,
    @modification_timestamp, @photos_change_timestamp, @mlg_can_view,
    @photos, @pool_features, @waterfront_yn, @new_construction_yn,
    @stories, @parking_total, @association_fee, @association_fee_frequency,
    @tax_annual_amount, @builder_name, @raw_data, CURRENT_TIMESTAMP
  )
  ON CONFLICT(listing_key) DO UPDATE SET
    listing_id = excluded.listing_id,
    standard_status = excluded.standard_status,
    property_type = excluded.property_type,
    property_sub_type = excluded.property_sub_type,
    list_price = excluded.list_price,
    bedrooms_total = excluded.bedrooms_total,
    bathrooms_total = excluded.bathrooms_total,
    bathrooms_full = excluded.bathrooms_full,
    bathrooms_half = excluded.bathrooms_half,
    living_area = excluded.living_area,
    lot_size_acres = excluded.lot_size_acres,
    lot_size_sqft = excluded.lot_size_sqft,
    year_built = excluded.year_built,
    garage_spaces = excluded.garage_spaces,
    unparsed_address = excluded.unparsed_address,
    street_number = excluded.street_number,
    street_name = excluded.street_name,
    unit_number = excluded.unit_number,
    city = excluded.city,
    state_or_province = excluded.state_or_province,
    postal_code = excluded.postal_code,
    county = excluded.county,
    subdivision_name = excluded.subdivision_name,
    latitude = excluded.latitude,
    longitude = excluded.longitude,
    public_remarks = excluded.public_remarks,
    list_agent_full_name = excluded.list_agent_full_name,
    list_agent_direct_phone = excluded.list_agent_direct_phone,
    list_agent_email = excluded.list_agent_email,
    list_office_name = excluded.list_office_name,
    elementary_school = excluded.elementary_school,
    middle_school = excluded.middle_school,
    high_school = excluded.high_school,
    school_district = excluded.school_district,
    days_on_market = excluded.days_on_market,
    listing_contract_date = excluded.listing_contract_date,
    close_date = excluded.close_date,
    close_price = excluded.close_price,
    original_list_price = excluded.original_list_price,
    previous_list_price = excluded.previous_list_price,
    price_change_timestamp = excluded.price_change_timestamp,
    modification_timestamp = excluded.modification_timestamp,
    mlg_can_view = excluded.mlg_can_view,
    photos = excluded.photos,
    pool_features = excluded.pool_features,
    waterfront_yn = excluded.waterfront_yn,
    new_construction_yn = excluded.new_construction_yn,
    stories = excluded.stories,
    parking_total = excluded.parking_total,
    association_fee = excluded.association_fee,
    association_fee_frequency = excluded.association_fee_frequency,
    tax_annual_amount = excluded.tax_annual_amount,
    builder_name = excluded.builder_name,
    raw_data = excluded.raw_data,
    photos_r2 = CASE
      WHEN excluded.photos_change_timestamp IS NOT NULL
       AND listings.photos_change_timestamp IS NOT NULL
       AND excluded.photos_change_timestamp > listings.photos_change_timestamp
        THEN NULL
      ELSE listings.photos_r2
    END,
    photos_change_timestamp = excluded.photos_change_timestamp,
    synced_at = CURRENT_TIMESTAMP
`);

const deleteListing = db.prepare(`DELETE FROM listings WHERE listing_key = ?`);
const updateSyncState = db.prepare(`
  UPDATE sync_state SET last_sync_timestamp = ?, last_sync_at = CURRENT_TIMESTAMP,
  total_synced = total_synced + ? WHERE id = 1
`);

// ACTRIS leaves StoriesTotal blank; the story count lives in the RESO
// `Levels` lookup list ("One", "One and One Half", "Two", "Three Or More",
// "Multi/Split"). Collapse it to a number for the search filter: 1, 1.5, 2
// or 3 (3 means three or more). Split-levels count as 2 since they have
// stairs. Keep this in sync with the backfill in db/database.js.
const LEVEL_STORIES = { 'One': 1, 'One and One Half': 1.5, 'Two': 2, 'Multi/Split': 2, 'Three Or More': 3 };
function levelsToStories(levels) {
  const list = Array.isArray(levels) ? levels : (levels ? [levels] : []);
  let max = null;
  for (const l of list) {
    const n = LEVEL_STORIES[l];
    if (n != null && (max == null || n > max)) max = n;
  }
  return max;
}

function mapListing(p) {
  const photos = (p.Media || [])
    .filter(m => m.MediaCategory === 'Photo' || !m.MediaCategory)
    .sort((a, b) => {
      if (a.PreferredPhotoYN && !b.PreferredPhotoYN) return -1;
      if (!a.PreferredPhotoYN && b.PreferredPhotoYN) return 1;
      return (a.Order || 0) - (b.Order || 0);
    })
    .map(m => m.MediaURL)
    .filter(Boolean);

  return {
    listing_key: p.ListingKey,
    listing_id: p.ListingId || null,
    standard_status: p.StandardStatus || null,
    property_type: p.PropertyType || null,
    property_sub_type: Array.isArray(p.PropertySubType) ? p.PropertySubType[0] : (p.PropertySubType || null),
    list_price: p.ListPrice || null,
    bedrooms_total: p.BedroomsTotal || null,
    bathrooms_total: p.BathroomsTotalInteger || null,
    bathrooms_full: p.BathroomsFull || null,
    bathrooms_half: p.BathroomsHalf || null,
    living_area: p.LivingArea || null,
    lot_size_acres: p.LotSizeAcres || null,
    lot_size_sqft: p.LotSizeSquareFeet || null,
    year_built: p.YearBuilt || null,
    garage_spaces: p.GarageSpaces || null,
    unparsed_address: p.UnparsedAddress || null,
    street_number: p.StreetNumber || null,
    street_name: p.StreetName || null,
    unit_number: p.UnitNumber || null,
    city: p.City || null,
    state_or_province: p.StateOrProvince || null,
    postal_code: p.PostalCode || null,
    county: p.CountyOrParish || null,
    subdivision_name: p.SubdivisionName || null,
    latitude: p.Latitude || null,
    longitude: p.Longitude || null,
    public_remarks: p.PublicRemarks || null,
    list_agent_full_name: p.ListAgentFullName || null,
    list_agent_direct_phone: p.ListAgentDirectPhone || null,
    list_agent_email: p.ListAgentEmail || null,
    list_office_name: p.ListOfficeName || null,
    elementary_school: p.ElementarySchool || null,
    middle_school: p.MiddleOrJuniorSchool || null,
    high_school: p.HighSchool || null,
    school_district: p.SchoolDistrict || p.HighSchoolDistrict || null,
    days_on_market: p.DaysOnMarket || null,
    listing_contract_date: p.ListingContractDate || null,
    // MLS GRID / ACTRIS doesn't expose ClosePrice/CloseDate on the IDX feed.
    // Fall back to MajorChangeTimestamp (when status flipped to Closed) and last list price.
    close_date: p.CloseDate
      || (p.StandardStatus === 'Closed' ? (p.MajorChangeTimestamp || p.ACT_LastChangeTimestamp || null) : null),
    close_price: p.ClosePrice
      || (p.StandardStatus === 'Closed' ? (p.ListPrice || p.OriginalListPrice || null) : null),
    // Price-history anchors. ACTRIS ships these as top-level RESO fields.
    // OriginalListPrice = first ask ever assigned to this listing_key.
    // PreviousListPrice = the ask immediately before the current one (only
    // present after at least one price change). PriceChangeTimestamp marks
    // when the current list_price took effect.
    original_list_price: p.OriginalListPrice || null,
    previous_list_price: p.PreviousListPrice || null,
    price_change_timestamp: p.PriceChangeTimestamp || null,
    modification_timestamp: p.ModificationTimestamp || null,
    photos_change_timestamp: p.PhotosChangeTimestamp || null,
    mlg_can_view: p.MlgCanView ? 1 : 0,
    photos: JSON.stringify(photos),
    pool_features: Array.isArray(p.PoolFeatures) ? p.PoolFeatures.join(', ') : (p.PoolFeatures || null),
    waterfront_yn: p.WaterfrontYN ? 1 : 0,
    new_construction_yn: p.NewConstructionYN ? 1 : 0,
    stories: p.StoriesTotal || levelsToStories(p.Levels),
    parking_total: p.ParkingTotal || null,
    association_fee: p.AssociationFee || null,
    association_fee_frequency: p.AssociationFeeFrequency || null,
    tax_annual_amount: p.TaxAnnualAmount || null,
    // Verbatim from the feed, trimmed only. Canonicalising here would throw
    // away the original spelling, and the consumers that care about builder
    // identity need to make that call themselves.
    builder_name: (typeof p.BuilderName === 'string' && p.BuilderName.trim()) || null,
    raw_data: JSON.stringify(p)
  };
}

// Always upsert — never delete. Listings that flap to MlgCanView=false get
// kept in the table with mlg_can_view=0, so their cached photos_r2 (and any
// other downstream-derived state) survives the flap. Search queries already
// filter mlg_can_view=1, so hidden listings remain invisible to users. The
// previous DELETE path lost photos_r2 every time MLS briefly reported a
// listing as not-viewable (during agent edits, status flux, etc.) — the
// next sync would re-INSERT the row fresh with photos_r2=NULL.
const batchUpsert = db.transaction((listings) => {
  let visible = 0;
  let hidden = 0;
  for (const listing of listings) {
    upsertListing.run(listing);
    if (listing.mlg_can_view) visible++;
    else hidden++;
  }
  return { visible, hidden };
});

// For closed lease comps — always insert regardless of mlg_can_view (they're comps, not display listings)
const batchUpsertLeaseComps = db.transaction((listings) => {
  let count = 0;
  for (const listing of listings) {
    listing.mlg_can_view = 0; // don't show in search results
    upsertListing.run(listing);
    count++;
  }
  return count;
});

// Shared MLS rate limiter — coordinates with photoBackfill so we never exceed 1.6 RPS combined
const { throttle, recordRateLimit } = require('./throttle');

async function fetchPage(url, retries = 3) {
  for (let attempt = 0; attempt < retries; attempt++) {
    await throttle();

    try {
      const res = await fetch(url, { headers: HEADERS });

      if (res.status === 429) {
        // Rate limited — record for shared backoff (so backfill pauses too) + exponential backoff
        recordRateLimit();
        const backoffMs = Math.pow(2, attempt) * 2000; // 2s, 4s, 8s
        console.warn(`[API] Rate limited (429). Backing off ${backoffMs}ms (attempt ${attempt + 1}/${retries})`);
        await new Promise(r => setTimeout(r, backoffMs));
        continue;
      }
      
      if (!res.ok) {
        const text = await res.text();
        throw new Error(`MLS GRID API error ${res.status}: ${text}`);
      }
      return res.json();
    } catch (err) {
      if (attempt === retries - 1) throw err;
      console.warn(`[API] Fetch failed: ${err.message}. Retrying...`);
      await new Promise(r => setTimeout(r, 1000));
    }
  }
  throw new Error(`MLS GRID API rate-limited after ${retries} attempts`);
}

async function syncListings(isInitial = false) {
  if (!TOKEN) {
    console.warn('[SYNC] No MLSGRID_ACCESS_TOKEN set — skipping sync');
    return;
  }

  const syncState = db.prepare('SELECT * FROM sync_state WHERE id = 1').get();
  const lastTimestamp = syncState?.last_sync_timestamp;

  // Track which listings are truly NEW (not in DB before this sync) for Google Indexing
  // New-listing detection for the Indexing API ping. Incremental syncs only
  // (an initial import would be thousands of URLs). Checks each incoming
  // Active record by primary key; loading every visible key up front blocked
  // the event loop ~8s on every 30-minute sync.
  const trackNew = !isInitial && !!lastTimestamp;
  const seenVisible = db.prepare('SELECT 1 FROM listings WHERE listing_key = ? AND mlg_can_view = 1');
  const newListings = [];

  let filterParts = [`OriginatingSystemName eq '${SYSTEM}'`];

  if (isInitial || !lastTimestamp) {
    console.log('[SYNC] Starting initial import...');
    filterParts.push('MlgCanView eq true');
  } else {
    console.log(`[SYNC] Incremental sync since ${lastTimestamp}`);
    filterParts.push(`ModificationTimestamp gt ${lastTimestamp}`);
  }

  const filter = encodeURIComponent(filterParts.join(' and '));
  let url = `${BASE_URL}/Property?$filter=${filter}&$expand=Media&$top=1000`;

  let totalSynced = 0;
  let totalHidden = 0;
  let latestTimestamp = lastTimestamp;
  let pageCount = 0;

  while (url) {
    try {
      pageCount++;
      console.log(`[SYNC] Fetching page ${pageCount}...`);
      const data = await fetchPage(url);
      const records = data.value || [];

      if (records.length === 0) break;

      const mapped = records.map(mapListing);

      // Detect new listings before upserting
      if (trackNew) {
        for (const m of mapped) {
          if (m.mlg_can_view && m.standard_status === 'Active' && !seenVisible.get(m.listing_key)) {
            newListings.push(m);
          }
        }
      }

      // Chunk into ~100-row sub-transactions with setImmediate yields between
      // them. better-sqlite3 is synchronous, so a single 1000-row transaction
      // blocked the Node event loop for several seconds — public pages were
      // timing out every 30 min when this cron tick ran. Same pattern as
      // refreshPhotos() below.
      const TX_CHUNK = 100;
      let pageVisible = 0, pageHidden = 0;
      for (let i = 0; i < mapped.length; i += TX_CHUNK) {
        const r = batchUpsert(mapped.slice(i, i + TX_CHUNK));
        pageVisible += r.visible;
        pageHidden += r.hidden;
        await new Promise(r => setImmediate(r));
      }
      totalSynced += pageVisible;
      totalHidden += pageHidden;

      for (const r of records) {
        if (r.ModificationTimestamp) {
          if (!latestTimestamp || r.ModificationTimestamp > latestTimestamp) {
            latestTimestamp = r.ModificationTimestamp;
          }
        }
      }

      url = data['@odata.nextLink'] || null;

    } catch (err) {
      console.error(`[SYNC] Error on page ${pageCount}:`, err.message);
      break;
    }
  }

  if (latestTimestamp) {
    updateSyncState.run(latestTimestamp, totalSynced);
  }

  // (A "listings missing R2 mirrors" COUNT used to run here just for this log
  // line; it read the photo columns of every visible row and froze the event
  // loop ~5-19s after every sync. Dropped.)
  const hiddenSuffix = totalHidden > 0 ? ` (${totalHidden} kept hidden, flapped MlgCanView=false)` : '';
  console.log(`[SYNC] Done. Synced ${totalSynced} listings (${pageCount} pages)${hiddenSuffix}.`);

  // Notify Google Indexing API of new listing pages (fire-and-forget, non-blocking)
  if (newListings.length > 0 && newListings.length <= 200) {
    const { notifyUrls, listingUrl } = require('../services/googleIndexing');
    const urls = newListings.map(listingUrl).filter(Boolean);
    if (urls.length) {
      console.log(`[INDEXING] Notifying Google of ${urls.length} new listing pages...`);
      notifyUrls(urls).then(r => {
        console.log(`[INDEXING] Done. Sent: ${r.sent}, errors: ${r.errors.length}`);
        if (r.errors.length) console.log('[INDEXING] First error:', r.errors[0]);
      }).catch(err => {
        console.warn('[INDEXING] Failed:', err.message);
      });
    }
  } else if (newListings.length > 200) {
    console.log(`[INDEXING] Skipping — ${newListings.length} new listings exceeds 200/day quota`);
  }

  // Post-sync photo backfill hook is DISABLED. The hourly bulk URL refresh
  // already handles fresh URLs, and the on-demand photo proxy + scheduled
  // backfill cover the rest. The post-sync trigger was running for 30-60
  // minutes per fire with ~95% failure rates against MLS's CDN, blocking
  // the Node event loop long enough that the cron daemon missed multiple
  // scheduled executions. See node-cron "missed execution" warnings in the
  // logs around the time this hook fired. Newly-arrived listings still get
  // hero photos within ~1 hour from the hourly cron — slight delay we
  // accept in exchange for a responsive site.

  // The builder_name backfill is kicked from here, not from a timer in
  // server.js, for the reason the scheduling note in that file already gives:
  // setTimeout and setInterval do not fire reliably on this deployment. That is
  // exactly what happened. The job reported ran=0 with no error, meaning it had
  // never been called at all, through two deploys spent looking for a fault
  // inside it. A sync, by contrast, demonstrably runs.
  //
  // Safe to chain here: it touches no MLS endpoint, so it cannot affect the
  // rate budget, and it is a no-op once its migration flag is set.
  backfillBuilderNames().catch(err => console.error('[BUILDER-BACKFILL]', err.message));
}

let refreshRunning = false;

// Bulk photo URL refresh — pages through Property+Media to get fresh signed CDN URLs
async function refreshPhotos() {
  if (!TOKEN) return;
  if (refreshRunning) { console.log('[PHOTOS] Refresh already in progress, skipping.'); return; }
  refreshRunning = true;
  console.log('[PHOTOS] Starting bulk photo URL refresh...');

  const filter = `OriginatingSystemName eq '${SYSTEM}' and MlgCanView eq true`;
  let url = `${BASE_URL}/Property?$filter=${encodeURIComponent(filter)}&$expand=Media&$select=ListingKey&$top=500`;
  let pageCount = 0;
  let totalRefreshed = 0;

  // Prepare DB write helpers. Flush after every page (~500 listings) and chunk
  // each flush into 100-row transactions with setImmediate yields between them.
  // node-sqlite3-wasm is synchronous and single-threaded — without these yields,
  // a 5000-row transaction blocks the Node event loop for 30-40 seconds and the
  // public site becomes unreachable while the hourly photo refresh runs.
  const FLUSH_EVERY = 1; // flush every page so chunks stay bounded at ~500 each
  const TX_CHUNK = 100;  // rows per sub-transaction inside a flush
  // Skip listings already fully mirrored to R2: the photo route serves every
  // index from photos_r2 and never touches these MLS URLs. Rewriting all ~70k
  // rows each hour (each UPDATE rewrites the whole row, raw_data included)
  // saturated the disk and stalled the site for minutes around :05-:15.
  const stmt = db.prepare(`UPDATE listings SET photos = ? WHERE listing_key = ?
    AND (photos_r2 IS NULL OR json_valid(photos_r2) = 0 OR json_array_length(photos_r2) < ?)`);
  const batchUpdate = db.transaction((batch) => {
    for (const [key, urls] of batch) stmt.run(JSON.stringify(urls), key, urls.length);
  });
  let pageBatch = {};

  const flushBatch = async () => {
    const entries = Object.entries(pageBatch);
    if (!entries.length) return;
    try {
      for (let i = 0; i < entries.length; i += TX_CHUNK) {
        batchUpdate(entries.slice(i, i + TX_CHUNK));
        // Yield so HTTP traffic interleaves with DB writes.
        await new Promise(r => setImmediate(r));
      }
      totalRefreshed += entries.length;
    } catch (e) {
      console.error(`[PHOTOS] Batch write failed (${entries.length} listings):`, e.message);
    }
    pageBatch = {};
  };

  while (url) {
    pageCount++;
    try {
      const data = await fetchPage(url);
      for (const p of (data.value || [])) {
        if (!p.ListingKey || !p.Media?.length) continue;
        const urls = p.Media
          .filter(m => m.MediaCategory === 'Photo' || !m.MediaCategory)
          .sort((a, b) => (a.Order || 0) - (b.Order || 0))
          .map(m => m.MediaURL)
          .filter(Boolean);
        if (urls.length) pageBatch[p.ListingKey] = urls;
      }
      url = data['@odata.nextLink'] || null;
      if (pageCount % FLUSH_EVERY === 0) {
        await flushBatch();
        if (pageCount % 10 === 0) {
          console.log(`[PHOTOS] Page ${pageCount}, refreshed ${totalRefreshed} listings...`);
        }
        // Yield to event loop so user requests aren't starved during this long-running job
        await new Promise(r => setTimeout(r, 200));
      }
    } catch (e) {
      console.error('[PHOTOS] Error:', e.message);
      break;
    }
  }

  await flushBatch(); // flush any remaining
  if (totalRefreshed === 0) {
    console.log('[PHOTOS] No photos to refresh.');
    refreshRunning = false;
    return;
  }

  console.log(`[PHOTOS] Refreshed photos for ${totalRefreshed} listings across ${pageCount} pages.`);
  refreshRunning = false;
}

// Sync closed Residential Lease records for cash-flow comp lookups.
// Runs WITHOUT MlgCanView filter — closed leases often have MlgCanView=false but we need them as comps.
async function syncClosedLeases() {
  if (!TOKEN) {
    console.warn('[LEASE-SYNC] No MLSGRID_ACCESS_TOKEN set — skipping');
    return;
  }

  // Fetch leases closed in the last 180 days, using ModificationTimestamp as proxy
  // (leases get a new ModificationTimestamp when they close, so this captures recent closings)
  // MLS GRID only allows filtering by: MlgCanView, ModificationTimestamp, OriginatingSystemName, StandardStatus, ListingId, PropertyType
  const cutoff = new Date(Date.now() - 180 * 24 * 60 * 60 * 1000);
  const cutoffTs = cutoff.toISOString(); // full ISO timestamp

  const filterParts = [
    `OriginatingSystemName eq '${SYSTEM}'`,
    `PropertyType eq 'Residential Lease'`,
    `StandardStatus eq 'Closed'`,
    `ModificationTimestamp gt ${cutoffTs}`
  ];
  const filter = encodeURIComponent(filterParts.join(' and '));
  let url = `${BASE_URL}/Property?$filter=${filter}&$top=1000`;

  let totalSynced = 0;
  let pageCount = 0;

  console.log(`[LEASE-SYNC] Fetching closed leases since ${cutoffTs}...`);

  while (url) {
    try {
      pageCount++;
      console.log(`[LEASE-SYNC] Page ${pageCount}...`);
      const data = await fetchPage(url);
      const records = data.value || [];
      if (!records.length) break;

      const mapped = records.map(mapListing);
      // Chunk to keep the event loop responsive — see syncListings comment.
      const TX_CHUNK = 100;
      let pageSaved = 0;
      for (let i = 0; i < mapped.length; i += TX_CHUNK) {
        pageSaved += batchUpsertLeaseComps(mapped.slice(i, i + TX_CHUNK));
        await new Promise(r => setImmediate(r));
      }
      totalSynced += pageSaved;

      url = data['@odata.nextLink'] || null;
    } catch (err) {
      console.error(`[LEASE-SYNC] Error on page ${pageCount}:`, err.message);
      break;
    }
  }

  console.log(`[LEASE-SYNC] Done. Synced ${totalSynced} closed lease comps (${pageCount} pages).`);
}

// Sync closed MULTIFAMILY sales for the multifamily market report.
// ACTRIS labels multifamily as PropertyType 'Residential Income' or 'Commercial Sale'
// with sub-types like Apartment, Multi-Family, Duplex, Triplex, Quadruplex.
// Runs WITHOUT MlgCanView filter — closed sales are comps, not display listings.
async function syncClosedSales({ daysBack = 180 } = {}) {
  if (!TOKEN) {
    console.warn('[SALES-SYNC] No MLSGRID_ACCESS_TOKEN set — skipping');
    return;
  }

  const cutoff = new Date(Date.now() - daysBack * 24 * 60 * 60 * 1000);
  const cutoffTs = cutoff.toISOString();

  // MLS GRID only allows PropertyType filter (not PropertySubType), so we pull
  // the whole PropertyType and let the stats query filter by sub-type.
  const propertyTypes = ['Residential Income', 'Commercial Sale'];

  let grandTotal = 0;
  let grandPages = 0;

  for (const propType of propertyTypes) {
    const filterParts = [
      `OriginatingSystemName eq '${SYSTEM}'`,
      `PropertyType eq '${propType}'`,
      `StandardStatus eq 'Closed'`,
      `ModificationTimestamp gt ${cutoffTs}`
    ];
    const filter = encodeURIComponent(filterParts.join(' and '));
    let url = `${BASE_URL}/Property?$filter=${filter}&$top=1000`;

    let typeSynced = 0;
    let typePages = 0;
    console.log(`[SALES-SYNC] Fetching closed ${propType} since ${cutoffTs}...`);

    while (url) {
      try {
        typePages++;
        console.log(`[SALES-SYNC] ${propType} page ${typePages}...`);
        const data = await fetchPage(url);
        const records = data.value || [];
        if (!records.length) break;

        // Reuse the lease-comp writer — it stores with mlg_can_view=0 so these are comps only
        const mapped = records.map(mapListing);
        // Chunk to keep the event loop responsive — see syncListings comment.
        const TX_CHUNK = 100;
        let pageSaved = 0;
        for (let i = 0; i < mapped.length; i += TX_CHUNK) {
          pageSaved += batchUpsertLeaseComps(mapped.slice(i, i + TX_CHUNK));
          await new Promise(r => setImmediate(r));
        }
        typeSynced += pageSaved;

        url = data['@odata.nextLink'] || null;
      } catch (err) {
        console.error(`[SALES-SYNC] Error on ${propType} page ${typePages}:`, err.message);
        break;
      }
    }
    grandTotal += typeSynced;
    grandPages += typePages;
    console.log(`[SALES-SYNC] ${propType}: ${typeSynced} rows across ${typePages} pages.`);
  }

  console.log(`[SALES-SYNC] Done. Synced ${grandTotal} closed sale comps (${grandPages} pages total).`);
  return grandTotal;
}

// ─── Market-analysis coverage: full ACTRIS snapshot ──────────────────────
// The main sync filters MlgCanView=true at initial-import time, so listings
// whose agents opted out of syndication never enter the DB (unless they later
// get a modification touch that catches them in incremental). These two
// functions close that gap so market-analysis queries from Realtor-OS see
// the real inventory, not a syndication-only sample.
//
// Compliance: both writers call batchUpsertLeaseComps() which forces
// mlg_can_view=0 on the row. Public austintxhomes.co pages filter on
// mlg_can_view=1, so these invisible rows never render for site visitors.
// They are reachable only through endpoints that require the INTERNAL_API_KEY.

/**
 * Snapshot every Active (sale OR lease) listing in ACTRIS, regardless of
 * MlgCanView. Backfills the pool of listings that MlgCanView=true initial
 * sync missed. Not timestamp-filtered — this is a periodic full snapshot of
 * Active-only (bounded by the live inventory, roughly 10-20k rows).
 */
async function syncInvisibleActive() {
  if (!TOKEN) {
    console.warn('[INV-SYNC] No MLSGRID_ACCESS_TOKEN set — skipping');
    return 0;
  }
  const filterParts = [
    `OriginatingSystemName eq '${SYSTEM}'`,
    `StandardStatus eq 'Active'`,
    `MlgCanView eq false`,
  ];
  const filter = encodeURIComponent(filterParts.join(' and '));
  let url = `${BASE_URL}/Property?$filter=${filter}&$expand=Media&$top=1000`;

  let totalSynced = 0;
  let pageCount = 0;
  console.log('[INV-SYNC] Fetching all Active MlgCanView=false listings...');

  while (url) {
    try {
      pageCount++;
      console.log(`[INV-SYNC] Page ${pageCount}...`);
      const data = await fetchPage(url);
      const records = data.value || [];
      if (!records.length) break;

      const mapped = records.map(mapListing);
      const TX_CHUNK = 100;
      let pageSaved = 0;
      for (let i = 0; i < mapped.length; i += TX_CHUNK) {
        pageSaved += batchUpsertLeaseComps(mapped.slice(i, i + TX_CHUNK));
        await new Promise(r => setImmediate(r));
      }
      totalSynced += pageSaved;
      url = data['@odata.nextLink'] || null;
    } catch (err) {
      console.error(`[INV-SYNC] Error on page ${pageCount}:`, err.message);
      break;
    }
  }
  console.log(`[INV-SYNC] Done. Snapshot ${totalSynced} invisible Active listings (${pageCount} pages).`);
  return totalSynced;
}

/**
 * Sync closed Residential (SFR + condo) sales — the comp pool that
 * market-analysis queries need. Mirrors syncClosedSales() for Residential
 * Income / Commercial, but scoped to the PropertyType that covers
 * owner-occupied homes and condos for sale. Bypasses MlgCanView: closed
 * sales are comps, not display listings.
 */
async function syncClosedResidential({ daysBack = 365 } = {}) {
  if (!TOKEN) {
    console.warn('[RES-SYNC] No MLSGRID_ACCESS_TOKEN set — skipping');
    return 0;
  }
  const cutoff = new Date(Date.now() - daysBack * 24 * 60 * 60 * 1000);
  const cutoffTs = cutoff.toISOString();
  const filterParts = [
    `OriginatingSystemName eq '${SYSTEM}'`,
    `PropertyType eq 'Residential'`,
    `StandardStatus eq 'Closed'`,
    `ModificationTimestamp gt ${cutoffTs}`,
  ];
  const filter = encodeURIComponent(filterParts.join(' and '));
  let url = `${BASE_URL}/Property?$filter=${filter}&$top=1000`;

  let totalSynced = 0;
  let pageCount = 0;
  console.log(`[RES-SYNC] Fetching closed Residential sales since ${cutoffTs}...`);

  while (url) {
    try {
      pageCount++;
      console.log(`[RES-SYNC] Page ${pageCount}...`);
      const data = await fetchPage(url);
      const records = data.value || [];
      if (!records.length) break;

      const mapped = records.map(mapListing);
      const TX_CHUNK = 100;
      let pageSaved = 0;
      for (let i = 0; i < mapped.length; i += TX_CHUNK) {
        pageSaved += batchUpsertLeaseComps(mapped.slice(i, i + TX_CHUNK));
        await new Promise(r => setImmediate(r));
      }
      totalSynced += pageSaved;
      url = data['@odata.nextLink'] || null;
    } catch (err) {
      console.error(`[RES-SYNC] Error on page ${pageCount}:`, err.message);
      break;
    }
  }
  console.log(`[RES-SYNC] Done. Synced ${totalSynced} closed Residential comps (${pageCount} pages).`);
  return totalSynced;
}

/**
 * One-time backfill of `stories` for listings synced before we read Levels.
 * Pulls only ListingKey + Levels from MLS Grid (no Media, so 5000 per page)
 * for the statuses the public search shows, then updates rows whose stories
 * is still NULL. Updates run in small transactions with a yield between them
 * because each UPDATE rewrites the full row (raw_data included), roughly
 * 1ms per row. Marks migration_flags when every pass finishes cleanly.
 */
async function backfillStoriesFromLevels() {
  if (!TOKEN) return 0;
  const FLAG = 'stories_from_levels';
  try {
    if (db.prepare('SELECT 1 FROM migration_flags WHERE name = ?').get(FLAG)) return 0;
  } catch { return 0; }

  const update = db.prepare('UPDATE listings SET stories = ? WHERE listing_key = ? AND stories IS NULL');
  const runChunk = db.transaction(rows => {
    let n = 0;
    for (const [key, stories] of rows) n += update.run(stories, key).changes;
    return n;
  });

  let updated = 0;
  let clean = true;
  for (const status of ['Active', 'Active Under Contract', 'Pending']) {
    const filter = encodeURIComponent(
      `OriginatingSystemName eq '${SYSTEM}' and StandardStatus eq '${status}' and MlgCanView eq true`
    );
    let url = `${BASE_URL}/Property?$filter=${filter}&$select=ListingKey,Levels&$top=5000`;
    while (url) {
      try {
        const data = await fetchPage(url);
        const pairs = (data.value || [])
          .map(p => [p.ListingKey, levelsToStories(p.Levels)])
          .filter(([k, s]) => k && s != null);
        for (let i = 0; i < pairs.length; i += 100) {
          updated += runChunk(pairs.slice(i, i + 100));
          await new Promise(r => setImmediate(r));
        }
        url = data['@odata.nextLink'] || null;
      } catch (err) {
        console.error(`[STORIES-BACKFILL] ${status} failed:`, err.message);
        clean = false;
        break;
      }
    }
  }
  if (clean) {
    try { db.prepare('INSERT OR IGNORE INTO migration_flags (name) VALUES (?)').run(FLAG); } catch {}
  }
  console.log(`[STORIES-BACKFILL] Set stories on ${updated} listings${clean ? '' : ' (incomplete, will retry next boot)'}`);
  return updated;
}

/**
 * One-time backfill of `builder_name` for everything synced before we read
 * BuilderName into its own column.
 *
 * This needs no MLS calls at all. syncListings has never sent a `$select`, so
 * every row's raw_data already holds the full API record, BuilderName with it.
 * The field was there the whole time, just buried in a blob no query could
 * reach.
 *
 * The parsing is done in JavaScript rather than with json_extract on purpose.
 * The SQL version wrote nothing on the deployed box and gave no reason why,
 * and SQLite's JSON functions were the one dependency in it that could not be
 * verified from outside. JSON.parse in a try/catch per row removes the
 * question, isolates a malformed blob to the row it belongs to, and leaves the
 * job depending on nothing but rowid paging.
 *
 * Paged and yielding between pages because better-sqlite3 is synchronous:
 * reading every raw_data blob at once blocks Node for over a minute on this
 * table, and a blocked event loop is an outage as far as the API is concerned.
 * Pages are small because raw_data runs 5 to 50 KB a row and a page is held in
 * memory all at once. Progress is durable, so a run cut short by a restart
 * resumes instead of starting over.
 */
const builderBackfill = { ran: 0, updated: 0, scanned: 0, skipped: 0, done: false, error: null };

async function backfillBuilderNames() {
  const FLAG = 'builder_name_from_raw';
  try {
    if (db.prepare('SELECT 1 FROM migration_flags WHERE name = ?').get(FLAG)) {
      builderBackfill.done = true;
      return 0;
    }
  } catch (err) {
    builderBackfill.error = `flag check: ${err.message}`;
    return 0;
  }

  builderBackfill.ran++;
  const PAGE = 150;
  let read;
  let update;
  let runChunk;
  try {
    read = db.prepare(
      'SELECT rowid AS r, listing_key AS k, raw_data AS d FROM listings ' +
      'WHERE rowid > ? AND builder_name IS NULL ORDER BY rowid LIMIT ' + PAGE
    );
    update = db.prepare(
      'UPDATE listings SET builder_name = ? WHERE listing_key = ? AND builder_name IS NULL'
    );
    runChunk = db.transaction(rows => {
      let n = 0;
      for (const [key, name] of rows) n += update.run(name, key).changes;
      return n;
    });
  } catch (err) {
    // Statement preparation failing is exactly what hid the last failure: it
    // happens before any try block the old version had.
    builderBackfill.error = `prepare: ${err.message}`;
    console.error('[BUILDER-BACKFILL] prepare failed:', err.message);
    return 0;
  }

  let updated = 0;
  let scanned = 0;
  let skipped = 0;
  let lastRowid = 0;
  let failedPages = 0;

  for (;;) {
    let rows;
    try {
      rows = read.all(lastRowid);
    } catch (err) {
      failedPages++;
      builderBackfill.error = `read at rowid ${lastRowid}: ${err.message}`;
      console.error(`[BUILDER-BACKFILL] read at rowid ${lastRowid} failed:`, err.message);
      break;
    }
    if (!rows.length) break;
    lastRowid = rows[rows.length - 1].r;
    scanned += rows.length;

    const pairs = [];
    for (const r of rows) {
      if (!r.k || typeof r.d !== 'string') continue;
      let name;
      try {
        const v = JSON.parse(r.d).BuilderName;
        name = typeof v === 'string' ? v.trim() : '';
      } catch {
        skipped++; // malformed blob: its own problem, not this page's
        continue;
      }
      if (name) pairs.push([r.k, name]);
    }

    if (pairs.length) {
      try {
        updated += runChunk(pairs);
      } catch (err) {
        failedPages++;
        builderBackfill.error = `write at rowid ${lastRowid}: ${err.message}`;
        console.error(`[BUILDER-BACKFILL] write at rowid ${lastRowid} failed:`, err.message);
      }
    }

    builderBackfill.updated = updated;
    builderBackfill.scanned = scanned;
    builderBackfill.skipped = skipped;
    await new Promise(r => setImmediate(r));
  }

  // Only call it done when nothing was skipped, so a partial run gets another
  // pass. Rows already filled no longer match `builder_name IS NULL`, so the
  // next pass resumes rather than repeating work.
  if (!failedPages) {
    try {
      db.prepare('INSERT OR IGNORE INTO migration_flags (name) VALUES (?)').run(FLAG);
      builderBackfill.done = true;
      builderBackfill.error = null;
    } catch (err) {
      builderBackfill.error = `flag write: ${err.message}`;
    }
  }
  console.log(
    `[BUILDER-BACKFILL] scanned ${scanned}, set builder_name on ${updated}` +
    (skipped ? `, ${skipped} unparsable` : '') +
    (failedPages ? ` (${failedPages} page(s) failed, will retry)` : '')
  );
  return updated;
}

module.exports = {
  fetchPage, BASE_URL, SYSTEM,
  backfillStoriesFromLevels,
  backfillBuilderNames, builderBackfill,
  syncListings, refreshPhotos, syncClosedLeases, syncClosedSales,
  syncInvisibleActive, syncClosedResidential,
};
