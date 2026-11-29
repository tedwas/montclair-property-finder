import { listingAddress, listingFacts, listingPrice, listingReference, listingType } from '../public/listing-format.js';
import { propertyKey } from '../src/model.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseBrokerage, parseJcmRentals, parseLordEssex, parseSheriffSales, publicSources, readPublicListings, refreshJcmSources, refreshPublicListings } from '../src/public-listings.js';

const card = (id, town = 'Montclair Twp., NJ 07042') => `
  <div id="lw${id}" class="si-listing" data-url="/property-search/detail/32/${id}/montclair/">
    <button data-price="450000"></button>
    <div class="si-listing__title-main">555 Sample Ave</div>
    <div class="si-listing__title-description">${town}</div>
    <div class="si-listing__info-value"><span>2</span></div><div class="si-listing__info-label">Beds</div>
    <div class="si-listing__info-value"><span>1<small>F</small>1<small>1/2</small></span></div>
    <div class="si-listing__info-label">Baths</div>
  </div>`;

test('brokerage parser filters nearby towns, follows pagination and keeps separate MLS records', async () => {
  const source = publicSources[0];
  const pageOne = card('123') + card('321', 'Verona, NJ 07044')
    + '<a href="/montclair/?pg=2" class="js-next" rel="next"></a>';
  const request = async url => new Response(url === source.url ? pageOne : card('234'));
  const rows = await readPublicListings(source, request, '2026-11-29T16:00:00Z');
  assert.deepEqual(rows.map(row => [row.unit, row.price, row.beds, row.baths]),
    [['MLS 123', 450000, 2, 1.5], ['MLS 234', 450000, 2, 1.5]]);
  assert.throws(() => parseBrokerage('<h1>Sign in</h1>', source.url), /could not be read/);
});

const cloudflareAccount = '0123456789abcdef0123456789abcdef';
const cloudflareEnv = { CLOUDFLARE_ACCOUNT_ID: cloudflareAccount, CLOUDFLARE_BROWSER_RUN_TOKEN: 'test-token' };
const checkTime = '2026-11-29T16:00:00Z';

test('Cloudflare renders just the unreadable page and the same parser reads its listings', async () => {
  const source = publicSources[0];
  const nextPage = source.url + '?pg=2';
  const endpoint = `https://api.cloudflare.com/client/v4/accounts/${cloudflareAccount}/browser-run/content`;
  const calls = [];
  const result = await refreshPublicListings(source, async (url, options) => {
    calls.push(url);
    if (url === source.url) {
      assert.equal(options.headers, undefined);
      return new Response(card('123') + '<a href="/montclair/?pg=2" rel="next"></a>');
    }
    if (url === nextPage) return new Response('<main id="listings"></main>');
    assert.equal(url, endpoint);
    assert.equal(options.method, 'POST');
    assert.equal(options.headers.Authorization, 'Bearer test-token');
    assert.equal(JSON.parse(options.body).url, nextPage);
    return Response.json({ success: true, result: card('234'), meta: { status: 200, finalUrl: nextPage } });
  }, checkTime, cloudflareEnv);
  assert.deepEqual(calls, [source.url, nextPage, endpoint]);
  assert.deepEqual(result.rows.map(row => row.unit), ['MLS 123', 'MLS 234']);
  assert.equal(result.browserRendered, true);
});

test('direct results, access restrictions and missing credentials do not call Cloudflare', async () => {
  const source = publicSources[0];
  const direct = response => async url => {
    assert.equal(url, source.url);
    return response;
  };
  const empty = await refreshPublicListings(source, direct(new Response('<span>0 Properties</span>')),
    checkTime, cloudflareEnv);
  assert.deepEqual(empty, { rows: [], browserRendered: false });
  for (const status of [302, 401, 403, 429]) {
    await assert.rejects(refreshPublicListings(source, direct(new Response(null, { status })),
      checkTime, cloudflareEnv), new RegExp('HTTP ' + status));
  }
  await assert.rejects(refreshPublicListings(source, direct(new Response('<title>Just a moment...</title>')),
    checkTime, cloudflareEnv), /browser verification/);
  await assert.rejects(refreshPublicListings(source, direct(new Response('<main></main>')), checkTime, {}),
    /could not be read/);
});

