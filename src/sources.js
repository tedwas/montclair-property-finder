import { readFile } from 'node:fs/promises';
import { refreshJcmSources, refreshPublicListings, publicSources } from './public-listings.js';
import { propertyKey, statuses } from './model.js';

export const catalog = [
  ['Zillow', 'Montclair listings', null, {
    'For sale': 'https://www.zillow.com/montclair-nj/', 'For rent': 'https://www.zillow.com/montclair-nj/rentals/'
  }],
  ['Redfin', 'Montclair listings', null, {
    'For sale': 'https://www.redfin.com/city/35939/NJ/Montclair',
    'For rent': 'https://www.redfin.com/city/35939/NJ/Montclair/rentals'
  }],
  ['Realtor.com', 'Montclair listings', null, {
    'For sale': 'https://www.realtor.com/realestateandhomes-search/Montclair_NJ',
    'For rent': 'https://www.realtor.com/apartments/Montclair_NJ'
  }],
  ['Homes.com', 'Montclair listings', null, {
    'For sale': 'https://www.homes.com/montclair-nj/houses-for-sale/',
    'For rent': 'https://www.homes.com/montclair-nj/homes-for-rent/'
  }],
  ['NJMLS', 'Public MLS search', 'https://www.njmls.com/listings/'],
  ['Compass', 'Brokerage sales search', 'https://www.compass.com/homes-for-sale/montclair-nj/'],
  ['Coldwell Banker', 'Brokerage sales search', 'https://www.coldwellbanker.com/city/nj/montclair'],
  ['Apartments.com', 'Montclair rentals', 'https://www.apartments.com/montclair-nj/'],
  ['RentCafe', 'Rentals in 07042', 'https://www.rentcafe.com/apartments-for-rent/07042-nj/'],
  ['Goldberg Realty', 'Leasing pages for Montclair buildings', 'https://www.goldberg-realty.com/nj/montclair/apartments'],
  ['Valley & Bloom', 'Leasing and floor plans', 'https://www.valleyandbloom.com/floorplans'],
  ['The Clair', 'Leasing and floor plans', 'https://livetheclair.com/'],
  ['Montclair Mews', 'Leasing and floor plans', 'https://www.affiliatedmgmt.com/property/montclair-mews/'],
  ['Church Street Plaza', 'Leasing and floor plans', 'https://www.affiliatedmgmt.com/property/church-street-plaza/'],
  ['Montclair affordable rentals', 'Township guide · contact each property about availability',
    'https://www.montclairnjusa.org/Government/Departments/Planning-Community-Development/Affordable-Housing/Rental-Units'],
  ['PadMapper', 'Montclair rental search', 'https://www.padmapper.com/apartments/montclair-nj'],
  ['Apartment List', 'Montclair rental search', 'https://www.apartmentlist.com/nj/montclair'],
  ['Facebook Marketplace', 'Sign-in required'], ['Nextdoor', 'Sign-in required'],
  ['Expedia / Vrbo', 'Manual short-term rental search', 'https://www.expedia.com/Vacation-Rentals'],
  ['Airbnb', 'Manual short-term rental search', 'https://www.airbnb.com/'],
  ['The Montclair Girl', 'Local property reporting', 'https://www.themontclairgirl.com/lifestyle/real-estate/'],
  ['Montclair Local', 'Local news and property leads', 'https://montclairlocal.news/'],
  ['EstateSales.NET', 'Estate sale announcements', 'https://www.estatesales.net/'],
  ['Montclair public notices', 'Township notices', 'https://www.montclairnjusa.org/Public-Notices'],
  ['Township property tax portal', 'Public assessment lookup by address',
    'https://www.montclairnjusa.org/Government/Departments/Finance-and-Taxes/Tax-Collection-Water-Payments-Sewer-Payments'],
  ['SDL permit portal', 'Permit lookup · account required',
    'https://www.montclairnjusa.org/Government/Departments/Building-Office/Montclair-Properties-Information-Portal'],
  ['Essex County Sheriff’s sales', 'Foreclosure auction notices', 'https://salesweb.civilview.com/Sales/SalesSearch?countyId=2'],
  ['Essex County probate', 'Manual records requests', 'https://essexsurrogate.com/faqs/'],
  ['Local agents on Instagram', 'Account may be required'],
  ['GSMLS direct feed', 'Broker participation and a license required'],
  ['RentCast', 'No snapshot imported']
];

const textFields = ['unit', 'neighborhood', 'propertyType', 'petPolicy', 'availableBy', 'station', 'schoolZone',
  'block', 'lot', 'origin', 'availabilityLabel'];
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
    if (row.priceKind === 'starting-total') result.priceKind = row.priceKind;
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
  const jcm = refreshJcmSources(feeds.filter(feed => feed.format === 'jcmliving'), request, now, process.env)
    .catch(() => new Map());
  return Promise.all(feeds.map(async feed => {
    try {
      if (feed.format === 'jcmliving') {
        const rows = (await jcm).get(feed.url);
        if (!rows) throw new Error('JCMLiving availability could not be read');
        return { ...feed, rows: normalizeRows(rows), browserRendered: true, checkedAt: now, health: 'Connected' };
      }
      if (feed.format) {
        const { rows, browserRendered } = await refreshPublicListings(feed, request, now, process.env);
        return { ...feed, rows: feed.format === 'sheriff-sales' ? rows : normalizeRows(rows), browserRendered, checkedAt: now, health: 'Connected' };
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
      return { id: feed.id, name: feed.name, url: feed.url, format: feed.format, attemptedAt: now, health: 'Unavailable' };
    }
  }));
}
