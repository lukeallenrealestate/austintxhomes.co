'use strict';
// Dated post: listing figures are frozen as of 2026-12-28 (CLAUDE.md s13).
// Listing data: the live assumable list (lib/assumableHomes.js), 96 homes.
// The payment math is a worked example with stated inputs, not a market figure:
// $400,000 price, 10% cash, 25 years left on the old loan, a second loan at 9%
// for 20 years, a new 30-year loan at 7%. No outside statistics are quoted.

const BANDS = [['Under 3%', 30], ['3% to 3.99%', 17], ['4% to 4.99%', 17], ['5% to 5.99%', 13], ['6% and up', 4], ['Rate not stated', 15]];
const MATRIX = [ // old loan rate, then monthly result when it covers 30 / 50 / 70 / 90% of the price
  ['2.5%', -303, 58, 419, 780], ['3.5%', -365, -46, 274, 593], ['4.5%', -431, -156, 119, 394],
  ['5.5%', -501, -273, -44, 184], ['6.25%', -556, -364, -172, 20],
];
const cell = v => `<td class="${v > 0 ? 'al-yes' : 'al-no'}">${v > 0 ? 'saves $' + v : 'costs $' + (-v)}</td>`;

const faq = [
  ['Is an assumable mortgage worth it in Austin?', 'It is worth it when the loan you take over covers enough of the price. In my example, a loan at 3.5% or lower starts saving money once it covers about half the price, a 4.5% loan needs to cover about 60%, and a 5.5% loan about three quarters. Below those points, the second loan you need for the rest can cost more than the low rate saves. As of December 28, 2026, 96 Austin-area homes for sale advertise an assumable mortgage, and only 5 of the listings say how much is left on the loan.'],
  ['How much cash do I need to assume a mortgage?', 'You need the difference between the price and what is left on the loan, less whatever a second loan covers. On two Austin-area listings today that both carry a 2.75% loan, that difference is about $36,000 on one and about $237,900 on the other. Add closing costs, and on a VA loan a funding fee of 0.5% of the balance.'],
  ['Do assumable FHA loans have mortgage insurance?', 'Yes. The yearly FHA mortgage insurance premium stays with the loan when a buyer takes it over. FHA cut that premium from 0.85% to 0.55% of the balance for most loans insured on or after March 20, 2023, and older loans keep the higher one. On a $300,000 balance, 0.85% is about $213 a month on top of principal and interest.'],
];

