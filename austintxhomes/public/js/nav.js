/**
 * AustinTXHomes shared site navigation
 * Included by every page. Edit this ONE file to update the nav everywhere.
 */

// ─── Meta (Facebook) Pixel ──────────────────────────────────
// Pixel ID: 2215492562520453. Fires PageView on every page load.
// To track custom events from any page: fbq('track', 'Lead'), fbq('track', 'Contact'), etc.
!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?
n.callMethod.apply(n,arguments):n.queue.push(arguments)};
if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';
n.queue=[];t=b.createElement(e);t.async=!0;
t.src=v;s=b.getElementsByTagName(e)[0];
s.parentNode.insertBefore(t,s)}(window, document,'script',
'https://connect.facebook.net/en_US/fbevents.js');
fbq('init', '2215492562520453');
fbq('track', 'PageView');

// Listing photos that are still being fetched retry themselves (photo-retry.js).
(function () {
  if (window.__photoRetry) return;
  var s = document.createElement('script');
  s.src = '/js/photo-retry.js'; s.async = true;
  document.head.appendChild(s);
})();

(function () {

  // ─── SEARCH URL ─────────────────────────────────────────────
  // Points to the idx-search app. Change this one line for production.
  const SEARCH_URL = '/search';

  // ─── CSS ────────────────────────────────────────────────────
  const css = `
    /* Global fix: /images/luke-allen.jpg is a 800x1187 portrait. Legacy pages
       set width in CSS but not height, so the img tag's height="1187"
       attribute leaks through and stretches the image vertically. This rule
       gives the browser a real height:auto default that overrides the
       presentational attribute; any page that explicitly sets height in its
       own CSS still wins on specificity, so avatar treatments (circle
       crops, fixed-size squares) are unaffected. */
    img[src$="luke-allen.jpg"] { height: auto; max-width: 100%; }
    #site-nav {
      position: fixed; top: 0; left: 0; right: 0; z-index: 300;
      height: 80px; background: transparent; backdrop-filter: none;
      border-bottom: none;
      display: flex; align-items: center; justify-content: space-between; padding: 0 2rem;
      font-family: 'Inter', system-ui, sans-serif;
      box-sizing: border-box;
      transition: background .3s, border-color .3s, backdrop-filter .3s;
    }
    #site-nav.scrolled {
      background: rgba(15,15,14,.95); backdrop-filter: blur(12px);
      border-bottom: 1px solid rgba(184,147,90,.18);
    }
    #site-nav * { box-sizing: border-box; }
    #site-nav .sn-logo {
      text-decoration: none; display: flex; align-items: center; flex-shrink: 0;
    }
    #site-nav .sn-logo img {
      height: 40px; width: auto;
      filter: brightness(0) invert(1);
      opacity: .92;
      transition: opacity .2s;
    }
    #site-nav .sn-logo:hover img { opacity: 1; }
    #site-nav .sn-links {
      display: flex; align-items: center; gap: 2rem; list-style: none; margin: 0; padding: 0;
    }
    #site-nav .sn-links a {
      font-size: .78rem; letter-spacing: .09em; text-transform: uppercase;
      color: rgba(255,255,255,.75); text-decoration: none; transition: color .2s;
    }
    #site-nav .sn-links a:hover, #site-nav .sn-links a.active { color: #b8935a; }
    #site-nav .sn-right { display: flex; align-items: center; gap: 10px; flex-shrink: 0; }
    #site-nav .sn-search {
      display: flex; align-items: center; gap: 6px;
      font-size: .75rem; letter-spacing: .08em; text-transform: uppercase;
      color: rgba(255,255,255,.72); text-decoration: none; transition: all .2s;
      border: 1px solid rgba(255,255,255,.2); border-radius: 4px; padding: 7px 14px;
      white-space: nowrap;
    }
    #site-nav .sn-search svg { flex-shrink: 0; }
    #site-nav .sn-search:hover { color: #b8935a; border-color: rgba(184,147,90,.6); }
    #site-nav .sn-cta {
      background: #b8935a; color: #fff !important;
      font-size: .72rem; letter-spacing: .1em; text-transform: uppercase;
      padding: 9px 20px; border-radius: 4px; text-decoration: none;
      transition: background .2s; white-space: nowrap;
    }
    #site-nav .sn-cta:hover { background: #cda96f; }
    @media (max-width: 960px) {
      #site-nav .sn-links { display: none; }
    }
    @media (max-width: 640px) {
      #site-nav { padding: 0 1rem; }
      #site-nav .sn-search .sn-search-label { display: none; }
      #site-nav .sn-search { padding: 7px 10px; }
      #site-nav .sn-cta { padding: 11px 16px; font-size: .68rem; }
    }
    @media (max-width: 400px) {
      #site-nav .sn-search { display: none; }
    }

    /* ─── Site-wide mobile overflow safety ───────────────────── */
    /* Wide tables become horizontally scrollable instead of overflowing the page */
    @media (max-width: 720px) {
      table {
        display: block;
        max-width: 100%;
        overflow-x: auto;
        -webkit-overflow-scrolling: touch;
      }
      /* Grids with hardcoded column counts collapse to single column on phones */
      .buy-grid, .comparison-grid, .stats-grid, .three-col, .four-col {
        grid-template-columns: 1fr !important;
      }
      /* Prevent any accidental horizontal overflow on the body */
      html, body { overflow-x: hidden; max-width: 100%; }
    }
  `;

  const style = document.createElement('style');
  style.textContent = css;
  document.head.appendChild(style);

  // ─── ACTIVE PAGE DETECTION ───────────────────────────────────
  const pathname = window.location.pathname;
  function isActive(href) {
    if (href === '/') return pathname === '/';
    return pathname === href || pathname.startsWith(href + '/');
  }

  // ─── NAV LINKS ───────────────────────────────────────────────
  const links = [
    { href: '/buy',           label: 'Buy' },
    { href: '/sell',          label: 'Sell' },
    { href: '/neighborhoods', label: 'Neighborhoods' },
    { href: '/about',         label: 'About' },
  ];

  // ─── BUILD & INJECT ──────────────────────────────────────────
  const nav = document.createElement('nav');
  nav.id = 'site-nav';
  nav.innerHTML = `
    <a href="/" class="sn-logo"><img src="/images/logo.png" alt="Luke Allen, Austin Marketing + Development Group" width="675" height="145" /></a>
    <ul class="sn-links">
      ${links.map(l => `<li><a href="${l.href}"${isActive(l.href) ? ' class="active"' : ''}>${l.label}</a></li>`).join('')}
    </ul>
    <div class="sn-right">
      <a href="${SEARCH_URL}" class="sn-search" target="_blank" rel="noopener" aria-label="Search Listings">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/></svg>
        <span class="sn-search-label">Search Listings</span>
      </a>
      <a href="/about#contact" class="sn-cta">Talk to Luke</a>
    </div>
  `;

  // Prepend as first child of body so it renders before page content
  document.body.insertBefore(nav, document.body.firstChild);

  // ─── SCROLL HANDLER ──────────────────────────────────────────
  // Solidify nav once user scrolls past the hero (40px threshold)
  function onScroll() {
    if (window.scrollY > 40) {
      nav.classList.add('scrolled');
    } else {
      nav.classList.remove('scrolled');
    }
  }
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll(); // run once on load (handles page refreshed mid-scroll)

})();
