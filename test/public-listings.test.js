import { listingAddress, listingFacts, listingPrice, listingReference, listingType } from '../public/listing-format.js';
import { propertyKey } from '../src/model.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseBrokerage, parseLordEssex, publicSources, readPublicListings } from '../src/public-listings.js';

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
