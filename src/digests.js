import { randomUUID } from 'node:crypto';
import { listingAddress, listingFacts, listingPrice, listingReference } from '../public/listing-format.js';
import { matches } from '../public/matching.js';

const day = 86400000;

export function nextDigest(profile, listings, now) {
  if (!profile.frequency) return null;
  if (profile.pendingDigest) return profile.pendingDigest;
  const last = profile.lastDigest;
  const cadence = profile.frequency === 'daily' ? day : 3.5 * day;
  if (last && Date.parse(now) - Date.parse(last) < cadence) return null;
  const rows = listings.filter(row => matches(row, profile.query) && (!last || row.firstSeen > last));
  if (!rows.length) return null;
  const text = rows.toSorted((a, b) => b.firstSeen.localeCompare(a.firstSeen)).map(row => {
    const address = listingAddress(row);
    return [[address, listingPrice(row.price, row.intent), listingFacts(row), listingReference(row), row.status]
      .filter(Boolean).join(' · '), ...row.sources.map(source => source.name + ' — ' + source.url)].join('\n');
  }).join('\n\n');
  return {
    id: randomUUID(), through: now, subject: 'New Montclair matches for ' + profile.name,
    text: text + '\n\nManage this digest in your Montclair Property Finder search settings.'
  };
}

export async function sendDigest(digest, config, request = fetch) {
  const res = await request('https://api.resend.com/emails', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
    headers: {
      Authorization: 'Bearer ' + config.key, 'Content-Type': 'application/json',
      'Idempotency-Key': 'montclair-digest/' + digest.id
    },
    body: JSON.stringify({
      from: config.from, to: [config.to], subject: digest.subject, text: digest.text
    })
  });
  if (!res.ok) throw new Error('Email provider returned HTTP ' + res.status);
}
