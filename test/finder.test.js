import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { assemble, propertyKey, statusOf } from '../src/model.js';
import { demoListings } from '../src/demo.js';
import { normalizeRows, refreshFeeds } from '../src/sources.js';
import { createApp } from '../src/server.js';
import { listingFromLiveSources, matches } from '../public/matching.js';
import { digestTemplate } from '../public/digest-template.js';
import { hasPriceDisagreement, statusPresentation } from '../public/source-status.js';

const date = day => `2026-11-${day}T15:00:00.000Z`;
const base = { city: 'Montclair', state: 'NJ', address: '28 Marion Rd', intent: 'buy',
  url: 'https://feed.example.com/28', status: 'Active', price: 825000, beds: 3, baths: 2 };
const batch = (id, rows, origin = id) => ({ id, name: id, origin, rows });

test('live search filters and displays prices from the responding sources', () => {
  const firstCheck = date(27);
  const liveCheck = date(28);
  const portalCheck = date(29);
  const listing = assemble([], [
    { ...batch('offline', [{ ...base, price: 700000 }]), checkedAt: firstCheck },
    { ...batch('live', [{ ...base, price: 850000 }]), checkedAt: liveCheck },
    { ...batch('portal', [{ ...base, price: 725000 }]), format: 'portal-capture' }
  ], portalCheck)[0];
  const live = listingFromLiveSources(listing, new Map([['live', liveCheck], ['portal', portalCheck]]));
  assert.equal(live.id, listing.id);
  assert.equal(live.price, 850000);
  assert.deepEqual(live.sources.map(report => report.id), ['live']);
  assert.equal(matches(live, { maxPrice: 800000 }), false);
  assert.equal(listingFromLiveSources(listing, new Map([['live', portalCheck]])), null);
});

test('groups address abbreviations but preserves units and buy/rent intent', () => {
  const key = (address, unit, intent = 'buy') => propertyKey({ address, unit, intent });
  assert.equal(key('28 Marion Road #2'), key('28 Marion Rd.', '2'));
  assert.notEqual(key('28 Marion Rd.', '1'), key('28 Marion Rd.', '2'));
  assert.notEqual(key('28 Marion Rd.', '2', 'rent'), key('28 Marion Rd.', '2'));
  assert.equal(key('15 South Example Avenue'), key('15 S Example Ave'));
});

test('demo deduplicates Marion Road and exposes both dated, conflicting statuses', () => {
  const marion = demoListings(date(28)).filter(row => row.address.startsWith('28 Marion'));
  assert.equal(marion.length, 1);
  assert.equal(marion[0].status, 'Status conflict');
  assert.deepEqual(marion[0].sources.map(row => [row.status, row.reportedAt]),
    [['Active', date(24)], ['Pending', date(28)]]);
});

test('confirmation needs two independent checks from the last 48 hours', () => {
  const asOf = Date.parse(date(26));
  const report = (status, origin, checkedAt = date(25)) => ({ status, origin, checkedAt });
  const old = '2026-11-24T14:59:59.999Z';
  assert.equal(statusOf([report('Active', 'GSMLS'), report('Active', ' gsmls ')], asOf), 'Status unconfirmed');
  assert.equal(statusOf([report('Active', 'GSMLS'), report('Active', 'NJMLS', date(24))], asOf), 'Active');
  assert.equal(statusOf([report('Active', 'GSMLS'), report('Active', 'NJMLS', old)], asOf), 'Status unconfirmed');
  assert.equal(statusOf([report('Active', 'GSMLS', old)], asOf), 'Status outdated');
  assert.equal(statusOf([report('Active', 'GSMLS'), report('Pending', 'GSMLS', old)], asOf), 'Status conflict');
  assert.equal(statusOf([report(null, 'GSMLS')], asOf), 'Status unavailable');
});

test('listing and digest labels show a recent report without treating syndication as confirmation', () => {
  const asOf = Date.parse(date(28));
  const broker = { ...base, origin: 'GSMLS', name: 'Broker', checkedAt: date(27) };
  const recentMirror = { ...broker, name: 'Syndicated feed', checkedAt: date(28) };
  assert.deepEqual(statusPresentation([broker, recentMirror], asOf),
    { label: 'Reported active', report: recentMirror });
  const independent = { ...recentMirror, origin: 'NJMLS' };
  assert.equal(statusPresentation([broker, independent], asOf).confirmed, true);
  const stale = { ...broker, status: 'Pending', checkedAt: date(25) };
  assert.deepEqual(statusPresentation([stale], asOf),
    { label: 'Last reported pending', report: stale, stale: true });
  assert.deepEqual(statusPresentation([broker, stale], asOf), { label: 'Sources disagree', conflict: true });
  assert.deepEqual(statusPresentation([{ ...broker, status: null }], asOf), { label: 'Status unavailable' });

  const digest = digestTemplate('Montclair', [{ ...broker, sources: [broker] }], 'daily', asOf);
  assert.match(digest.text, /Reported active/);
  assert.match(digest.html, /Reported active/);
});

test('tracks price and market changes, preserving observations through source failures', () => {
  const initial = assemble([], [batch('A', [{ ...base, status: 'Pending' }]), batch('B', [base])], date(24));
  const changed = assemble(initial, [batch('A', [{ ...base, price: 790000 }])], date(25));
  assert.deepEqual(changed[0].changes.map(change => [change.type, change.date]),
    [['Price drop', date(25)], ['Back on market', date(25)]]);
  assert.equal(changed[0].sources.length, 2);
  const missing = assemble(changed, [batch('A', []), batch('B', [])], date(25));
  assert.equal(missing[0].available, false);
  assert.equal(matches(missing[0], {}), false);
  assert.equal(missing[0].firstSeen, date(24));
  assert.equal(missing[0].changes.length, 2);
});

