import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergePortalObservations, portalBatches } from '../public/portal-import.js';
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

test('scheduled refresh needs dated portal evidence and preserves the observed timestamp', () => {
  const base = { address: '123 Sample St, Montclair, NJ 07042', intent: 'buy',
    url: redfin, price: 450000, status: 'Active',
    evidenceUrl: 'https://www.redfin.com/city/35939/NJ/Montclair' };
  for (const observedAt of [undefined, '2026-11-26T20:00:00Z', '2026-11-30T20:00:00Z']) {
    assert.throws(() => portalBatches(JSON.stringify([{ ...base, observedAt }]), checkedAt, propertyKey,
      { scheduled: true }), /past 48 hours/);
  }
  assert.throws(() => portalBatches(JSON.stringify([{ ...base, observedAt: checkedAt, evidenceUrl: zillow }]),
    checkedAt, propertyKey, { scheduled: true }), /past 48 hours/);
  const [batch] = portalBatches(JSON.stringify([{ ...base, observedAt: '2026-11-28T20:00:00Z' }]),
    checkedAt, propertyKey, { scheduled: true });
  const [row] = assemble([], [batch], checkedAt);
  assert.equal(row.sources[0].checkedAt, '2026-11-28T20:00:00.000Z');
  assert.equal(matches(row, {}, Date.parse(checkedAt)), true);
  assert.equal(matches(row, {}, Date.parse('2026-11-30T20:00:00Z')), false);
});

test('partial portal refresh retires explicit removals and preserves unchecked records and newer captures', () => {
  const base = { address: '123 Sample St, Montclair, NJ 07042', intent: 'buy',
    url: redfin, price: 450000, status: 'Active' };
  const different = { ...base, address: '124 Sample St, Montclair, NJ 07042' };
  const additional = { ...base, address: '125 Sample St, Montclair, NJ 07042' };
  const evidence = { evidenceUrl: redfin, observedAt: '2026-11-29T19:00:00Z' };
  const earlier = '2026-11-29T18:00:00.000Z';
  const manual = portalBatches(JSON.stringify([base, different]), earlier, propertyKey);
  const [{ rows, ...source }] = portalBatches(JSON.stringify([
    { ...base, price: null, status: 'Off market', ...evidence }, { ...additional, ...evidence }
  ]), checkedAt, propertyKey, { scheduled: true });
  const observations = rows.map(row => ({ source, key: propertyKey(row), row }));
  const current = mergePortalObservations(manual, observations, checkedAt, propertyKey);
  assert.deepEqual(current[0].rows.map(row => row.address), ['124 Sample St', '125 Sample St']);
  assert.equal(current[0].rows[0].checkedAt, earlier);
  assert.deepEqual(mergePortalObservations(manual, observations, '2026-12-02T00:00:00.000Z', propertyKey)[0]
    .rows.map(row => row.address), ['124 Sample St']);
  const newer = portalBatches(JSON.stringify([base]), checkedAt, propertyKey);
  assert.deepEqual(mergePortalObservations(newer, observations, checkedAt, propertyKey)[0]
    .rows.map(row => row.address), ['123 Sample St', '125 Sample St']);
});