test('Cloudflare results from a different destination or failed target do not become live listings', async () => {
  const source = publicSources[0];
  for (const meta of [{ status: 403 }, { finalUrl: 'https://other.example/' }]) {
    await assert.rejects(refreshPublicListings(source, async url => url === source.url
      ? new Response('<main></main>')
      : Response.json({ success: true, result: card('123'), meta }), checkTime, cloudflareEnv),
    /did not return the requested listing page/);
  }
});

test('JCMLiving uses a browser first and imports specific units when the tables load', async () => {
  const source = publicSources.find(feed => feed.id === 'montclair-arms');
  const metadata = '<script type="application/ld+json">' + JSON.stringify({ '@graph': [{
    '@type': ['ApartmentComplex', 'LocalBusiness'], address: {
      streetAddress: '65 N Fullerton Ave', addressLocality: 'Montclair', addressRegion: 'NJ', postalCode: '07042'
    }
  }] }) + '</script>';
  const noUnits = '<div class="floor-plan-item no-avail-true"><p>Contact leasing</p></div>';
  const available = '<div class="floor-plan-item no-avail-false"><div class="features zeta">3 Beds, 2 Baths</div>'
    + '<div class="sqft eta pth">1600 sq ft</div><table class="units-table"><tbody>'
    + '<tr><th>Unit ID</th><th>Price</th><th>Availability</th></tr>'
    + '<tr><td>09</td><td>$3,995</td><td><span class="dt-date">Available</span></td></tr>'
    + '<tr><td>08</td><td>$4,095</td><td><span class="dt-date">12/4/2026</span></td></tr>'
    + '</tbody></table></div>';
  const shell = metadata + '<div id="the-floorplans" class="pr fp-isotope gal-loaded">';
  const html = shell + noUnits + available + '</div>';
  const calls = [];
  const result = await refreshPublicListings(source, async (url, options) => {
    calls.push(new URL(url).hostname);
    const input = JSON.parse(options.body);
    assert.equal(input.url, source.url);
    assert.equal(input.gotoOptions.waitUntil, 'domcontentloaded');
    assert.equal(input.waitForSelector.selector, '#the-floorplans.gal-loaded .floor-plan-item');
    return Response.json({ success: true, result: html, meta: { status: 200, finalUrl: source.url } });
  }, checkTime, cloudflareEnv);
  assert.deepEqual(calls, ['api.cloudflare.com']);
  assert.equal(result.browserRendered, true);
  assert.deepEqual(result.rows.map(row => [row.unit, row.price, row.beds, row.baths, row.sqft, row.status]),
    [['09', 3995, 3, 2, 1600, 'Active'], ['08', 4095, 3, 2, 1600, 'Coming soon']]);
  assert.deepEqual(parseJcmRentals(shell + noUnits + '</div>', source.url, checkTime), []);
  const feeds = publicSources.filter(item => item.format === 'jcmliving');
  let sessionCount = 0;
  const grouped = await refreshJcmSources(feeds, async (url, options) => {
    sessionCount++;
    assert.equal(new URL(url).pathname.split('/').at(-1), 'script');
    const input = JSON.parse(options.body);
    assert.ok(feeds.every(feed => input.code.includes(feed.url)));
    return Response.json({ success: true, result: [[feeds[0].url, html], [feeds[1].url, 'unavailable']] });
  }, checkTime, cloudflareEnv);
  assert.equal(sessionCount, 1);
  assert.deepEqual(grouped.get(feeds[0].url).map(unit => unit.unit), ['09', '08']);
  assert.equal(grouped.has(feeds[1].url), false);
  assert.throws(() => parseJcmRentals(html.replace('gal-loaded', ''), source.url, checkTime), /did not finish/);
  assert.throws(() => parseJcmRentals(html.replace('$3,995', 'Call for pricing'), source.url, checkTime), /incomplete/);
});

