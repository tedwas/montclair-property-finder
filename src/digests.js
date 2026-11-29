import { randomUUID } from 'node:crypto';
import { digestTemplate } from '../public/digest-template.js';
import { matches } from '../public/matching.js';

const day = 86400000;

export function nextDigest(profile, listings, now) {
  if (!profile.frequency) return null;
  if (profile.pendingDigest) return profile.pendingDigest;
  const last = profile.lastDigest;
  const cadence = profile.frequency === 'daily' ? day : 3.5 * day;
  if (last && Date.parse(now) - Date.parse(last) < cadence) return null;
  const rows = listings.filter(row => matches(row, profile.query, Date.parse(now)) && (!last || row.firstSeen > last));
  if (!rows.length) return null;
  const newest = rows.toSorted((a, b) => b.firstSeen.localeCompare(a.firstSeen));
  return { id: randomUUID(), through: now, ...digestTemplate(profile.name, newest, profile.frequency, Date.parse(now)) };
}

export async function sendDigest(digest, config, request = fetch) {
  const res = await request('https://api.resend.com/emails', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
    headers: {
      Authorization: 'Bearer ' + config.key, 'Content-Type': 'application/json',
      'Idempotency-Key': 'montclair-digest/' + digest.id
    },
    body: JSON.stringify({
      from: config.from, to: [config.to], subject: digest.subject, text: digest.text, html: digest.html
    })
  });
  if (!res.ok) throw new Error('Email provider returned HTTP ' + res.status);
}
