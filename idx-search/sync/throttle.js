// Shared MLS GRID rate limiter. Every request to api.mlsgrid.com or
// media.mlsgrid.com from this process goes through throttle(): the listing
// sync, the photo mirror, everything.
//
// MLS GRID limits (docs.mlsgrid.com, "Rate Limits"): 2 requests per second at
// all times, 7,200 an hour, 40,000 in 24 hours. Going over suspends the token
// for up to an hour. The token is shared with the sibling sites' sync jobs, so
// this process stays at half the per-second limit.

const MIN_DELAY_MS = 1000;
const RATE_LIMIT_BACKOFF_MS = 15 * 60 * 1000; // photo work pauses this long after the token is refused

let lastRateLimitTime = 0;
let lastSentAt = 0;
let line = Promise.resolve();

// Callers stand in one line, and each is let go at least MIN_DELAY_MS after the
// previous one was ACTUALLY let go. Two earlier designs failed here:
//   * everyone read a shared "last request" time, slept 600ms and went, so
//     twenty photo requests arriving together left together. One search page of
//     new listings got the token suspended ("20.0 requests per second",
//     2026-12-14);
//   * handing out future time slots looks right but bunches up too: if the
//     server stalls for 4 seconds, four slots come due at once.
function throttle() {
  line = line.then(async () => {
    const wait = lastSentAt + MIN_DELAY_MS - Date.now();
    if (wait > 0) await new Promise(r => setTimeout(r, wait));
    lastSentAt = Date.now();
    callTimes.push(lastSentAt);
  });
  return line;
}

// Called when the API itself returns 429 (token suspended). NOT for a 429 on a
// single photo download: since 2026-09-08 that usually means the same photo was
// already downloaded within the hour, and says nothing about the token.
let rateLimitEvents = [];
function recordRateLimit() {
  lastRateLimitTime = Date.now();
  rateLimitEvents.push(lastRateLimitTime);
  if (rateLimitEvents.length > 500) rateLimitEvents = rateLimitEvents.slice(-250);
}
function isRecentlyRateLimited() {
  return (Date.now() - lastRateLimitTime) < RATE_LIMIT_BACKOFF_MS;
}
function rateLimitsSince(ms) {
  const floor = Date.now() - ms;
  return rateLimitEvents.filter(t => t > floor).length;
}

// Hourly budget. 1,500 an hour is 36,000 a day, under the 40,000 daily limit
// with room for the sibling sites. Background photo work stops at 1,100 so
// visitors always have 400 an hour in reserve.
const MLS_HOURLY_CAP = 1500;
const BACKFILL_HOURLY_CAP = 1100;
let callTimes = [];
function getMlsCallCount() {
  const floor = Date.now() - 60 * 60 * 1000;
  if (callTimes.length && callTimes[0] <= floor) callTimes = callTimes.filter(t => t > floor);
  return callTimes.length;
}
const isOverHourlyCap = () => getMlsCallCount() >= MLS_HOURLY_CAP;
const isOverBackfillCap = () => getMlsCallCount() >= BACKFILL_HOURLY_CAP;

module.exports = {
  throttle, MIN_DELAY_MS,
  recordRateLimit, isRecentlyRateLimited, rateLimitsSince,
  isOverHourlyCap, isOverBackfillCap, getMlsCallCount,
  MLS_HOURLY_CAP, BACKFILL_HOURLY_CAP,
};