test('property manager availability keeps opening ID and infers the year across December', () => {
  const html = `<h1>Apartment Openings</h1><p>345 Claremont Ave</p>
  <div class="card-header bg-dark text-light"><h2>1 bedroom, 1 bath</h2></div>
  <p>Direct short URL: <a href="https://lordessex.com/35">opening</a></p>
  <p>Available January 1st</p><h4>Apartment details</h4>
  <tr><td>Rent amount:</td><td><em>$2,105/month</em></td></tr>`;
  const [row] = parseLordEssex(html, '2026-11-29T16:00:00Z');
  assert.deepEqual([row.unit, row.price, row.availableBy, row.status],
    ['Opening 35', 2105, '2027-01-01', 'Coming soon']);
});

test('rental opening IDs distinguish records without appearing as apartment numbers', () => {
  const row = { address: '345 Claremont Ave', unit: 'Opening 35', intent: 'rent' };
  assert.equal(listingAddress(row), '345 Claremont Ave');
  assert.notEqual(propertyKey(row), propertyKey({ ...row, unit: 'Opening 36' }));
  assert.equal(listingAddress({ ...row, unit: '35' }), '345 Claremont Ave, Unit 35');
  assert.equal(listingAddress({ ...row, unit: 'MLS 123' }), '345 Claremont Ave');
  assert.equal(listingReference({ unit: 'MLS 123' }), 'MLS #123');
});

test('listing presentation standardizes street names, explicit units, amounts and facts', () => {
  assert.equal(listingAddress({ address: '361 CLAREMONT AVENUE Unit 3' }), '361 Claremont Ave, Unit 3');
  assert.equal(listingAddress({ address: '69 Mission St, Apt. #2B, Montclair, NJ 07042' }), '69 Mission St, Unit 2B');
  assert.equal(listingAddress({ address: '5  North Mountain Rd.', unit: '#02' }), '5 N Mountain Rd, Unit 02');
  assert.equal(listingAddress({ address: '10 Kips Ridge C0010' }), '10 Kips Ridge C0010');
  assert.equal(listingPrice(2105, 'rent'), '$2,105 / month');
  assert.equal(listingFacts({ beds: 0, baths: 1.5, sqft: 1250 }), 'Studio · 1.5 baths · 1,250 sq ft');
  assert.equal(listingFacts({ beds: 1, baths: 1 }), '1 bed · 1 bath');
  assert.equal(listingType('SINGLE FAMILY'), 'Single-family');
});

test('Two South Willow follows only in-stock floor plans and reads unit-level total prices and dates', async () => {
  const feed = publicSources.find(source => source.format === 'bozzuto');
  const plan = feed.url + '/123';
  const root = `<script type="application/ld+json">${JSON.stringify({ '@graph': [
    { '@type': 'ApartmentComplex', name: 'Two South Willow', accommodationFloorPlan: [{}, {}] },
    { '@type': 'FloorPlan', url: plan, offers: { availability: 'https://schema.org/InStock' } },
    { '@type': 'FloorPlan', url: feed.url + '/456', offers: { availability: 'https://schema.org/OutOfStock' } }
  ] })}</script>`;
  const card = `<div class="UnitCard_unitCard__sample"><h3 class="UnitCard_unitId__sample">250</h3>
    <span class="UnitCard_infoLabel__sample">Bedrooms</span><span class="UnitCard_infoValue__sample">Studio / 1 Bath</span>
    <span class="UnitCard_infoLabel__sample">Total Price</span><span class="UnitCard_infoValue__sample">From $2,710</span>
    <span class="UnitCard_infoLabel__sample">Availability</span><span class="UnitCard_infoValue__sample">02/15/27</span></div>`;
  const requests = [];
  const [unit] = await readPublicListings(feed, async url => {
    requests.push(url);
    return new Response(url === feed.url ? root : card);
  }, '2026-11-29T15:00:00Z');
  assert.deepEqual(requests, [feed.url, plan]);
  assert.deepEqual([unit.unit, unit.price, unit.priceKind, unit.beds, unit.availableBy, unit.status],
    ['250', 2710, 'starting-total', 0, '2027-02-15', 'Coming soon']);
  assert.equal(listingPrice(unit.price, unit.intent, unit.priceKind), 'From $2,710 / month');
});

