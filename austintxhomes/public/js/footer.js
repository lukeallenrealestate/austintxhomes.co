/**
 * AustinTXHomes - shared site footer
 * Included by every page. Edit this ONE file to update the footer everywhere.
 * Provides rich internal linking for SEO across all pages.
 */
(function () {

  const css = `
  #site-footer {
  background: #0f0f0e;
  font-family: 'Inter', system-ui, sans-serif;
  color: rgba(255,255,255,.38);
  border-top: 1px solid rgba(255,255,255,.07);
  }
  #site-footer * { box-sizing: border-box; }
  #site-footer .sf-main {
  max-width: 1180px; margin: 0 auto;
  padding: 64px 2rem 48px;
  display: grid;
  grid-template-columns: 1.6fr 1fr 1fr 1.4fr;
  gap: 3rem;
  }
  #site-footer .sf-brand-name {
  font-family: 'Cormorant Garamond', Georgia, serif;
  font-size: 1.3rem; font-weight: 400;
  color: #b8935a; letter-spacing: .04em;
  text-decoration: none; display: block; margin-bottom: .75rem;
  }
  #site-footer .sf-brand-tagline {
  font-size: 13px; color: rgba(255,255,255,.45);
  line-height: 1.7; margin-bottom: 1.25rem; max-width: 260px;
  }
  #site-footer .sf-contact-line {
  font-size: 12px; color: rgba(255,255,255,.4);
  line-height: 1.9; text-decoration: none; display: block;
  }
  #site-footer .sf-contact-line:hover { color: #b8935a; }
  #site-footer .sf-col-head {
  font-size: 10px; letter-spacing: .18em; text-transform: uppercase;
  color: rgba(255,255,255,.3); margin-bottom: 1rem; font-weight: 500;
  }
  #site-footer .sf-col-subhead {
  font-size: 9px; letter-spacing: .14em; text-transform: uppercase;
  color: rgba(255,255,255,.18); margin: .9rem 0 .4rem; font-weight: 500;
  }
  #site-footer .sf-links {
  list-style: none; margin: 0; padding: 0;
  display: flex; flex-direction: column; gap: .45rem;
  }
  #site-footer .sf-links a {
  font-size: 13px; color: rgba(255,255,255,.5);
  text-decoration: none; transition: color .2s; line-height: 1.4;
  }
  #site-footer .sf-links a:hover { color: #b8935a; }
  #site-footer .sf-links .sf-badge {
  display: inline-block; font-size: 9px; letter-spacing: .08em;
  text-transform: uppercase; background: rgba(184,147,90,.15);
  color: #b8935a; border: 1px solid rgba(184,147,90,.25);
  border-radius: 3px; padding: 1px 5px; margin-left: 5px;
  vertical-align: middle; line-height: 1.5;
  }
  #site-footer .sf-links .sf-hub-link a {
  color: #b8935a; font-size: 12px;
  }
  #site-footer .sf-bottom {
  border-top: 1px solid rgba(255,255,255,.06);
  padding: 20px 2rem;
  }
  #site-footer .sf-bottom-inner {
  max-width: 1180px; margin: 0 auto;
  display: flex; justify-content: space-between; align-items: center;
  flex-wrap: wrap; gap: .5rem;
  }
  #site-footer .sf-legal {
  font-size: 11px; color: rgba(255,255,255,.28); line-height: 1.7;
  }
  #site-footer .sf-legal a { color: rgba(255,255,255,.28); text-decoration: none; }
  #site-footer .sf-legal a:hover { color: #b8935a; }
  #site-footer .sf-bottom-links {
  display: flex; gap: 1.5rem; flex-wrap: wrap;
  }
  #site-footer .sf-bottom-links a {
  font-size: 11px; letter-spacing: .08em; text-transform: uppercase;
  color: rgba(255,255,255,.28); text-decoration: none; transition: color .2s;
  }
  #site-footer .sf-bottom-links a:hover { color: #b8935a; }
  @media (max-width: 900px) {
  #site-footer .sf-main {
  grid-template-columns: 1fr 1fr;
  gap: 2.5rem;
  }
  }
  @media (max-width: 540px) {
  #site-footer .sf-main {
  grid-template-columns: 1fr;
  padding: 40px 1.25rem 32px;
  }
  #site-footer .sf-bottom-inner { flex-direction: column; align-items: flex-start; }
  }
  `;

  const style = document.createElement('style');
  style.textContent = css;
  document.head.appendChild(style);

  const year = new Date().getFullYear();

  const footer = document.createElement('footer');
  footer.id = 'site-footer';
  footer.innerHTML = `
  <div class="sf-main">

  <!-- BRAND -->
  <div class="sf-brand">
  <a href="/" class="sf-brand-name">AustinTXHomes</a>
  <p class="sf-brand-tagline">Licensed Austin TX Realtor. Expert buyer &amp; seller representation across all of greater Austin.</p>
  <a href="tel:+12547182567" class="sf-contact-line">(254) 718-2567</a>
  <a href="mailto:Luke@austinmdg.com" class="sf-contact-line">Luke@austinmdg.com</a>
  <span class="sf-contact-line">TREC License #788149</span>
  </div>

  <!-- SERVICES -->
  <div>
  <div class="sf-col-head">Services</div>
  <ul class="sf-links">
  <li><a href="/buy">Buy a Home in Austin</a></li>
  <li><a href="/buyers-agent-austin-texas">Buyers Agent Austin Texas</a></li>
  <li><a href="/assumable-mortgage-homes-austin">Assumable Mortgage Homes</a></li>
  <li><a href="/homes-with-pool-austin">Homes with Pool in Austin</a></li>
  <li><a href="/sell">Sell Your Austin Home</a></li>
  <li><a href="/what-is-my-home-worth">What Is My Home Worth?</a></li>
  <li><a href="/sold-homes-austin">Recently Sold Homes in Austin (by ZIP)</a></li>
  <li><a href="/homes-for-sale-austin">Homes for Sale in Austin (by ZIP)</a></li>
  <li><a href="/bouldin-creek-realtor">Bouldin Creek Realtor</a></li>
  <li><a href="/travis-heights-realtor">Travis Heights Realtor</a></li>
  <li><a href="/clarksville-realtor">Clarksville Realtor</a></li>
  <li><a href="/old-enfield-realtor">Old Enfield Realtor</a></li>
  <li><a href="/rainey-street-realtor">Rainey Street Realtor</a></li>
  <li><a href="/rentals">Austin Rentals</a></li>
  <li><a href="/sienna-at-the-thompson-austin">Sienna at the Thompson</a></li>
  <li><a href="/solomon-austin-apartments">Solomon (East Austin)</a></li>
  <li><a href="/seven-austin-apartments">Seven (Downtown)</a></li>
  <li><a href="/apartments-near-tesla-gigafactory-austin">Apartments Near Tesla Gigafactory</a></li>
  <li><a href="/search" target="_blank" rel="noopener">Search All MLS Listings</a></li>
  <li><a href="/austin-homes-under-400k">Homes Under $400K in Austin</a></li>
  <li><a href="/austin-homes-under-500k">Homes Under $500K in Austin</a></li>
  <li><a href="/austin-homes-under-750k">Homes Under $750K in Austin</a></li>
  <li><a href="/austin-homes-under-1-million">Homes Under $1M in Austin</a></li>
  <li><a href="/austin-homes-big-yard">Austin Homes with Big Yards</a></li>
  <li><a href="/new-construction">New Construction Austin</a></li>
  <li><a href="/new-construction-realtor-austin">New Construction Realtor Austin</a></li>
  <li><a href="/year-end-new-construction-austin">Year-End New Construction Deals</a></li>
  <li><a href="/david-weekley-homes-austin-for-sale">David Weekley Homes For Sale</a></li>
  <li><a href="/taylor-morrison-homes-austin-for-sale">Taylor Morrison Homes For Sale</a></li>
  <li><a href="/pulte-homes-austin-for-sale">Pulte Homes For Sale</a></li>
  <li><a href="/eanes-isd-homes-for-sale">Eanes ISD Homes for Sale</a></li>
  <li><a href="/luxury-homes">Luxury Homes Austin TX</a></li>
  <li><a href="/investment-properties">Investment Properties</a></li>
  <li><a href="/fix-and-flip-calculator-austin">Fix &amp; Flip Calculator</a></li>
  <li><a href="/rental-properties-for-sale-austin">Rental Properties Austin</a></li>
  <li><a href="/austin-tx-realtor">Austin TX Realtor</a></li>
  <li><a href="/best-realtor-in-austin-tx">Best Realtor in Austin TX</a></li>
  <li><a href="/best-real-estate-agents-austin-tx">Best Real Estate Agents Austin TX</a></li>
  <li><a href="/top-austin-real-estate-agencies">Top Austin Real Estate Agencies</a></li>
  <li><a href="/top-producing-realtors-austin">Top Producing Realtors Austin</a></li>
  <li><a href="/best-real-estate-agents-first-time-buyers-austin">First-Time Buyer Agents Austin</a></li>
  <li><a href="/austin-relocation-real-estate-agent">Austin Relocation Agent</a></li>
  <li><a href="/luxury-realtor-austin">Luxury Realtor Austin</a></li>
  <li><a href="/luxury-real-estate-agents-austin-tx">Luxury Austin Real Estate Agents</a></li>
  <li><a href="/commercial-real-estate-austin">Commercial Real Estate</a></li>
  <li><a href="/1031-exchange-austin">1031 Exchange Austin</a></li>
  <li><a href="/brrrr-method-austin">BRRRR Method Austin</a></li>
  <li><a href="/condos">Austin Condos for Sale</a></li>
  <li><a href="/condos-for-sale-in-the-austonian">Austonian Condos for Sale</a></li>
  <li><a href="/condos-for-rent-in-the-austonian">Austonian Condos for Rent</a></li>
  <li><a href="/condos-for-sale-in-the-modern">The Modern Condos for Sale</a></li>
  <li><a href="/condos-for-rent-in-the-modern">The Modern Condos for Rent</a></li>
  <li><a href="/deal-radar">Deal Radar <span class="sf-badge">New</span></a></li>
  </ul>

  <div class="sf-col-subhead">For Builders &amp; Developers</div>
  <ul class="sf-links">
  <li><a href="/austin-new-construction-listing-agent">New Construction Listing Agent</a></li>
  <li><a href="/sell-spec-homes-austin">Sell Spec Homes Austin</a></li>
  <li><a href="/austin-townhome-development-sales">Townhome Development Sales</a></li>
  <li><a href="/austin-duplex-project-listing-services">Duplex Project Listing</a></li>
  <li><a href="/austin-infill-development-broker">Infill Development Broker</a></li>
  <li><a href="/austin-condo-regime-sales">Condo Regime Sales</a></li>
  <li><a href="/build-to-rent-austin-broker">Build-to-Rent Broker</a></li>
  <li><a href="/austin-developer-land-acquisition">Developer Land Acquisition</a></li>
  <li><a href="/sell-bulk-new-construction-austin">Bulk New Construction Sale</a></li>
  <li><a href="/austin-new-construction-market-report">New Construction Market Report</a></li>
  <li><a href="/builder-broker-roi-calculator">Builder ROI Calculator</a></li>
  <li><a href="/austin-home-initiative-developer-guide">HOME Initiative Developer Guide</a></li>
  </ul>

  <div class="sf-col-subhead">School Districts</div>
  <ul class="sf-links">
  <li><a href="/eanes-isd-homes-for-sale">Eanes ISD Homes</a></li>
  <li><a href="/austin-isd-homes-for-sale">Austin ISD Homes</a></li>
  <li><a href="/leander-isd-homes-for-sale">Leander ISD Homes</a></li>
  <li><a href="/round-rock-isd-homes-for-sale">Round Rock ISD Homes</a></li>
  <li><a href="/lake-travis-isd-homes-for-sale">Lake Travis ISD Homes</a></li>
  <li><a href="/hays-isd-homes-for-sale">Hays CISD Homes</a></li>
  <li><a href="/pflugerville-isd-homes-for-sale">Pflugerville ISD Homes</a></li>
  </ul>

  <div class="sf-col-subhead">Divorce Real Estate</div>
  <ul class="sf-links">
  <li><a href="/divorce-realtor-austin">Divorce Realtor Austin</a></li>
  <li><a href="/sell-home-during-divorce-austin">Sell Home During Divorce</a></li>
  <li><a href="/buying-home-after-divorce-austin">Buy After Divorce Austin</a></li>
  </ul>

  <div class="sf-col-subhead">Sell by Home Style</div>
  <ul class="sf-links">
  <li><a href="/sell-luxury-home-austin">Sell a Luxury Home</a></li>
  <li><a href="/sell-midcentury-modern-home-austin">Sell a Mid-Century Modern</a></li>
  <li><a href="/sell-ranch-home-austin">Sell a Ranch-Style Home</a></li>
  <li><a href="/sell-contemporary-home-austin">Sell a Contemporary Home</a></li>
  <li><a href="/sell-craftsman-home-austin">Sell a Craftsman Bungalow</a></li>
  <li><a href="/sell-townhome-austin">Sell a Townhome</a></li>
  <li><a href="/sell-condo-austin">Sell a Condo</a></li>
  </ul>
  </div>

  <!-- GUIDES & MOVING -->
  <div>
  <div class="sf-col-head">Austin Guides</div>
  <ul class="sf-links">
  <li><a href="/best-austin-realtors-2026">Best Austin Realtors ${year} <span class="sf-badge">New</span></a></li>
  <li><a href="/moving-to-austin-from-california-realtor">California to Austin Realtor <span class="sf-badge">New</span></a></li>
  <li><a href="/austin-market-pulse">Weekly Market Report <span class="sf-badge">New</span></a></li>
  <li><a href="/market-report">Market Report ${year} <span class="sf-badge">Live</span></a></li>
  <li><a href="/austin-multifamily-market-report">Multifamily Report <span class="sf-badge">Live</span></a></li>
  <li><a href="/austin-buyers-or-sellers-market">Buyer's or Seller's Market? <span class="sf-badge">Live</span></a></li>
  <li><a href="/austin-home-prices-falling">Are Austin Prices Falling?</a></li>
  <li><a href="/ut-austin-out-of-state-parent-guide">UT Austin Parent Guide</a></li>
  <li><a href="/texas-residency-ut-austin-in-state-tuition">UT In-State Tuition Guide</a></li>
  <li><a href="/condos-near-ut-austin">Condos Near UT Austin</a></li>
  <li><a href="/moving-to-austin">Moving to Austin Guide</a></li>
  <li><a href="/cost-of-living">Austin Cost of Living ${year}</a></li>
  <li><a href="/first-time-buyers">First-Time Buyer Guide</a></li>
  <li><a href="/best-family-friendly-neighborhoods-austin-good-schools">Family Neighborhoods &amp; Schools</a></li>
  <li><a href="/single-family-homes-south-lamar-austin-under-600k">Sub-$600K Homes Near South Lamar</a></li>
  <li><a href="/commute-time-mueller-to-downtown-austin-tech">Mueller to Downtown Commute</a></li>
  <li><a href="/central-austin-neighborhoods-vs-round-rock-suburbs">Central Austin vs. Round Rock</a></li>
  <li><a href="/is-austin-housing-market-crashing-or-normalizing">Is Austin Crashing or Normalizing?</a></li>
  <li><a href="/how-much-house-can-i-afford-in-austin-tx-150k-income">Affordability Calculator, $150K Income</a></li>
  <li><a href="/austin-property-taxes-explained-travis-county">Austin Property Taxes Explained</a></li>
  <li><a href="/modern-homes-with-pools-78704">Modern Pool Homes in 78704</a></li>
  <li><a href="/new-construction-homes-south-austin-no-hoa">New Construction South Austin, No HOA</a></li>
  <li><a href="/tips-negotiating-strong-buyers-market-austin">Buyer's Market Negotiation Tips</a></li>
  <li><a href="/best-upcoming-neighborhoods-apple-campus-north-austin">Apple Campus Neighborhoods</a></li>
  <li><a href="/affordable-suburbs-samsung-semiconductor-taylor">Samsung Taylor Affordable Suburbs</a></li>
  <li><a href="/austin-areas-highest-yoy-property-appreciation-tech-jobs">Highest YoY Appreciation Areas</a></li>
  <li><a href="/austin-homebuyer-report-2026-q3">Austin Homebuyer Report Q3 2026 <span class="sf-badge">New</span></a></li>
  <li><a href="/about">About Luke Allen</a></li>
  <li><a href="/luke-allen">Luke Allen (Bio &amp; Credentials)</a></li>
  <li><a href="/sell-house-78704-austin">Sell Your 78704 House</a></li>
  <li><a href="/sell-house-78701-austin">Sell Your 78701 Condo</a></li>
  <li><a href="/sell-house-78702-austin">Sell Your 78702 Home</a></li>
  <li><a href="/sell-house-78703-austin">Sell Your Tarrytown Home (78703)</a></li>
  <li><a href="/sell-house-78705-austin">Sell Your 78705 Condo or Home</a></li>
  <li><a href="/sell-house-78723-austin">Sell Your Mueller Home (78723)</a></li>
  <li><a href="/100-bonus-depreciation-real-estate">100% Bonus Depreciation (OBBBA) Guide</a></li>
  <li><a href="/about#contact">Contact Luke</a></li>
  </ul>

  <div class="sf-col-subhead">City Relocation Guides</div>
  <ul class="sf-links">
  <li class="sf-hub-link"><a href="/moving-to-austin-guides">All City Guides →</a></li>
  <li><a href="/moving-from-los-angeles-to-austin">From Los Angeles</a></li>
  <li><a href="/moving-from-new-york-to-austin">From New York</a></li>
  <li><a href="/moving-from-chicago-to-austin">From Chicago</a></li>
  <li><a href="/moving-from-sf-to-austin">From San Francisco</a></li>
  <li><a href="/moving-from-seattle-to-austin">From Seattle</a></li>
  <li><a href="/moving-from-phoenix-to-austin">From Phoenix &amp; Scottsdale</a></li>
  <li><a href="/moving-from-denver-to-austin">From Denver</a></li>
  <li><a href="/moving-from-minneapolis-to-austin">From Minneapolis</a></li>
  <li><a href="/moving-from-portland-to-austin">From Portland</a></li>
  <li><a href="/moving-from-boston-to-austin">From Boston</a></li>
  <li><a href="/moving-from-dc-to-austin">From Washington DC</a></li>
  <li><a href="/moving-from-atlanta-to-austin">From Atlanta</a></li>
  </ul>

  <div class="sf-col-subhead">Employer Relocation Guides</div>
  <ul class="sf-links">
  <li class="sf-hub-link"><a href="/employer-relocation-austin">All Employer Guides →</a></li>
  <li><a href="/austin-tech-corridor">Austin Tech Corridors Map <span class="sf-badge">New</span></a></li>
  <li><a href="/apple-austin-relocation">Apple</a></li>
  <li><a href="/google-austin-relocation">Google</a></li>
  <li><a href="/tesla-austin-relocation">Tesla</a></li>
  <li><a href="/oracle-austin-relocation">Oracle</a></li>
  <li><a href="/dell-austin-relocation">Dell</a></li>
  <li><a href="/samsung-austin-relocation">Samsung</a></li>
  <li><a href="/nvidia-austin-relocation">Nvidia</a></li>
  <li><a href="/meta-austin-relocation">Meta</a></li>
  <li><a href="/amazon-austin-relocation">Amazon</a></li>
  <li><a href="/schwab-austin-relocation">Charles Schwab</a></li>
  <li><a href="/amd-austin-relocation">AMD</a></li>
  <li><a href="/indeed-austin-relocation">Indeed</a></li>
  <li><a href="/ibm-austin-relocation">IBM</a></li>
  <li><a href="/salesforce-austin-relocation">Salesforce</a></li>
  </ul>

  <div class="sf-col-subhead">Homes Near Employers</div>
  <ul class="sf-links">
  <li><a href="/homes-for-sale-near-apple-austin">Near Apple</a></li>
  <li><a href="/homes-for-sale-near-google-austin">Near Google</a></li>
  <li><a href="/homes-for-sale-near-tesla-austin">Near Tesla</a></li>
  <li><a href="/homes-for-sale-near-oracle-austin">Near Oracle</a></li>
  <li><a href="/homes-for-sale-near-dell-austin">Near Dell</a></li>
  <li><a href="/homes-for-sale-near-samsung-austin">Near Samsung</a></li>
  <li><a href="/homes-for-sale-near-nvidia-austin">Near Nvidia</a></li>
  <li><a href="/homes-for-sale-near-meta-austin">Near Meta</a></li>
  <li><a href="/homes-for-sale-near-amazon-austin">Near Amazon</a></li>
  <li><a href="/homes-for-sale-near-amd-austin">Near AMD</a></li>
  <li><a href="/homes-for-sale-near-indeed-austin">Near Indeed</a></li>
  <li><a href="/homes-for-sale-near-ibm-austin">Near IBM</a></li>
  <li><a href="/homes-for-sale-near-salesforce-austin">Near Salesforce</a></li>
  </ul>
  </div>

  <!-- NEIGHBORHOODS -->
  <div>
  <div class="sf-col-head">Neighborhoods</div>
  <ul class="sf-links">
  <li><a href="/neighborhoods/mueller">Mueller</a></li>
  <li><a href="/neighborhoods/hyde-park">Hyde Park</a></li>
  <li><a href="/neighborhoods/crestview">Crestview</a></li>
  <li><a href="/neighborhoods/brentwood">Brentwood</a></li>
  <li><a href="/neighborhoods/tarrytown">Tarrytown</a></li>
  <li><a href="/east-austin-realtor">East Austin</a></li>
  <li><a href="/neighborhoods/bouldin-creek">Bouldin Creek</a></li>
  <li><a href="/neighborhoods/clarksville">Clarksville</a></li>
  <li><a href="/neighborhoods/south-congress">South Congress</a></li>
  <li><a href="/neighborhoods/westlake-hills">Westlake Hills</a></li>
  <li><a href="/round-rock">Round Rock Hub</a></li>
  <li><a href="/neighborhoods/cedar-park">Cedar Park</a></li>
  <li><a href="/neighborhoods/georgetown">Georgetown</a></li>
  <li><a href="/neighborhoods/pflugerville">Pflugerville</a></li>
  <li><a href="/neighborhoods/kyle">Kyle</a></li>
  <li><a href="/neighborhoods/leander">Leander</a></li>
  <li><a href="/neighborhoods/buda">Buda</a></li>
  <li><a href="/driftwood-tx">Driftwood TX Homes</a></li>
  <li><a href="/lago-vista-tx">Lago Vista TX Homes</a></li>
  <li><a href="/briarcliff-tx">Briarcliff TX Homes</a></li>
  <li><a href="/spicewood-tx">Spicewood TX Homes</a></li>
  <li><a href="/rob-roy-austin">Rob Roy Austin</a></li>
  <li><a href="/steiner-ranch-austin">Steiner Ranch Austin</a></li>
  <li><a href="/lakeway-tx">Lakeway TX Homes</a></li>
  <li><a href="/bee-cave-tx">Bee Cave TX Homes</a></li>
  <li><a href="/dripping-springs-realtor">Dripping Springs TX</a></li>
  <li><a href="/neighborhoods/hudson-bend">Hudson Bend Austin</a></li>
  <li><a href="/neighborhoods/horseshoe-bay">Horseshoe Bay</a></li>
  <li><a href="/neighborhoods/pedernales-river">Pedernales River</a></li>
  <li><a href="/neighborhoods">Browse All 42 Neighborhoods →</a></li>
  </ul>

  <div class="sf-col-subhead">Round Rock Neighborhoods</div>
  <ul class="sf-links">
  <li class="sf-hub-link"><a href="/round-rock">Round Rock Hub →</a></li>
  <li><a href="/round-rock/teravista">Teravista</a></li>
  <li><a href="/round-rock/forest-creek">Forest Creek</a></li>
  <li><a href="/round-rock/paloma-lake">Paloma Lake</a></li>
  <li><a href="/round-rock/behrens-ranch">Behrens Ranch</a></li>
  <li><a href="/round-rock/brushy-creek">Brushy Creek</a></li>
  <li><a href="/round-rock/mayfield-ranch">Mayfield Ranch</a></li>
  <li><a href="/round-rock/cat-hollow">Cat Hollow</a></li>
  <li><a href="/round-rock/stone-canyon">Stone Canyon</a></li>
  <li><a href="/round-rock/sonoma">Sonoma</a></li>
  <li><a href="/round-rock/vista-oaks">Vista Oaks</a></li>
  </ul>

  <div class="sf-col-subhead">Specialist Sites</div>
  <ul class="sf-links">
  <li><a href="https://newhomesaustin.co" rel="noopener">New Homes Austin, new construction</a></li>
  <li><a href="https://roundrockhomes.co" rel="noopener">Round Rock Homes</a></li>
  <li><a href="https://www.tarrytownatxhomes.com" rel="noopener">Tarrytown &amp; Lake Austin</a></li>
  <li><a href="https://www.clarksvilleaustinhomes.com" rel="noopener">Clarksville Homes</a></li>
  <li><a href="https://www.fifthandwestaustin.com" rel="noopener">Fifth &amp; West Residences</a></li>
  <li><a href="https://lukeallenaustin.com" rel="noopener">Luke Allen, REALTOR</a></li>
  </ul>
  </div>

  </div>

  <div class="sf-bottom">
  <div class="sf-bottom-inner">
  <p class="sf-legal">
  &copy; ${year} Austin TX Homes &nbsp;·&nbsp; Luke Allen, TREC #788149 &nbsp;·&nbsp; Austin Marketing + Development Group &nbsp;·&nbsp;
  <a href="https://www.trec.texas.gov" target="_blank" rel="noopener">Texas Real Estate Commission</a>
  </p>
  <nav class="sf-bottom-links">
  <a href="/sitemap.xml">Sitemap</a>
  <a href="/about">About</a>
  <a href="/about#contact">Contact</a>
  </nav>
  </div>
  </div>
  `;

  document.body.appendChild(footer);

  // Deferred hero video loader - defers 24 MB video download until after page is interactive.
  // Works on any <video data-src="..."> on the page.
  function loadDeferredVideos() {
  document.querySelectorAll('video[data-src]').forEach(vid => {
  if (vid.src) return;
  vid.addEventListener('canplay', () => vid.classList.add('ready'), { once: true });
  vid.src = vid.dataset.src;
  vid.load();
  });
  }
  if (document.readyState === 'complete') setTimeout(loadDeferredVideos, 100);
  else window.addEventListener('load', () => setTimeout(loadDeferredVideos, 100), { once: true });

  // Load edit-mode overlay for admin users (lightweight - exits immediately for non-admins)
  try {
  var u = JSON.parse(localStorage.getItem('idx_user') || '{}');
  if (u.role === 'admin') {
  var s = document.createElement('script');
  s.src = '/js/edit-mode.js';
  s.defer = true;
  document.body.appendChild(s);
  }
  } catch (_) {}

  // ── LEAD-CAPTURE SAFETY NET ────────────────────────────────────────────
  // Historically most page-specific contact forms had no JS submit handler
  // and no action attribute, so hitting Submit did a GET to the same page
  // and silently dropped every lead. This global handler catches any form
  // that hasn't already been intercepted by the page's own script, POSTs
  // the fields to /api/contact (which forwards to email + Realtor OS CRM),
  // and shows an inline success/error. Runs on capture so page-level
  // handlers that call preventDefault + return still win.
  function isContactForm(form) {
    if (!form || form.dataset.leadHandled === 'true') return false;
    // Skip search boxes, auth forms, and any form that opts out.
    if (form.matches('[data-no-lead-handler]')) return false;
    if (form.action && /\/search|\/login|\/signup|\/auth|\/subscribe|\/unsubscribe|\/calculate|\/api\//i.test(form.action)) return false;
    // Must have a name field OR an email/contact field to be a lead form.
    return !!(form.querySelector('input[name="name"]') && form.querySelector('input[name="email"], input[name="contact"], input[type="email"]'));
  }

  function getVal(form, sel) { const el = form.querySelector(sel); return el && el.value ? el.value.trim() : ''; }

  async function submitLead(form) {
    // Prevent double-submit by disabling the button.
    const btn = form.querySelector('button[type="submit"], input[type="submit"]');
    const origBtnHtml = btn ? btn.innerHTML : null;
    if (btn) { btn.disabled = true; btn.innerHTML = 'Sending...'; }

    // Extract every named input/select/textarea and coerce into the shape
    // /api/contact expects: name, email, phone, source, plus any extras.
    const data = {};
    Array.from(form.elements).forEach(el => {
      if (!el.name || el.type === 'submit' || el.type === 'button') return;
      data[el.name] = el.value != null ? String(el.value).trim() : '';
    });

    // Default source to the current URL slug if not already set by the form.
    if (!data.source) data.source = (window.location.pathname || '/').replace(/^\//, '') || 'home';

    // Recovery: legacy forms have `name="contact"` as a combined field.
    // If it looks like an email, promote it to `email`.
    const looksLikeEmail = v => typeof v === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.trim());
    const looksLikePhone = v => typeof v === 'string' && /^[\d().+\-\s]{7,}$/.test(v.trim());
    if (!data.email && data.contact && looksLikeEmail(data.contact)) data.email = data.contact;
    if (!data.phone && data.contact && looksLikePhone(data.contact)) data.phone = data.contact;

    // Build a friendly `message` field so the CRM/email has full context.
    const parts = [];
    if (data.notes) parts.push(data.notes);
    if (data.message && data.message !== data.notes) parts.push(data.message);
    if (data.intent) parts.push('Intent: ' + data.intent);
    if (data.neighborhood) parts.push('Neighborhood: ' + data.neighborhood);
    if (data.timeline) parts.push('Timeline: ' + data.timeline);
    if (data.budget) parts.push('Budget: ' + data.budget);
    if (data.interestedPlan) parts.push('Interested in: ' + data.interestedPlan);
    if (data.planType) parts.push('Plan type: ' + data.planType);
    if (parts.length && !data.message) data.message = parts.join(' | ');

    try {
      const res = await fetch('/api/contact', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data)
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok && !json.error) {
        showFormMessage(form, 'Thanks. Luke will reach out shortly.', 'success');
        form.reset();
        // Reset button after a beat in case the user wants to submit again later
        setTimeout(() => { if (btn) { btn.disabled = false; btn.innerHTML = origBtnHtml; } }, 3000);
      } else {
        const msg = json.error || 'Something went wrong. Please email Luke@austinmdg.com or call (254) 718-2567.';
        showFormMessage(form, msg, 'error');
        if (btn) { btn.disabled = false; btn.innerHTML = origBtnHtml; }
      }
    } catch (e) {
      showFormMessage(form, 'Network error. Please email Luke@austinmdg.com or call (254) 718-2567.', 'error');
      if (btn) { btn.disabled = false; btn.innerHTML = origBtnHtml; }
    }
  }

  function showFormMessage(form, msg, kind) {
    let box = form.querySelector('.lead-msg');
    if (!box) {
      box = document.createElement('div');
      box.className = 'lead-msg';
      box.style.cssText = 'margin-top:12px;padding:12px 14px;border-radius:4px;font-size:14px;line-height:1.5;';
      form.appendChild(box);
    }
    box.textContent = msg;
    box.style.background = kind === 'success' ? '#e8f4ea' : '#fbeaea';
    box.style.color = kind === 'success' ? '#2d6a30' : '#8a2020';
    box.style.border = '1px solid ' + (kind === 'success' ? '#b7d9bb' : '#e3b0b0');
  }

  // Attach on capture so we intercept before browser's default submit fires,
  // but page-level handlers that already call preventDefault continue to win.
  document.addEventListener('submit', function (e) {
    const form = e.target;
    if (!isContactForm(form)) return;
    e.preventDefault();
    form.dataset.leadHandled = 'true';
    submitLead(form);
  }, true);

})();
