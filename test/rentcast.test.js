import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rentCastCoverage, rentCastSnapshot } from '../src/rentcast.js';

const now = () => new Date('2026-11-29T16:00:00.000Z');
const record = {
  id: 'rental-1', city: 'Montclair', state: 'NJ', zipCode: '07042',
  status: 'Active', lastSeenDate: '2026-11-28T12:00:00.000Z',
  listingAgent: { website: 'https://agent.example.com' }
};

test('checks only two ZIPs, filters to active Montclair rentals and excludes agent sites', async () => {
  const requests = [];
  const report = await rentCastCoverage({ apiKey: 'test-key', now, request: async (url, options) => {
    requests.push(url.searchParams.get('zipCode'));
    assert.equal(url.origin, 'https://api.rentcast.io');
    assert.equal(url.pathname, '/v1/listings/rental/long-term');
    assert.equal(url.searchParams.get('status'), 'Active');
    assert.equal(url.searchParams.get('limit'), '500');
    assert.equal(options.headers['X-Api-Key'], 'test-key');
    assert.equal(options.redirect, 'error');
    return Response.json(requests.length === 1
      ? [record, record, { ...record, id: 'nearby', city: 'Clifton' },
        { ...record, id: 'old', status: 'Inactive' }, { ...record, id: 'other', zipCode: '07043' }]
      : [{ ...record, id: 'rental-2', city: 'Upper Montclair', zipCode: '07043',
        lastSeenDate: '2026-11-18T12:00:00Z', originalListingUrl: 'https://leasing.example.com/unit-2' }]);
  } });
  assert.deepEqual(requests, ['07042', '07043']);
  assert.deepEqual(report.zipCodes.map(row => [row.rentals, row.listingLinkCandidates]), [[1, 0], [1, 1]]);
  assert.equal(report.rentals, 2);
  assert.equal(report.seenInLastWeek, 1);
  assert.equal(report.listingLinkCandidates, 1);
});

test('marks a full page as incomplete without spending requests on pagination', async () => {
  let requests = 0;
  const report = await rentCastCoverage({ apiKey: 'test-key', now, request: async () => Response.json(
    ++requests === 1 ? Array.from({ length: 500 }, (_, id) => ({ ...record, id: String(id) })) : []
  ) });
  assert.equal(requests, 2);
  assert.equal(report.rentals, 500);
  assert.equal(report.zipCodes[0].atPageLimit, true);
  assert.equal(report.zipCodes[1].atPageLimit, false);
});

test('stops without a key or on an upstream quota failure', async () => {
  let requests = 0;
  const request = async () => {
    requests++;
    return new Response('', { status: 429 });
  };
  await assert.rejects(rentCastCoverage({ request, now }), /RENTCAST_API_KEY/);
  assert.equal(requests, 0);
  await assert.rejects(rentCastCoverage({ apiKey: 'test-key', request, now }), /HTTP 429 for ZIP 07042/);
  assert.equal(requests, 1);
});

test('captures sale and rental records for both ZIP codes with attributed, dated listing data', async () => {
  const queries = [];
  const source = { ...record, addressLine1: '123 North Fullerton Avenue, Apt 1', price: 2500, bedrooms: 0 };
  const snapshot = await rentCastSnapshot({ apiKey: 'test-key', now, request: async url => {
    const zipCode = url.searchParams.get('zipCode');
    queries.push([url.pathname, zipCode]);
    if (zipCode === '07043') return Response.json([]);
    if (url.pathname.endsWith('/sale')) {
      return Response.json([{ ...source, price: 420000, mlsName: 'GardenState', originalListingUrl: 'https://broker.example/listing' }]);
    }
    return Response.json([source, { ...source, id: 'older-duplicate', price: 2900, lastSeenDate: '2026-11-25' },
      { ...source, id: 'stale', addressLine1: '456 Main Street', lastSeenDate: '2026-11-20' }]);
  } });
  assert.deepEqual(queries, [['/v1/listings/sale', '07042'], ['/v1/listings/sale', '07043'],
    ['/v1/listings/rental/long-term', '07042'], ['/v1/listings/rental/long-term', '07043']]);
  assert.equal(snapshot.health, 'Imported snapshot');
  assert.equal(snapshot.checkedAt, now().toISOString());
  assert.deepEqual(snapshot.rows.map(row => [row.intent, row.origin, row.status, row.price, row.unit, row.beds]), [
    ['buy', 'GSMLS', 'Active', 420000, '1', 0],
    ['rent', 'RentCast · original source unverified', null, 2500, '1', 0]
  ]);
  assert.equal(snapshot.rows[0].url, 'https://broker.example/listing');
  assert.equal(snapshot.rows[1].url, undefined);
  assert.equal(snapshot.rows[1].listingAgent, undefined);
});
