import { test } from 'node:test';
import assert from 'node:assert/strict';
import { portalBatches } from '../public/portal-import.js';
import { matches } from '../public/matching.js';
import { statusPresentation } from '../public/source-status.js';
import { assemble, propertyKey } from '../src/model.js';

const checkedAt = '2026-11-29T20:00:00.000Z';
const zillow = 'https://www.zillow.com/homedetails/sample/123_zpid/';
const redfin = 'https://www.redfin.com/NJ/Montclair/Sample-07042/home/123';

test('Redfin CSV keeps local listings, parses quoted numbers and skips past sales', () => {
  const headers = 'SALE TYPE,SOLD DATE,PROPERTY TYPE,ADDRESS,CITY,STATE OR PROVINCE,ZIP OR POSTAL CODE,PRICE,BEDS,BATHS,URL (SEE DETAILS)';
  const csv = [
    headers,
    `MLS Listing,,Condo,123 Sample Street Unit 5,Montclair,NJ,07042,"549,000",2,1.5,${redfin}?tracking=abc`,
    `Past Sale,11/1/2026,Condo,124 Sample Street,Montclair,NJ,07042,500000,2,1.5,${redfin}`,
    `MLS Listing,,House,125 Example Road,Verona,NJ,07044,700000,3,2,${redfin}`
  ].join('\r\n');
  const [batch] = portalBatches(csv, checkedAt, propertyKey);
  assert.equal(batch.id, 'redfin-portal-buy');
  assert.equal(batch.rows.length, 1);
  const [row] = batch.rows;
  assert.deepEqual([row.address, row.unit, row.price, row.baths, row.status, row.url],
    ['123 Sample Street', '5', 549000, 1.5, null, redfin]);
});

test('portal captures preserve exact units and dates and never count as independent confirmation', () => {
  const inputs = [
    { address: 'Sample Building, 123 Sample St Unit 2 #2, Montclair, NJ 07042-9999',
      url: zillow, intent: 'rent', price: 2000, beds: 0, status: 'Active' },
    { address: '123 Sample Street Apt #2, Montclair Twp., NJ 07042',
      url: redfin, intent: 'rent', price: 2000, status: 'Active' },
    { address: '123 Sample St Apt 3, Montclair, NJ 07042',
      url: zillow, intent: 'rent', price: 2300, status: 'Active' },
    { address: '1 Example St, Montclair, NJ 07042',
      url: 'https://www.zillow.com.unrelated.example/homedetails/sample/123_zpid/', intent: 'rent', price: 5000 }
  ];
  const batches = portalBatches(JSON.stringify(inputs), checkedAt, propertyKey);
  const listings = assemble([], batches, checkedAt);
  assert.equal(listings.length, 2);
  const two = listings.find(row => row.unit === '2');
  assert.equal(two.sources.length, 2);
  const original = { origin: 'GSMLS', status: 'Active', checkedAt };
  assert.equal(statusPresentation([...two.sources, original], Date.parse(checkedAt)).confirmed, undefined);
  assert.equal(matches(two, { intent: 'rent' }, Date.parse(checkedAt)), true);
  assert.equal(matches(two, { intent: 'rent' }, Date.parse('2026-12-07T20:00:00Z')), false);
});