test('filters on price, beds, availability, parking, and explicitly allowed pets', () => {
  const row = { available: true, price: 3000, beds: 2, parking: true, petsAllowed: true,
    neighborhood: 'Upper Montclair', availableBy: '2026-11-29' };
  assert.equal(matches(row, { minPrice: 2500, maxPrice: 3200, beds: 2, availableBy: '2026-12-02',
    pets: true, parking: true, neighborhood: 'upper montclair' }), true);
  assert.equal(matches(row, { availableBy: '2026-11-28' }), false);
  assert.equal(matches({ ...row, petsAllowed: null }, { pets: true }), false);
  assert.equal(matches({ ...row, price: null }, { maxPrice: 3200 }), false);
});

test('feed normalization rejects unsupported URLs, filters geography and isolates a failing provider', async () => {
  assert.throws(() => normalizeRows([{ ...base, url: 'javascript:void(0)' }]), /HTTPS/);
  const result = normalizeRows([{ ...base, city: 'Clifton' }, { ...base, city: 'Upper Montclair', address: '8 Sample St Apt 2' }]);
  assert.equal(result.length, 1);
  assert.equal(result[0].address, '8 Sample St');
  assert.equal(result[0].unit, '2');
  const feeds = ['up', 'down'].map(id => ({ id, name: id, origin: id, url: 'https://example.com/' + id }));
  const results = await refreshFeeds(feeds, date(25), async url => url.endsWith('/up')
    ? Response.json([base]) : new Response('', { status: 403 }));
  assert.equal(results[0].rows.length, 1);
  assert.equal(results[1].health, 'Unavailable');
});

test('API persists searches, saved listings and viewed state, and retries a digest with the same key', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'montclair-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  let clock = date(24);
  let rows = [base];
  const emails = [];
  const options = { mode: 'live', dataPath: join(dir, 'live.json'), now: () => clock,
    feeds: [{ id: 'test', name: 'Test feed', origin: 'Test MLS', url: 'https://feed.example.com' }],
    email: { key: 'test', from: 'sender@example.com', to: 'owner@example.com' },
    request: async (url, init) => {
      if (!url.includes('resend.com')) return Response.json(rows);
      emails.push({ key: init.headers['Idempotency-Key'], ...JSON.parse(init.body) });
      return new Response('', { status: emails.length === 1 ? 503 : 200 });
    } };
  const app = await createApp(options);
  await new Promise((resolve, reject) => app.server.once('error', reject).listen(0, '127.0.0.1', resolve));
  t.after(() => app.server.close());
  const api = async (path, data) => {
    const response = await fetch('http://127.0.0.1:' + app.server.address().port + '/api/' + path,
      data ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) } : {});
    assert.equal(response.status, 200);
    return response.json();
  };
  await api('preferences', { action: 'profile', profile: { name: 'Buy', query: { intent: 'buy' }, frequency: 'daily', notifications: { daily: true, newMatch: true } } });
  await api('preferences', { action: 'profile', profile: { name: 'Demo only', query: { intent: 'buy' }, previewFrequency: 'twice-weekly' } });
  await api('refresh', {});
  const id = propertyKey(base);
  await api('preferences', { action: 'seen', id });
  await api('preferences', { action: 'save', id });
  const restarted = await createApp(options);
  clock = '2026-11-24T18:00:00.000Z';
  let snapshot = await restarted.refresh();
  assert.equal(snapshot.seen[id], date(24));
  assert.deepEqual(snapshot.saved, [id]);
  assert.equal(snapshot.profiles[0].name, 'Buy');
  assert.equal(snapshot.profiles[1].previewFrequency, 'twice-weekly');
  assert.equal(snapshot.profiles[1].frequency, null);
  assert.deepEqual(snapshot.profiles[0].notifications, { daily: date(24), newMatch: date(24) });
  assert.equal(emails.length, 2);
  assert.deepEqual(emails[0], emails[1]);
  clock = date(26);
  snapshot = await restarted.refresh();
  assert.equal(snapshot.profiles[0].deliveryPending, false);
  assert.equal(emails.length, 2);
  rows = [...rows, { ...base, address: '110 Sample Avenue' }];
  await restarted.refresh();
  assert.equal(emails.length, 3);
  assert.match(emails[2].text, /110 Sample Ave · \$825,000 · 3 beds · 2 baths/);
  assert.doesNotMatch(emails[2].text, /28 Marion/);
  assert.match(emails[2].html, /Daily digest · 1 new match/);
  assert.match(emails[2].html, /110 Sample Ave/);
});

test('price disagreement compares fresh reports with the same price basis', () => {
  const asOf = Date.parse('2026-11-29T18:00:00Z');
  const report = { price: 2200, checkedAt: '2026-11-29T17:00:00Z' };
  const changed = { ...report, price: 2400 };
  assert.equal(hasPriceDisagreement([report, changed], asOf), true);
  assert.equal(hasPriceDisagreement([report, report], asOf), false);
  assert.equal(hasPriceDisagreement([report, { ...changed, priceKind: 'starting-total' }], asOf), false);
  assert.equal(hasPriceDisagreement([report, { ...changed, checkedAt: '2026-11-26T17:00:00Z' }], asOf), false);
});
