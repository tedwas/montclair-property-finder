import { listingAddress } from '../public/listing-address.js';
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
  assert.equal(listingAddress({ ...row, unit: 'MLS 123' }), '345 Claremont Ave · MLS 123');
});
