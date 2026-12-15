// Listing photos that are not stored yet take a few seconds to arrive the first
// time anyone opens them. Show a quiet placeholder and ask again, instead of a
// broken-image icon. Loaded on every page; works for images added later too.
(function () {
  if (window.__photoRetry) return;
  window.__photoRetry = true;

  var WAITS = [2500, 4000, 6000, 9000, 14000, 25000];   // about a minute in all
  var svg = function (label) {
    return 'data:image/svg+xml,' + encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300" preserveAspectRatio="xMidYMid slice">' +
      '<rect width="400" height="300" fill="#f1ece3"/>' +
      '<path d="M165 150l35-30 35 30v38h-24v-24h-22v24h-24z" fill="none" stroke="#b8935a" stroke-width="3" stroke-linejoin="round"/>' +
      '<text x="200" y="222" text-anchor="middle" font-family="Inter,Arial,sans-serif" font-size="13" fill="#5c5b57">' + label + '</text></svg>');
  };
  var LOADING = svg('Photo loading'), NONE = svg('Photo not available yet');
  var ours = function (src) { return /\/api\/properties\/photos\/|\.r2\.dev\/photos\//.test(src || ''); };

  function retry(img) {
    var src = img.getAttribute('src') || '';
    if (!ours(src)) return false;
    var base = src.replace(/[?&]r=\d+$/, '');
    if (img.__photoBase !== base) { img.__photoBase = base; img.__photoTry = 0; }
    var n = img.__photoTry++;
    if (n >= WAITS.length) { img.src = NONE; return true; }
    img.src = LOADING;
    setTimeout(function () {
      // The page may have moved this <img> on to another photo meanwhile.
      if (img.__photoBase !== base || img.getAttribute('src') !== LOADING) return;
      if (!document.contains(img)) return;
      img.src = base + (base.indexOf('?') === -1 ? '?' : '&') + 'r=' + (n + 1);
    }, WAITS[n] + Math.random() * 1000);
    return true;
  }

  // Capture on window runs before any inline onerror on the image itself.
  window.addEventListener('error', function (e) {
    var t = e.target;
    if (t && t.tagName === 'IMG' && retry(t)) e.stopImmediatePropagation();
  }, true);

  // Images that failed before this script loaded.
  function sweep() {
    var list = document.images;
    for (var i = 0; i < list.length; i++) {
      var im = list[i];
      if (im.complete && im.naturalWidth === 0 && im.getAttribute('src') && !im.__photoBase) retry(im);
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', sweep); else sweep();
})();
