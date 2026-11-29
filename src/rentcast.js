const endpoint = 'https://api.rentcast.io/v1/listings/rental/long-term';
const montclairZipCodes = ['07042', '07043'];
const limit = 500;
const week = 7 * 24 * 60 * 60 * 1000;

function listingLinks(row) {
  // Agent and brokerage websites are contact fields, so they do not count as listing links.
  return [row.listingUrl, row.originalListingUrl, row.sourceUrl].some(value => {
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
    listingLinkCandidates: rows.filter(listingLinks).length
  };
}

export async function rentCastCoverage({ apiKey, request = fetch, now = () => new Date() } = {}) {
  const key = apiKey?.trim();
  if (!key) throw new Error('Set RENTCAST_API_KEY in the environment before running the coverage check.');
  const checkedAt = now();
  const acceptedCities = new Set(['montclair', 'upper montclair']);
  const unique = new Map();
  const zipCodes = [];

  for (const zipCode of montclairZipCodes) {
    const url = new URL(endpoint);
    url.search = new URLSearchParams({ zipCode, status: 'Active', limit: String(limit) });
    const response = await request(url, {
      redirect: 'error', signal: AbortSignal.timeout(15000),
      headers: { Accept: 'application/json', 'X-Api-Key': key }
    });
    if (!response.ok) {
      throw new Error('RentCast returned HTTP ' + response.status + ' for ZIP ' + zipCode + '.');
    }
    const records = await response.json().catch(() => null);
    if (!Array.isArray(records)) throw new Error('RentCast did not return a listings array for ZIP ' + zipCode + '.');

    const local = new Map();
    for (const row of records) {
      if (!row || typeof row.id !== 'string' || !row.id || row.status !== 'Active' || row.state !== 'NJ'
          || row.zipCode !== zipCode || typeof row.city !== 'string'
          || !acceptedCities.has(row.city.trim().toLowerCase())) continue;
      if (!local.has(row.id)) local.set(row.id, row);
      if (!unique.has(row.id)) unique.set(row.id, row);
    }
    zipCodes.push({ zipCode, returned: records.length, ...total([...local.values()], checkedAt.getTime()),
      atPageLimit: records.length >= limit });
  }

  return { checkedAt: checkedAt.toISOString(), zipCodes, ...total([...unique.values()], checkedAt.getTime()) };
}