test('Rock Properties filters to Montclair and preserves direct links and advertised pet policy', async () => {
  const feed = publicSources.find(source => source.format === 'appfolio');
  const listing = city => `<div class="listing-item result js-listing-item">
    <a href="/listings/detail/9877414d-fb16-455a-8a9f-45031780ace0">Details</a>
    <span class="js-listing-address">74 Montague Place, # 07, ${city}, NJ 07042</span>
    <dt class="detail-box__label">RENT</dt><dd class="detail-box__value">$2,295</dd>
    <dt class="detail-box__label">Bed / Bath</dt><dd class="detail-box__value">1 bd / 1 ba</dd>
    <dt class="detail-box__label">Available</dt><dd class="detail-box__value">NOW</dd>
    <span class="js-listing-pet-policy"><span>Pet Policy:</span> Cats allowed, Dogs allowed</span></div>`;
  const time = '2026-11-29T15:00:00Z';
  const rows = await readPublicListings(feed, async () => new Response(listing('Clifton') + listing('Montclair')), time);
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0].unit, rows[0].price, rows[0].petsAllowed, rows[0].availabilityLabel],
    ['07', 2295, true, 'Available now']);
  assert.equal(new URL(rows[0].url).hostname, 'rockproperties.appfolio.com');
  const sterling = publicSources.find(source => source.id === 'sterling-properties');
  const unitFormats = [', 208,', ', Unit 208,', ', # 208,', ', # A,'];
  for (const spelling of unitFormats) {
    const html = listing('Montclair').replace(', # 07,', spelling);
    const [row] = await readPublicListings(sterling, async () => new Response(html), time);
    assert.equal(row.address, '74 Montague Place');
    assert.equal(row.unit, spelling.includes(' A') ? 'A' : '208');
    assert.equal(new URL(row.url).hostname, 'sterlingproperties.appfolio.com');
  }
  assert.deepEqual(await readPublicListings(feed, async () => new Response(listing('Clifton')), time), []);
  await assert.rejects(readPublicListings(feed, async () => new Response('<title>Sign in</title>'), time), /could not be read/);
});

test('county sale calendar returns upcoming local notices with direct links and no parties', () => {
  const source = publicSources.find(item => item.format === 'sheriff-sales');
  const row = (id, date, address) => `<tr><td><a href="/Sales/SaleDetails?PropertyId=${id}">View Details</a></td>
    <td>F-${id}</td><td>${date}</td><td>Lender</td><td>Borrower</td><td>${address}</td></tr>`;
  const page = '<h1>Essex County, NJ - Foreclosure Sales Listing</h1><table><tr><th>Sheriff #</th><th>Sales Date</th></tr>'
    + row(14, '12/15/2026', '48 BELLEVUE AVE MONTCLAIR NJ 07043')
    + row(15, '12/2/2026', '2 PINE STREET UPPER MONTCLAIR, NJ')
    + row(16, '11/20/2026', '2 HILLCREST TER MONTCLAIR NJ')
    + row(17, '12/8/2026', '26 MONTCLAIR AVE BLOOMFIELD NJ') + '</table>';
  assert.deepEqual(parseSheriffSales(page, source.url, '2026-11-29T16:00:00Z'), [
    { id: 'F-15', address: '2 PINE STREET', saleDate: '2026-12-02',
      url: 'https://salesweb.civilview.com/Sales/SaleDetails?PropertyId=15' },
    { id: 'F-14', address: '48 BELLEVUE AVE', saleDate: '2026-12-15',
      url: 'https://salesweb.civilview.com/Sales/SaleDetails?PropertyId=14' }
  ]);
  assert.deepEqual(parseSheriffSales(page, source.url, '2026-12-16T16:00:00Z'), []);
  assert.throws(() => parseSheriffSales('<h1>Access denied</h1>', source.url, '2026-11-29T16:00:00Z'), /could not be read/);
});
