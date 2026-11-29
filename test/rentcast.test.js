import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rentCastCoverage } from '../src/rentcast.js';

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