const css = `
.post-layout.wide{max-width:1080px}.post-hero-inner{max-width:1016px}
.al-lead{font-family:'Cormorant Garamond',serif;font-size:27px!important;line-height:1.38!important;color:var(--ink)!important}
.al-rule{display:grid;grid-template-columns:repeat(4,1fr);gap:0;margin:30px 0 10px;background:var(--ink);border-radius:var(--r);overflow:hidden}
.al-rule div{padding:20px 18px 18px;border-left:1px solid rgba(255,255,255,.14)}.al-rule div:first-child{border-left:0}
.al-rule span{display:block;font-size:11px;letter-spacing:.14em;text-transform:uppercase;color:var(--gold-lt);font-weight:600}
.al-rule b{display:block;font-family:'Cormorant Garamond',serif;font-size:34px;font-weight:500;color:#fff;line-height:1.1;margin:8px 0 4px}
.al-rule small{display:block;font-size:12.5px;line-height:1.45;color:rgba(255,255,255,.72)}
.post-content .al-note{font-size:12.5px;line-height:1.6;color:var(--mid);margin-bottom:6px}
.al-bars{margin:22px 0 8px;border:1px solid var(--border);border-radius:var(--r);padding:20px 22px 14px}
.al-bars h3{font-family:'Inter',sans-serif!important;font-size:15px!important;font-weight:600!important;margin:0 0 2px!important}
.al-bars>p{font-size:13px!important;color:var(--mid)!important;margin:0 0 14px!important;line-height:1.5!important}
.al-bars div{display:grid;grid-template-columns:128px 1fr 30px;gap:12px;align-items:center;font-size:13.5px;padding:5px 0}
.al-bars em{display:block}.al-bars i{display:block;height:16px;background:#b07a2e;border-radius:0 4px 4px 0}.al-bars div.al-ns i{background:#999690}
.al-bars b{font-weight:600;color:var(--ink);text-align:right;font-variant-numeric:tabular-nums}
.al-pair{display:grid;grid-template-columns:1fr 1fr;gap:18px;margin:26px 0 12px}
.al-pair>div{border:1px solid var(--border);border-top:3px solid var(--gold);border-radius:var(--r);padding:22px 22px 16px;background:var(--warm)}
.al-pair h3{font-family:'Inter',sans-serif!important;font-size:12px!important;letter-spacing:.12em;text-transform:uppercase;font-weight:700!important;color:var(--mid)!important;margin:0 0 6px!important}
.al-pair strong.big{display:block;font-family:'Cormorant Garamond',serif;font-size:32px;font-weight:500;line-height:1.1;margin-bottom:12px}
.al-pair dl{margin:0;font-size:14px}.al-pair dl div{display:flex;justify-content:space-between;gap:12px;padding:7px 0;border-top:1px solid var(--border)}
.al-pair dt{color:var(--mid)}.al-pair dd{margin:0;font-weight:600;color:var(--ink);font-variant-numeric:tabular-nums;text-align:right}
.post-content .al-pair p{font-size:12.5px;line-height:1.55;color:var(--mid);margin:12px 0 0}
.post-content td:not(:first-child),.post-content th:not(:first-child){text-align:right;font-variant-numeric:tabular-nums}
.post-content table.al-matrix td{background:var(--bg)!important;font-weight:600}
.post-content table.al-matrix td.al-yes{background:var(--gold-pale)!important;color:var(--ink)}
.post-content table.al-matrix td.al-no{color:var(--mid);font-weight:400}
.post-content table.al-matrix td:first-child{font-weight:600}
.al-steps{counter-reset:s;list-style:none;margin:20px 0 26px!important;padding:0}
.al-steps li{counter-increment:s;position:relative;padding:0 0 16px 52px;font-size:16px;line-height:1.7;color:var(--text)}
.al-steps li::before{content:counter(s);position:absolute;left:0;top:-5px;font-family:'Cormorant Garamond',serif;font-size:40px;line-height:1;color:var(--gold);font-variant-numeric:lining-nums}
.al-btn{display:inline-block;background:var(--gold);color:#fff!important;border:0!important;border-radius:var(--r);padding:13px 22px;font-size:13px;font-weight:600;margin:2px 10px 14px 0}
.al-btn.line{background:transparent;color:var(--ink)!important;border:1px solid var(--ink)!important}
.post-content .al-fine{font-size:13px;line-height:1.7;color:var(--mid)}.al-q{border-top:1px solid var(--border);padding:18px 0 2px}.post-content .al-q h3{margin:0 0 8px;font-size:22px}
@media(max-width:820px){.al-rule{grid-template-columns:1fr 1fr}.al-rule div:nth-child(3){border-left:0}.al-rule div:nth-child(n+3){border-top:1px solid rgba(255,255,255,.14)}}
@media(max-width:600px){.al-lead{font-size:23px!important}.al-pair{grid-template-columns:1fr}.al-bars{padding:16px 14px 10px}.al-bars div{grid-template-columns:108px 1fr 26px;gap:8px}.al-rule b{font-size:28px}.post-content table{font-size:12.5px}.post-content th,.post-content td{padding:9px 6px}}
`;

