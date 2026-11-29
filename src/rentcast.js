import { propertyKey } from './model.js';

const endpoint = 'https://api.rentcast.io/v1/listings/';
const listingTypes = { buy: 'sale', rent: 'rental/long-term' };
const montclairZipCodes = ['07042', '07043'];
const limit = 500;
const week = 7 * 24 * 60 * 60 * 1000;

function listingLink(row) {
  // Agent and brokerage websites are contact fields, so they do not count as listing links.
  return [row.listingUrl, row.originalListingUrl, row.sourceUrl].find(value => {
    if (typeof value !== 'string') return false;
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && !url.username && !url.password;
    } catch {
      return false;
    }
  });
}

function total(rows, checkedAt) {
  return {
    rentals: rows.length,
    seenInLastWeek: rows.filter(row => {
      const stamp = Date.parse(row.lastSeenDate);
      return stamp <= checkedAt && stamp >= checkedAt - week;
    }).length,
    listingLinkCandidates: rows.filter(listingLink).length
  };
}

async function requestListings(request, key, intent, zipCode) {
  const url = new URL(endpoint + listingTypes[intent]);
  url.search = new URLSearchParams({ zipCode, status: 'Active', limit: String(limit) });
  const response = await request(url, {
    redirect: 'error', signal: AbortSignal.timeout(15000),
    headers: { Accept: 'application/json', 'X-Api-Key': key }
  });
  if (!response.ok) throw new Error('RentCast returned HTTP ' + response.status + ' for ZIP ' + zipCode + '.');
  const records = await response.json().catch(() => null);
  if (!Array.isArray(records)) throw new Error('RentCast did not return a listings array for ZIP ' + zipCode + '.');
  return records;
}

function localRecord(row, zipCode) {
  return row && typeof row.id === 'string' && row.id && row.status === 'Active' && row.state === 'NJ'
    && row.zipCode === zipCode && typeof row.city === 'string' && /^(?:upper )?montclair$/i.test(row.city.trim());
}

export async function rentCastCoverage({ apiKey, request = fetch, now = () => new Date() } = {}) {
  const key = apiKey?.trim();
  if (!key) throw new Error('Set RENTCAST_API_KEY in the environment before running the coverage check.');
  const checkedAt = now();
  const unique = new Map();
  const zipCodes = [];

  for (const zipCode of montclairZipCodes) {
    const records = await requestListings(request, key, 'rent', zipCode);

    const local = new Map();
    for (const row of records) {
      if (!localRecord(row, zipCode)) continue;
      if (!local.has(row.id)) local.set(row.id, row);
      if (!unique.has(row.id)) unique.set(row.id, row);
    }
    zipCodes.push({ zipCode, returned: records.length, ...total([...local.values()], checkedAt.getTime()),
      atPageLimit: records.length >= limit });
  }

  return { checkedAt: checkedAt.toISOString(), zipCodes, ...total([...unique.values()], checkedAt.getTime()) };
}

function snapshotListing(row, intent, checkedAt) {
  const addressLine = row.addressLine1?.trim?.();
  const reportedAt = Date.parse(row.lastSeenDate);
  if (!addressLine || !Number.isFinite(row.price) || row.price <= 0 || !Number.isFinite(reportedAt)
      || reportedAt > checkedAt || checkedAt - reportedAt > week) return null;
  const inlineUnit = /\s+(?:unit\s+|apt\.?\s+|#\s*)(.+)$/i.exec(addressLine);
  const address = inlineUnit ? addressLine.slice(0, inlineUnit.index).replace(/,$/, '') : addressLine;
  const unit = (row.addressLine2?.trim?.() || inlineUnit?.[1])?.replace(/^(?:unit\s+|apt\.?\s+|#\s*)/i, '');
  const mls = row.mlsName?.toLowerCase?.().replace(/[^a-z]/g, '');
  const origin = /^(?:gardenstate(?:mls)?|gsmls)$/.test(mls) ? 'GSMLS'
    : /^(?:newjersey(?:mls)?|njmls)$/.test(mls) ? 'NJMLS' : null;
  const facts = Object.fromEntries([['beds', row.bedrooms], ['baths', row.bathrooms], ['sqft', row.squareFootage]]
    .filter(([, value]) => Number.isFinite(value) && value >= 0));
  return { address, unit, city: row.city, state: row.state, intent, price: row.price, ...facts,
    propertyType: row.propertyType, url: listingLink(row), status: origin ? 'Active' : null,
    origin: origin ?? 'RentCast · original source unverified', reportedAt: new Date(reportedAt).toISOString() };
}

export async function rentCastSnapshot({ apiKey, request = fetch, now = () => new Date() } = {}) {
  const key = apiKey?.trim();
  if (!key) throw new Error('Set RENTCAST_API_KEY before capturing listings.');
  const checkedAt = now();
  const rows = new Map();
  const coverage = [];
  for (const intent of Object.keys(listingTypes)) {
    for (const zipCode of montclairZipCodes) {
      const records = await requestListings(request, key, intent, zipCode);
      if (records.length >= limit) throw new Error('RentCast returned a full page for ' + intent + ' in ' + zipCode + '.');
      let included = 0;
      for (const record of records) {
        if (!localRecord(record, zipCode)) continue;
        const row = snapshotListing(record, intent, checkedAt.getTime());
        if (!row) continue;
        const id = propertyKey(row);
        const previous = rows.get(id);
        if (!previous || row.reportedAt > previous.reportedAt) rows.set(id, row);
        included++;
      }
      coverage.push({ intent, zipCode, returned: records.length, included });
    }
  }
  return { id: 'rentcast-snapshot', name: 'RentCast', origin: 'RentCast', checkedAt: checkedAt.toISOString(),
    health: 'Imported snapshot', coverage, rows: [...rows.values()] };
}
