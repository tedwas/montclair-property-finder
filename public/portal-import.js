export const portalFileLimit = 300000;

const portals = [
  { id: 'zillow', name: 'Zillow', host: 'www.zillow.com', path: /^\/(?:homedetails|apartments)\//,
    buy: 'https://www.zillow.com/montclair-nj/', rent: 'https://www.zillow.com/montclair-nj/rentals/' },
  { id: 'redfin', name: 'Redfin', host: 'www.redfin.com', path: /\/home\/\d+\/?$/,
    buy: 'https://www.redfin.com/city/35939/NJ/Montclair', rent: 'https://www.redfin.com/city/35939/NJ/Montclair/rentals' },
  { id: 'realtor', name: 'Realtor.com', host: 'www.realtor.com', path: /^\/realestateandhomes-detail\//,
    buy: 'https://www.realtor.com/realestateandhomes-search/Montclair_NJ', rent: 'https://www.realtor.com/apartments/Montclair_NJ' }
];

function csvRows(text) {
  const rows = [];
  let cells = [];
  let value = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char !== '"') value += char;
      else if (text[i + 1] === '"') {
        value += char;
        i++;
      } else quoted = false;
    } else if (char === '"' && value === '') quoted = true;
    else if (char === ',') {
      cells.push(value);
      value = '';
    } else if (char === '\r' || char === '\n') {
      rows.push([...cells, value]);
      cells = [];
      value = '';
      if (char === '\r' && text[i + 1] === '\n') i++;
    } else value += char;
  }
  if (quoted) throw new Error('A quoted CSV field was incomplete.');
  if (cells.length || value) rows.push([...cells, value]);
  return rows;
}

function redfinExport(text) {
  const [header = [], ...rows] = csvRows(text);
  const columns = header.map(value => value.trim().toUpperCase());
  const url = columns.findIndex(value => /^URL(?:\s|$)/.test(value));
  if (url < 0 || !['ADDRESS', 'CITY', 'ZIP OR POSTAL CODE', 'PRICE'].every(name => columns.includes(name))) {
    throw new Error('Choose a Redfin listing CSV or a portal capture JSON file.');
  }
  return rows.flatMap(cells => {
    const field = name => cells[columns.indexOf(name)]?.trim();
    const saleType = field('SALE TYPE');
    if (field('SOLD DATE') || /\b(?:sold|past sale|off market)\b/i.test(saleType ?? '')) return [];
    return [{
      address: [field('ADDRESS'), field('CITY'), [field('STATE OR PROVINCE'), field('ZIP OR POSTAL CODE')].join(' ')].join(', '),
      intent: /rent|lease/i.test(saleType ?? '') ? 'rent' : 'buy',
      url: cells[url], price: field('PRICE'), beds: field('BEDS'), baths: field('BATHS'), sqft: field('SQUARE FEET'),
      propertyType: field('PROPERTY TYPE'), status: field('STATUS') ?? field('LISTING STATUS')
    }];
  });
}

function amount(value) {
  if (typeof value !== 'number' && typeof value !== 'string') return undefined;
  const numeric = String(value).trim().replace(/[$,]/g, '');
  return /^\d+(?:\.\d+)?$/.test(numeric) && Number.isFinite(Number(numeric)) ? Number(numeric) : undefined;
}

const allowedStatuses = new Map(['Active', 'Coming soon', 'Pending', 'Back on market']
  .map(status => [status.toLowerCase(), status]));
const retiredStatuses = new Map(['Sold', 'Rented', 'Off market', 'Withdrawn', 'Expired']
  .map(status => [status.toLowerCase(), status]));
export const portalFreshHours = 48;
const hour = 3600000;