const content = `
<p class="al-lead">Two homes for sale near Austin today each come with a 2.75% mortgage a buyer can take over. On one, by my math, that loan would save you about $265 a month. On the other it would cost you about $180 a month more than a brand-new loan.</p>
<p>The rate is the same. What differs is how much of the price the old loan covers. That one number decides whether an assumable mortgage is worth it, and most listings do not state it.</p>

<div class="al-rule">
 <div><span>Loan at 3.5% or less</span><b>Half</b><small>It starts to pay once it covers about half the price</small></div>
 <div><span>Loan at 4.5%</span><b>60%</b><small>It needs to cover about three fifths of the price</small></div>
 <div><span>Loan at 5.5%</span><b>75%</b><small>It needs to cover about three quarters</small></div>
 <div><span>Loan above 6%</span><b>Rarely</b><small>It only pays when it covers nearly the whole price</small></div>
</div>
<p class="al-note">Break-even points from the worked example below. Your own numbers will move them.</p>

<h2>What is for sale in Austin right now</h2>
<p>As of December 28, 2026, 96 homes for sale across the Austin metro advertise an assumable mortgage in their MLS listing. Thirty name a VA loan and 21 name an FHA loan. Sixty are priced under $400,000. I keep the full, current list here: <a href="/assumable-mortgage-homes-austin">Austin homes with an assumable FHA or VA loan</a>.</p>
<div class="al-bars">
 <h3>Assumable listings by the rate the listing states</h3>
 <p>Austin metro, 96 homes, December 28, 2026</p>
 ${BANDS.map(([n, v], i) => `<div${i === 5 ? ' class="al-ns"' : ''}><span>${n}</span><em><i style="width:${(100 * v / 30).toFixed(1)}%"></i></em><b>${v}</b></div>`).join('\n ')}
</div>
<p>Of the 81 that state a rate, the middle one is 3.5%, and 47 are under 4%. So low rates are easy to find. The number that is hard to find is the balance: <strong>only 5 of the 96 listings say how much is left on the loan.</strong></p>

<h2>Same rate, opposite answers</h2>
<p>Here are the two 2.75% homes. Both are real listings, and both state their balance.</p>
<div class="al-pair">
 <div>
  <h3>Kyle, FHA loan</h3>
  <strong class="big">Saves about $265 a month</strong>
  <dl>
   <div><dt>Asking price</dt><dd>$235,000</dd></div>
   <div><dt>Left on the loan</dt><dd>about $199,000</dd></div>
   <div><dt>Loan covers</dt><dd>85% of the price</dd></div>
   <div><dt>You bring</dt><dd>about $36,000</dd></div>
  </dl>
  <p>Your cash covers the whole difference, so there is no second loan. Principal and interest run about $918 a month, plus about $141 of FHA mortgage insurance. A new loan for the same $199,000 would run about $1,324.</p>
 </div>
 <div>
  <h3>Round Rock, VA loan</h3>
  <strong class="big">Costs about $180 more a month</strong>
  <dl>
   <div><dt>Asking price</dt><dd>$379,900</dd></div>
   <div><dt>Left on the loan</dt><dd>about $142,000</dd></div>
   <div><dt>Loan covers</dt><dd>37% of the price</dd></div>
   <div><dt>You bring or borrow</dt><dd>about $237,900</dd></div>
  </dl>
  <p>With 10% down you would need a second loan of about $199,900. The two payments together come to about $2,454 a month. One new loan with the same 10% down would run about $2,275.</p>
 </div>
</div>
<p>The Round Rock loan is a great loan. It is just small next to the price, so most of the purchase ends up on the expensive second loan. If you can pay that $237,900 difference in cash, the picture flips: the payment is about $655 a month.</p>
<p>Here are all five listings that state a balance. The other three are priced at or close to what is owed:</p>
<table>
<thead><tr><th>Home</th><th>Asking</th><th>Rate, loan</th><th>Left on loan</th><th>Loan covers</th></tr></thead>
<tbody>
<tr><td>Kyle<br><small>Listed by Keller Williams Realty</small></td><td>$235,000</td><td>2.75%, FHA</td><td>about $199,000</td><td>85%</td></tr>
<tr><td>Round Rock<br><small>Listed by Keller Williams Realty Lone St</small></td><td>$379,900</td><td>2.75%, VA</td><td>about $142,000</td><td>37%</td></tr>
<tr><td>Kyle<br><small>Listed by Austin Marketing + Development</small></td><td>$346,000</td><td>4.5%</td><td>the asking price</td><td>100%</td></tr>
<tr><td>Georgetown<br><small>Listed by Peak Real Estate Advisors LLC</small></td><td>$379,990</td><td>5.5%, FHA</td><td>about $353,195</td><td>93%</td></tr>
<tr><td>Kyle<br><small>Listed by All City Real Estate Ltd. Co</small></td><td>$300,000</td><td>6.25%</td><td>the asking price</td><td>100%</td></tr>
</tbody>
</table>
<p class="al-note">Rates and balances are what each listing states as of December 28, 2026. I have not verified them with the loan servicers.</p>

<h2>The break-even table</h2>
<p>This is the same math for any home. The example is a $400,000 purchase with $40,000 in cash. Each cell compares taking over the old loan, plus a second loan for the rest, against one new loan of $360,000.</p>
<table class="al-matrix">
<thead><tr><th>Rate on the old loan</th><th>Covers 30% of the price</th><th>Covers 50%</th><th>Covers 70%</th><th>Covers 90%</th></tr></thead>
<tbody>
${MATRIX.map(r => `<tr><td>${r[0]}</td>${r.slice(1).map(cell).join('')}</tr>`).join('\n')}
</tbody>
</table>
<p class="al-note">Monthly principal and interest, compared with a new 30-year loan at 7%. Example inputs: 25 years left on the old loan, and a second loan at 9% over 20 years. These are illustrations, not quotes. Change any of them in the <a href="/assumable-mortgage-homes-austin#calculator">payment calculator</a>.</p>
<p>Read across any row and the savings grow as the old loan covers more of the price. Read down any column and they shrink as the rate rises. Of the 81 Austin listings that state a rate, 17 are at 5% or higher. Those only help a buyer when the loan covers most of the price.</p>

<h2>Three costs the rate does not show</h2>
<p><strong>FHA mortgage insurance comes with the loan.</strong> FHA cut its yearly premium from 0.85% to 0.55% of the balance for most loans insured on or after March 20, 2023, and older loans keep the higher one. On a $300,000 balance, 0.85% is about $213 a month. I cover how FHA financing works in Austin <a href="/fha-loan-austin-realtor">in a separate guide</a>.</p>
<p><strong>A VA loan ties up the seller's benefit.</strong> A buyer who is not a veteran can take one over, and the VA charges a 0.5% funding fee on the balance. Unless a veteran buyer swaps in their own entitlement, the seller's stays locked to that loan until it is paid off, so some sellers will only accept a veteran.</p>
<p><strong>It takes longer, and the second loan is shorter.</strong> Plan on 45 to 90 days for the servicer to approve you. A second loan often runs 10 to 20 years, which raises the payment but also means you are done paying sooner. That is why I compare monthly payments here and not lifetime cost.</p>

<h2>How to check any listing in ten minutes</h2>
<ol class="al-steps">
 <li><strong>Get the balance.</strong> It is on the seller's latest mortgage statement. The listing agent can send it, along with the payment and the years left.</li>
 <li><strong>Divide the balance by the price.</strong> That is the share of the purchase that gets the old rate.</li>
 <li><strong>Compare it with the break-even points above.</strong> A 3% loan covering 70% of the price is a strong deal. A 3% loan covering 30% usually is not, unless you have the cash.</li>
 <li><strong>Run your real numbers.</strong> Put the price, balance, rate and your cash into the calculator, with an actual quote for the second loan.</li>
</ol>
<p>If you want help with step one, send me the address. I will request the statement from the agent who has the listing. With <a href="/blog/austin-housing-market-update-december-2026">more than half of Austin sellers already cutting prices</a>, a lower price helps twice here: it shrinks the second loan, which is the costly piece. Not sure you need an agent for this? I explain <a href="/buyers-agent-austin-texas">what a buyers agent does and who pays</a> on its own page.</p>
<p><a class="al-btn" href="/assumable-mortgage-homes-austin">See the 96 homes</a><a class="al-btn line" href="/assumable-mortgage-homes-austin#balance">Get the balance on a home</a></p>

<h2>Common questions</h2>
${faq.map(([q, a]) => `<div class="al-q"><h3>${q}</h3><p>${a}</p></div>`).join('\n')}

<p class="al-fine"><strong>How I worked this out.</strong> Listing counts, rates, loan types and balances come from my ACTRIS MLS feed: active listings in the five-county Austin metro whose remarks advertise an assumable mortgage, frozen as of December 28, 2026. Payments are principal and interest only. For the two 2.75% homes I assumed 25 years left on the loan, FHA insurance at 0.85%, 10% down, a second loan at 9% over 20 years and a new 30-year loan at 7%. Those inputs are examples, so check them against real quotes. I am a licensed Texas real estate agent (TREC #788149), not a lender, and this is not a loan offer.</p>
`;

module.exports = {
  slug: 'assumable-mortgage-worth-it-austin',
  title: 'Is an Assumable Mortgage Worth It in Austin? The Math on Today\'s Listings',
  metaTitle: 'Is an Assumable Mortgage Worth It in Austin? | Luke Allen',
  date: '2026-12-28',
  dateFormatted: 'December 28, 2026',
  category: 'Buyer Tips',
  neighborhood: null,
  neighborhoodName: null,
  excerpt: 'An assumable mortgage saves money only when the old loan covers enough of the price. Here is the break-even point, worked out on real Austin listings.',
  content, css, faq, wide: true,
  author: 'Luke Allen',
  authorTitle: 'Austin TX Realtor | TREC #788149',
  tags: ['Assumable Mortgage', 'FHA', 'VA', 'Buying'],
  readTime: '6 min read',
  published: true,
  featured: true,
};
