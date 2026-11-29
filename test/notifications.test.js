import { test } from 'node:test';
import assert from 'node:assert/strict';
import { notificationSettings, searchNotifications } from '../public/notifications.js';

const since = '2026-11-28T15:00:00.000Z';
const afterMidnightInNewYork = '2026-11-29T05:01:00.000Z';
const profile = { id: 'rent', name: 'Rentals', query: { intent: 'rent', maxPrice: 3000 },
  notifications: { daily: since, newMatch: since } };
const rental = (id, firstSeen, price = 2000) => ({ id, firstSeen, price, intent: 'rent', available: true });

test('saved searches can turn on either or both channels and retain their start when only renamed', () => {
  const now = afterMidnightInNewYork;
  assert.deepEqual(notificationSettings(profile, { maxPrice: 3000, intent: 'rent', pets: false },
    { daily: true, newMatch: false }, now), { daily: since, newMatch: null });
  assert.deepEqual(notificationSettings(profile, { intent: 'rent', maxPrice: 2500 },
    { daily: true, newMatch: true }, now), { daily: now, newMatch: now });
});

test('notifications only show new matching listings, with daily digests grouped after New York midnight', () => {
  const rows = [
    rental('existing', since),
    rental('high-price', '2026-11-28T16:00:00.000Z', 3100),
    rental('new-1', '2026-11-28T23:00:00.000Z'),
    rental('new-2', '2026-11-29T04:30:00.000Z'),
    rental('future', '2026-11-29T05:30:00.000Z')
  ];
  const before = searchNotifications([profile], rows, '2026-11-29T04:59:00.000Z');
  assert.deepEqual(before.map(entry => entry.rows[0].id), ['new-2', 'new-1']);
  const after = searchNotifications([profile], rows, afterMidnightInNewYork);
  const digests = after.filter(entry => entry.type === 'daily');
  assert.equal(digests.length, 1);
  assert.deepEqual(digests[0].rows.map(row => row.id), ['new-1', 'new-2']);
  assert.deepEqual(after.filter(entry => entry.type === 'match').map(entry => entry.id),
    before.map(entry => entry.id));
});