export function portalBatches(raw, checkedAt, keyFor, { scheduled = false } = {}) {
  if (typeof raw !== 'string' || raw.length > portalFileLimit) throw new Error('Choose a file under 300 KB.');
  const text = raw.replace(/^\uFEFF/, '').trim();
  const records = text.startsWith('[') ? JSON.parse(text) : redfinExport(text);
  if (!Array.isArray(records) || records.length > 500) throw new Error('Import up to 500 listings at a time.');
  const grouped = new Map();
  const cutoff = Date.parse(checkedAt) - portalFreshHours * hour;
  for (const record of records) {
    if (typeof record?.address !== 'string' || !['buy', 'rent'].includes(record.intent)) continue;
    const location = /^(.*?),\s*(?:Upper\s+)?Montclair(?: Twp\.?)?,\s*NJ\s+0704[23](?:-\d{4})?$/i.exec(record.address.trim());
    if (!location) continue;
    // Rental cards can prepend a building name before the numbered address.
    const street = location[1].split(/,\s+(?=\d+[A-Z]?(?:[-–]\d+)?\s)/i).at(-1).trim();
    const addressParts = /^(.*?)(?:\s+(?:(?:apt\.?|unit|floor)\s+#?\s*|#\s*)([\w-]+))?$/i
      .exec(street.replace(/\s+(?:apt\.?|unit|floor)\s+([\w-]+)\s+#\1$/i, ' #$1'));
    const address = addressParts[1].trim();
    const unit = addressParts[2]?.toUpperCase();
    if (!/^\d[\w-]*\s+\S/.test(address) || address.length > 160) continue;
    const price = amount(record.price);
    const url = URL.canParse(record.url) ? new URL(record.url) : null;
    const portal = url && portals.find(item => url.hostname === item.host && item.path.test(url.pathname));
    if (!portal || url.protocol !== 'https:' || url.port || url.username || url.password) continue;
    const rawStatus = typeof record.status === 'string' ? record.status.trim().toLowerCase() : '';
    const retired = retiredStatuses.has(rawStatus);
    if ((!scheduled && retired) || (!retired && !price)) continue;
    const observed = Date.parse(record.observedAt);
    const evidence = URL.canParse(record.evidenceUrl) ? new URL(record.evidenceUrl) : null;
    if (scheduled && (!Number.isFinite(observed) || observed < cutoff || observed > Date.parse(checkedAt)
        || !evidence || evidence.origin !== url.origin || evidence.username || evidence.password
        || (!allowedStatuses.has(rawStatus) && !retired))) continue;
    const { intent } = record;
    const id = portal.id + '-portal-' + intent;
    const batch = grouped.get(id) ?? {
      id, name: portal.name + (intent === 'buy' ? ' · For sale' : ' · For rent'),
      origin: 'Portal syndication', url: portal[intent], checkedAt,
      health: 'Imported snapshot', format: 'portal-capture', rows: new Map()
    };
    const row = { address, unit, intent, price, url: url.origin + url.pathname,
      status: allowedStatuses.get(rawStatus) ?? retiredStatuses.get(rawStatus) ?? null,
      beds: amount(record.beds), baths: amount(record.baths),
      sqft: amount(record.sqft) || undefined,
      propertyType: typeof record.propertyType === 'string' ? record.propertyType.slice(0, 80) : undefined,
      priceKind: record.priceKind === 'starting-total' ? 'starting-total' : undefined };
    const key = keyFor(row);
    if (scheduled) {
      row.checkedAt = new Date(observed).toISOString();
      row.expiresAt = new Date(observed + portalFreshHours * hour).toISOString();
      row.evidenceUrl = evidence.origin + evidence.pathname;
      if (retired) row.retired = true;
      if (batch.rows.get(key)?.checkedAt >= row.checkedAt) continue;
    }
    batch.rows.set(key, row);
    grouped.set(id, batch);
  }
  if (!grouped.size) throw new Error(scheduled
    ? 'No Montclair observations with evidence from the past 48 hours were found.'
    : 'No Montclair listings with prices and Zillow, Redfin, or Realtor.com listing links were found.');
  return [...grouped.values()].map(batch => ({ ...batch, rows: [...batch.rows.values()] }));
}

export function mergePortalObservations(manual, observations, asOf, keyFor) {
  const groups = new Map();
  for (const batch of manual) {
    const rows = new Map(batch.rows.map(row => [keyFor(row), { ...row, checkedAt: batch.checkedAt }]));
    groups.set(batch.id, { ...batch, rows, observedAt: batch.checkedAt });
  }
  for (const { source, row, key } of observations) {
    const group = groups.get(source.id) ?? { ...source, observedAt: row.checkedAt, rows: new Map() };
    group.observedAt = group.observedAt > row.checkedAt ? group.observedAt : row.checkedAt;
    group.checkedAt = group.checkedAt > source.checkedAt ? group.checkedAt : source.checkedAt;
    group.scheduled = true;
    const previous = group.rows.get(key);
    if (!previous || previous.checkedAt < row.checkedAt) group.rows.set(key, row);
    groups.set(source.id, group);
  }
  return [...groups.values()].map(group => ({ ...group,
    rows: [...group.rows.values()].filter(row => !row.retired && (
      row.expiresAt ? row.expiresAt > asOf : Date.parse(asOf) - Date.parse(row.checkedAt) < 7 * 24 * hour))
  }));
}
