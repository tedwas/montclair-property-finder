import { readFile } from 'node:fs/promises';
import { readPublicListings, publicSources } from './public-listings.js';
import { propertyKey, statuses } from './model.js';

export const catalog = [
  ['Zillow', 'Authorized integration required'], ['Redfin', 'Authorized integration required'],
  ['Realtor.com', 'Authorized integration required'], ['Homes.com', 'Authorized integration required'],
  ['NJMLS', 'Licensed feed required'], ['GSMLS', 'Licensed feed required'],
  ['Apartments.com', 'Authorized integration required'], ['PadMapper', 'Authorized integration required'],
  ['Apartment List', 'Authorized integration required'], ['Facebook Marketplace', 'Sign-in required'],
  ['Nextdoor', 'Sign-in required'], ['Airbnb / Expedia', 'Unconfigured'],
  ['Vrbo', 'Automated access unavailable'], ['The Montclair Girl', 'Manual lead'],
  ['Montclair Local', 'Manual lead'], ['Estate-sale announcements', 'Manual lead'],
  ['Township property tax portal', 'Manual assessment lookup'], ['SDL permit portal', 'Account required'],
  ['Essex County probate, liens and foreclosure', 'Manual research'],
  ['Local agents on Instagram', 'Manual lead'],
  ['Sotheby’s, Compass, Coldwell Banker, Keller Williams and Serhant', 'Brokerage feed required']
];

const textFields = ['unit', 'neighborhood', 'propertyType', 'petPolicy', 'availableBy', 'station', 'schoolZone',
  'block', 'lot', 'origin'];
const numbers = ['price', 'beds', 'baths', 'sqft', 'commuteMinutes', 'assessment'];

function httpsUrl(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Expected HTTPS URL');
  return url.href;
}

export function normalizeRows(payload) {
  if (!Array.isArray(payload)) throw new Error('Expected an array of listings');
  const keys = new Set();
  return payload.filter(row => {
    if (!row || typeof row.city !== 'string' || typeof row.state !== 'string') {
      throw new Error('Each listing needs a city and state');
    }
    return ['montclair', 'upper montclair'].includes(row.city.trim().toLowerCase()) && row.state.trim().toUpperCase() === 'NJ';
  }).map(row => {
    if (typeof row.address !== 'string' || !row.address.trim() || !['buy', 'rent'].includes(row.intent)) {
      throw new Error('Expected an address and buy or rent intent');
    }
    const result = {
      address: row.address.trim().slice(0, 200), intent: row.intent, url: httpsUrl(row.url),
      status: statuses.includes(row.status) ? row.status : null
    };
    const inlineUnit = /\s+(?:apt\s+|unit\s+|#\s*)(.+)$/i.exec(result.address);
    if (inlineUnit) {
      result.address = result.address.slice(0, inlineUnit.index).trimEnd();
      result.unit = inlineUnit[1].trim();
    }
    if (row.photo) result.photo = httpsUrl(row.photo);
    if (row.reportedAt && Number.isFinite(Date.parse(row.reportedAt))) {
      result.reportedAt = new Date(row.reportedAt).toISOString();
    }
    for (const field of textFields) {
      if (typeof row[field] === 'string' && row[field].trim()) result[field] = row[field].trim().slice(0, 1000);
    }
    for (const field of numbers) {
      if (Number.isFinite(row[field]) && row[field] >= 0) result[field] = row[field];
    }
    for (const field of ['petsAllowed', 'parking']) {
      if (typeof row[field] === 'boolean') result[field] = row[field];
    }
    const key = propertyKey(result);
    if (keys.has(key)) throw new Error('Duplicate property within one feed');
    keys.add(key);
    return result;
  });
}

export async function loadFeeds(path) {
  if (!path) return process.env.PUBLIC_MONTCLAIR_SOURCES === '1' ? publicSources : [];
  const feeds = JSON.parse(await readFile(path, 'utf8'));
  if (!Array.isArray(feeds) || new Set(feeds.map(feed => feed.id)).size !== feeds.length) {
    throw new Error('Feed configuration needs an array with unique IDs');
  }
  for (const feed of feeds) {
    if (!feed.id || !feed.name || !feed.origin) throw new Error('Each feed needs an id, name and origin');
    httpsUrl(feed.url);
    if (feed.format && !publicSources.some(source => source.format === feed.format && source.url === feed.url)) {
      throw new Error('Unknown public listing connector or URL');
    }
  }
  return feeds;
}

export async function refreshFeeds(feeds, now, request = fetch) {
  return Promise.all(feeds.map(async feed => {
    try {
      if (feed.format) {
        const rows = normalizeRows(await readPublicListings(feed, request, now));
        return { ...feed, rows, checkedAt: now, health: 'Connected' };
      }
      const token = feed.tokenEnv && process.env[feed.tokenEnv];
      if (feed.tokenEnv && !token) throw new Error('Missing feed credential');
      const response = await request(feed.url, {
        signal: AbortSignal.timeout(15000), redirect: 'error',
        headers: { Accept: 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }
      });
      if (!response.ok) throw new Error('Feed returned HTTP ' + response.status);
      return { ...feed, rows: normalizeRows(await response.json()), checkedAt: now, health: 'Connected' };
    } catch {
      return { id: feed.id, name: feed.name, checkedAt: now, health: 'Unavailable' };
    }
  }));
}
