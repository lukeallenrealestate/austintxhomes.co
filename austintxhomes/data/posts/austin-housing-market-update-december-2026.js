'use strict';
// Dated post: every figure is frozen as of 2026-12-16 (CLAUDE.md s13).
// Sources: lib/marketFlow.js (weekly exits and closings), the live listing feed
// (asking prices, cuts, days listed, under-contract share). Left = withdrawn,
// expired or on hold, including homes later relisted, so every week compares.

const WEEKS = [ // [week starting, left without selling, closed]
  ['Sep 7', 154, 172], ['Sep 14', 127, 163], ['Sep 21', 140, 159], ['Sep 28', 276, 239], ['Oct 5', 125, 156],
  ['Oct 12', 133, 166], ['Oct 19', 117, 158], ['Oct 26', 198, 180], ['Nov 2', 195, 158], ['Nov 9', 131, 133],
  ['Nov 16', 150, 147], ['Nov 23', 130, 94], ['Nov 30', 298, 206], ['Dec 7', 185, 154],
];

function chart() {
  const W = 680, H = 300, L = 38, R = 16, T = 14, B = 34, MAX = 300;
  const x = i => +(L + i * (W - L - R) / (WEEKS.length - 1)).toFixed(1);
  const y = v => +(T + (1 - v / MAX) * (H - T - B)).toFixed(1);
  const path = k => WEEKS.map((w, i) => (i ? 'L' : 'M') + x(i) + ' ' + y(w[k])).join('');
  const last = WEEKS.length - 1;
  const grid = [0, 100, 200, 300].map(v => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text x="${L - 8}" y="${y(v) + 4}" text-anchor="end">${v}</text>`).join('');
  const ticks = WEEKS.map((w, i) => (i % 3 === 0 || i === last) && i !== last - 1 ? `<text x="${x(i)}" y="${H - 10}" text-anchor="${i === last ? 'end' : i ? 'middle' : 'start'}">${w[0]}</text>` : '').join('');
  return `<figure class="mu-fig" id="muFlow">
  <figcaption><strong>Homes leaving the Austin market each week, by how they left</strong>City of Austin, weeks beginning September 7 to December 7, 2026</figcaption>
  <div class="mu-legend"><span><i class="k-left"></i>Came off without selling</span><span><i class="k-sold"></i>Closed</span></div>
  <div class="mu-plot">
   <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Line chart. From early September to mid October more Austin homes closed than came off the market unsold in most weeks. Since the last week of October, more have come off unsold in every week but one.">
    <g class="mu-grid">${grid}</g><g class="mu-grid">${ticks}</g>
    <line class="mu-cross" y1="${T}" y2="${H - B}" x1="0" x2="0" hidden></line>
    <path class="l-sold" d="${path(2)}"/><path class="l-left" d="${path(1)}"/>
    <circle class="c-sold" cx="${x(last)}" cy="${y(WEEKS[last][2])}" r="4.5"/><circle class="c-left" cx="${x(last)}" cy="${y(WEEKS[last][1])}" r="4.5"/>
   </svg>
   <div class="mu-tip" hidden></div>
  </div>
  <details><summary>See the weekly numbers</summary><table><thead><tr><th>Week of</th><th>Came off unsold</th><th>Closed</th></tr></thead><tbody>${WEEKS.map(w => `<tr><td>${w[0]}</td><td>${w[1]}</td><td>${w[2]}</td></tr>`).join('')}</tbody></table></details>
 </figure>
 <script>(function(){var f=document.getElementById('muFlow'),s=f.querySelector('svg'),c=f.querySelector('.mu-cross'),t=f.querySelector('.mu-tip'),D=${JSON.stringify(WEEKS)},L=${L},R=${R},W=${W};
 function hide(){t.hidden=true;c.setAttribute('hidden','')}
 function row(k,v,n){var d=document.createElement('div'),i=document.createElement('i'),b=document.createElement('b');i.className=k;b.textContent=v;d.appendChild(i);d.appendChild(b);d.appendChild(document.createTextNode(' '+n));return d}
 s.addEventListener('pointermove',function(e){var r=s.getBoundingClientRect(),p=(e.clientX-r.left)/r.width*W,i=Math.max(0,Math.min(D.length-1,Math.round((p-L)/((W-L-R)/(D.length-1))))),x=L+i*(W-L-R)/(D.length-1);
 c.removeAttribute('hidden');c.setAttribute('x1',x);c.setAttribute('x2',x);t.textContent='';var h=document.createElement('span');h.textContent='Week of '+D[i][0];t.appendChild(h);t.appendChild(row('k-left',D[i][1],'came off unsold'));t.appendChild(row('k-sold',D[i][2],'closed'));t.hidden=false;
 var px=x/W*r.width;t.style.left=Math.max(0,Math.min(r.width-t.offsetWidth,px+(px>r.width/2?-t.offsetWidth-12:12)))+'px'});
 s.addEventListener('pointerleave',hide)})();</script>`;
}

const bars = (rows, max) => `<div class="mu-bars">${rows.map(([n, v]) => `<div><span>${n}</span><em><i style="width:${(100 * v / max).toFixed(1)}%"></i></em><b>${v}%</b></div>`).join('')}</div>`;

const faq = [
  ['Is Austin a buyer\'s market in December 2026?', 'Buyers have the stronger hand on homes that have been listed a while, and much less on new listings. As of December 16, 2026, 54% of homes for sale in the City of Austin are listed below their original price and half have been listed at least 95 days. But homes in their first 30 days are 15% of what is for sale and about 26% of what went under contract in the past week.'],
  ['Are home prices dropping in Austin?', 'Asking prices are drifting, not plunging. The median asking price in the City of Austin is $495,000, against $500,000 in mid-November 2026. The bigger movement is on individual homes: more than half have been cut, by 7.7% on average. Texas does not make sale prices public, so these are asking prices.'],
  ['How many homes are for sale in Austin right now?', 'There were 3,399 houses, condos, townhomes, duplexes and manufactured homes for sale in the City of Austin on December 16, 2026, down 19% from 4,178 in mid-November. Across the greater Austin metro there were about 10,700.'],
  ['Should I sell my Austin home now or wait until spring?', 'If the home is ready, there is a real case for listing early. Competition has thinned: new listings fell 36% between the first and second halves of the fall, while closings fell 12%. Some of the sellers who stepped away are likely to come back after the holidays. If the home needs work or the price is a stretch, use the winter to fix that first.'],
];

const css = `
.post-layout.wide{max-width:1080px}.post-hero-inner{max-width:1016px}.mu-lead{font-family:'Cormorant Garamond',serif;font-size:27px!important;line-height:1.38!important;color:var(--ink)!important}
.mu-key{display:grid;grid-template-columns:repeat(4,1fr);border-top:1px solid var(--ink);border-bottom:1px solid var(--border);margin:32px 0 12px}
.mu-key div{padding:18px 14px 16px 0}.mu-key div+div{padding-left:14px;border-left:1px solid var(--border)}
.mu-key b{display:block;font-size:27px;font-weight:600;color:var(--ink);line-height:1.1;letter-spacing:-.01em}.mu-key span{display:block;font-size:12.5px;line-height:1.45;color:var(--mid);margin-top:7px}
.post-content .mu-asof{font-size:12px;color:var(--mid);margin-bottom:8px}
.mu-fig{margin:30px 0 28px;padding:22px 22px 16px;border:1px solid var(--border);border-radius:var(--r)}
.mu-fig figcaption{font-size:13px;color:var(--mid);line-height:1.5}.mu-fig figcaption strong{display:block;font-size:15.5px;font-weight:600;color:var(--ink)}
.mu-legend{display:flex;flex-wrap:wrap;gap:6px 22px;font-size:13px;color:var(--text);margin:14px 0 6px}.mu-legend span{display:inline-flex;align-items:center;gap:8px}
.mu-fig i.k-left,.mu-fig i.k-sold{display:inline-block;width:18px;height:3px;border-radius:2px;background:#b07a2e}.mu-fig i.k-sold{background:#15639b}
.mu-plot{position:relative}.mu-plot svg{display:block;width:100%;height:auto;overflow:visible;touch-action:pan-y}
.mu-grid line{stroke:#e5dfd4;stroke-width:1}.mu-grid text{font:12px 'Inter',sans-serif;fill:#5c5b57}
.mu-plot path{fill:none;stroke-width:2.2;stroke-linejoin:round;stroke-linecap:round}.l-left{stroke:#b07a2e}.l-sold{stroke:#15639b}
.mu-plot circle{stroke:#fff;stroke-width:2}.c-left{fill:#b07a2e}.c-sold{fill:#15639b}.mu-cross{stroke:#999690;stroke-width:1}.mu-cross[hidden]{display:none}
.mu-tip{position:absolute;top:4px;background:#fff;border:1px solid var(--border);border-radius:4px;box-shadow:0 4px 14px rgba(0,0,0,.1);padding:9px 12px;font-size:12.5px;color:var(--mid);pointer-events:none;white-space:nowrap;line-height:1.7}.mu-tip[hidden]{display:none}
.mu-tip>span{display:block}.mu-tip b{color:var(--ink);font-size:14px}.mu-tip i{margin-right:7px;vertical-align:middle}
.mu-fig details{border-top:1px solid var(--border);margin-top:10px;padding-top:10px;font-size:13px}.mu-fig summary{cursor:pointer;color:var(--mid)}.mu-fig table{margin:10px 0 4px}
.post-content td:not(:first-child),.post-content th:not(:first-child){text-align:right;font-variant-numeric:tabular-nums}
.mu-two{display:grid;grid-template-columns:1fr 1fr;gap:34px;margin:24px 0 26px}.mu-two h3{font-family:'Inter',sans-serif!important;font-size:14px!important;font-weight:600!important;margin:0 0 12px!important}
.mu-bars div{display:grid;grid-template-columns:118px 1fr 38px;gap:10px;align-items:center;font-size:13.5px;padding:5px 0}.mu-bars em{display:block}.mu-bars i{display:block;height:14px;background:#15639b;border-radius:0 4px 4px 0}.mu-bars b{font-weight:600;color:var(--ink);text-align:right;font-variant-numeric:tabular-nums}
.mu-do{border-left:3px solid var(--gold);background:var(--warm);padding:4px 26px 12px;margin:34px 0}.mu-do h2{margin-top:24px!important}.post-content .mu-do ul{color:var(--text);font-size:16px;margin-left:20px}.mu-do li{margin-bottom:12px}
.mu-btn{display:inline-block;background:var(--gold);color:#fff!important;border:0!important;border-radius:var(--r);padding:13px 22px;font-size:13px;font-weight:600;margin:4px 0 14px}
.post-content .mu-fine{font-size:13px;line-height:1.7;color:var(--mid)}.mu-q{border-top:1px solid var(--border);padding:18px 0 2px}.post-content .mu-q h3{margin:0 0 8px;font-size:22px}
@media(max-width:820px){.mu-key{grid-template-columns:1fr 1fr}.mu-key div{padding:16px 12px 14px 0}.mu-key div:nth-child(3){padding-left:0;border-left:0}.mu-key div:nth-child(n+3){border-top:1px solid var(--border)}}
@media(max-width:600px){.mu-lead{font-size:23px!important}.mu-two{grid-template-columns:1fr;gap:26px}.mu-fig{padding:18px 14px 12px}.mu-grid text{font-size:22px}.mu-do{padding:4px 18px 10px}.post-content th,.post-content td{padding:9px 8px;font-size:13px}}
`;

const content = `
<p class="mu-lead">More Austin homes are now coming off the market without a buyer than with one. In the last seven full weeks, 1,287 listings in the City of Austin were withdrawn, expired or put on hold. Over the same weeks, 1,072 closed.</p>
<p>In the seven weeks before that, sales were ahead. The change barely shows in the median price, so it is easy to miss. It matters a lot if you plan to buy or sell in Austin this winter.</p>

<div class="mu-key">
 <div><b>3,399</b><span>homes for sale in the city, down 19% since mid-November</span></div>
 <div><b>$495K</b><span>median asking price, against $500K in mid-November</span></div>
 <div><b>54%</b><span>are listed below their original price</span></div>
 <div><b>95 days</b><span>is how long the typical home has been listed</span></div>
</div>
<p class="mu-asof">City of Austin, December 16, 2026. Counted from the ACTRIS MLS feed.</p>

<h2>Inventory is falling because sellers are stepping away</h2>
<p>Homes for sale in the city dropped from 4,178 in mid-November to 3,399 today. It would be easy to read that as a market heating up. The way those homes left says otherwise.</p>
${chart()}
<p>In early fall, 53 of every 100 homes that left the market had sold. Since the last week of October it has been 45. Fewer sellers are starting, too: new listings fell from 1,987 in the first seven weeks to 1,276 in the next seven, a 36% drop. Closings fell only 12%.</p>
<p>Some of this is the calendar. Sellers often take a home down for the holidays, and many listing agreements end with the month, which helps explain the two spikes on the chart. My weekly record starts this fall, so I cannot tell you whether this December is worse than last December. What it does show is that buyers have pulled back much less than sellers have.</p>

<h2>Most of them cut the price. They cut it late.</h2>
<p>Among homes that came off since November 9 and have stayed off, the typical one had been listed 108 days, and 61% had already reduced the price. Here is when Austin sellers cut:</p>
<table>
<thead><tr><th>Time on the market</th><th>Homes for sale</th><th>Have cut the price</th><th>Average cut</th></tr></thead>
<tbody>
<tr><td>First two weeks</td><td>269</td><td>1%</td><td>few cuts</td></tr>
<tr><td>15 to 30 days</td><td>250</td><td>18%</td><td>4.3%</td></tr>
<tr><td>31 to 60 days</td><td>543</td><td>38%</td><td>4.9%</td></tr>
<tr><td>61 to 90 days</td><td>558</td><td>60%</td><td>5.5%</td></tr>
<tr><td>3 to 6 months</td><td>1,070</td><td>70%</td><td>7.5%</td></tr>
<tr><td>Over 6 months</td><td>709</td><td>72%</td><td>10.9%</td></tr>
</tbody>
</table>
<p>Now set that against what buyers choose. Homes in their first 30 days are 15% of what is for sale, but about 26% of what went under contract in the past week. Buyers look hardest at a home when it is new. Most price cuts come after that window has closed.</p>

<h2>What is selling, and where</h2>
<p>The quickest read on demand is the share of homes already under contract. Houses in the city are at 22%. Condos are at about 11%, and in downtown's 78701 it is 7%.</p>
<div class="mu-two">
 <div><h3>Under contract by asking price, City of Austin</h3>${bars([['Under $400K', 18], ['$400K to $600K', 17], ['$600K to $1M', 21], ['$1M to $2M', 22], ['$2M and up', 14]], 30)}</div>
 <div><h3>Under contract by area</h3>${bars([['Hutto', 25], ['Kyle', 23], ['Pflugerville', 22], ['Round Rock', 17], ['Lago Vista', 11], ['Wimberley', 7]], 30)}</div>
</div>
<p>Inside the city, <a href="/homes-for-sale-in-78731">78731</a> in Northwest Hills (27%) and <a href="/homes-for-sale-in-78746">78746</a> in the Westlake area (24%) are well above average. East Austin's <a href="/homes-for-sale-in-78721">78721</a> is at 10%. One caution on Hutto and <a href="/neighborhoods/kyle">Kyle</a>: both have a lot of new construction, and a home can sit under contract for months while it is being built, which pushes their numbers up.</p>

<div class="mu-do">
<h2>If you are buying this winter</h2>
<ul>
<li><strong>Start with homes listed 90 days or more.</strong> They are just over half of what is for sale in the city, and seven in ten have already been cut. Those sellers have had months of feedback.</li>
<li><strong>Ask about homes that just came off.</strong> An owner who stopped in December may still want to sell. Your agent can find out whether a private showing is possible.</li>
<li><strong>Do not count on a discount for a fresh, well-priced house.</strong> That is the part of the market that is still moving.</li>
<li><strong>Work on the payment as well as the price.</strong> Some sellers have a low-rate loan a buyer can take over. I keep a <a href="/assumable-mortgage-homes-austin">live list of Austin homes with an assumable mortgage</a>.</li>
</ul>
</div>

<div class="mu-do">
<h2>If you are selling</h2>
<ul>
<li><strong>If your home is ready, list early.</strong> You would face 19% fewer competing homes than a month ago. Some of the sellers who stepped away will probably be back after the holidays, and I would rather have you under contract before they are.</li>
<li><strong>Price it for the first 30 days.</strong> A 4% cut in week four costs less than an 11% cut in month seven, and it reaches buyers while they are still paying attention.</li>
<li><strong>If you already pulled your home, change something before it goes back.</strong> Buyers and their agents can see the history. The same price and the same photos usually get the same result.</li>
</ul>
<a class="mu-btn" href="/what-is-my-home-worth">See what your home is worth now</a>
<p class="mu-fine">If your home is currently listed with another broker, this is not meant to solicit that listing.</p>
</div>

<h2>What I am watching in January</h2>
<p>The first thing is how many of those sellers return, and at what price. Of the 1,287 homes that came off, 118 were already back under a new listing number when I counted. If the rest come back at their old prices, buyers will have more choice and more room to negotiate. If they stay away, well-priced homes could move faster than the averages suggest.</p>
<p>I publish the <a href="/austin-market-pulse">Austin Market Pulse</a> every Monday with the citywide price-cut share and figures by neighborhood, so you can follow it as it happens. If you would rather talk through your own street, <a href="#contact">send me a note</a> and I will pull the numbers for it.</p>

<h2>Common questions</h2>
${faq.map(([q, a]) => `<div class="mu-q"><h3>${q}</h3><p>${a}</p></div>`).join('\n')}

<p class="mu-fine"><strong>How I counted.</strong> All figures come from my ACTRIS MLS feed and are frozen as of December 16, 2026. They cover houses, condos, townhomes, duplexes and manufactured homes listed at $75,000 or more. "Came off without selling" means withdrawn, expired or placed on hold, including homes that were relisted later. The share of homes that went under contract in the past week leaves out duplexes. Prices are asking prices, because Texas does not make sale prices public. Seven-week periods run September 7 to October 25 and October 26 to December 13.</p>
`;

module.exports = {
  slug: 'austin-housing-market-update-december-2026',
  title: 'Austin Housing Market Update: December 2026',
  metaTitle: 'Austin Housing Market Update, December 2026 | Luke Allen',
  date: '2026-12-16',
  dateFormatted: 'December 16, 2026',
  category: 'Market Update',
  neighborhood: null,
  neighborhoodName: null,
  excerpt: 'More Austin homes are coming off the market unsold than are closing. What 14 weeks of MLS data says about buying or selling in Austin this winter.',
  content, css, faq, wide: true,
  author: 'Luke Allen',
  authorTitle: 'Austin TX Realtor | TREC #788149',
  tags: ['Austin Market Update', 'Buying', 'Selling', 'Inventory'],
  readTime: '6 min read',
  published: true,
  featured: true,
};
