export const publicSources = [
  { id: 'robsellsnj', name: 'RobSellsNJ', origin: 'GSMLS', format: 'robsellsnj', url: 'https://www.robsellsnj.com/montclair/' },
  { id: 'lord-essex', name: 'Lord Essex Apartments', origin: 'Lord Essex property management',
    format: 'lord-essex', url: 'https://lordessex.com/openings.php?type=p' }
];

function clean(value = '') {
  return value.replace(/<[^>]*>/g, ' ').replace(/&(?:nbsp|#160);/gi, ' ')
    .replace(/&amp;/g, '&').replace(/&#(?:39|x27);/gi, "'").replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ').trim();
}

function facts(card) {
  const labels = {};
  const pattern = /class="si-listing__info-value"[^>]*>([\s\S]*?)<\/div>\s*<div class="si-listing__info-label"[^>]*>([\s\S]*?)<\/div>/g;
  for (const [, html, label] of card.matchAll(pattern)) {
    const mixedBath = /(\d+)\s*<small>F<\/small>\s*(\d+)\s*<small>1\/2<\/small>/i.exec(html);
    const amount = mixedBath ? Number(mixedBath[1]) + Number(mixedBath[2]) / 2
      : Number.parseFloat(clean(html).replaceAll(',', ''));
    if (Number.isFinite(amount)) labels[clean(label).toLowerCase()] = amount;
  }
  return labels;
}

export function parseBrokerage(html, url) {
  const parts = html.split(/<div[^>]+class="si-listing"[^>]+data-url="([^"]+)"/g);
  const records = [];
  for (let index = 1; index < parts.length; index += 2) {
    const path = parts[index];
    const card = parts[index + 1];
    const city = clean(card.match(/class="si-listing__title-description"[^>]*>([\s\S]*?)<\/div>/)?.[1]);
    if (!/^Montclair(?: Twp\.)?, NJ \d{5}$/i.test(city)) continue;
    const address = clean(card.match(/class="si-listing__title-main"[^>]*>([\s\S]*?)<\/div>/)?.[1]);
    const price = Number(card.match(/data-price="(\d+)"/)?.[1]);
    if (!address || !price || !/^\/property-search\/detail\/32\//.test(path)) continue;
    const { beds, baths, 'sq. ft.': sqft } = facts(card);
    records.push({ address, price, beds, baths, sqft, city: 'Montclair', state: 'NJ', intent: 'buy',
      url: new URL(path, url).href, status: 'Active' });
  }
  const next = /href="(\/montclair\/\?pg=\d+)"[^>]*rel="next"/i.exec(html)?.[1];
  const empty = /<span>\s*0 Properties\s*<\/span>/i.test(html);
  if (!records.length && !empty) throw new Error('Brokerage listing results could not be read');
  return { records, next: next ? new URL(next, url).href : null };
}

function rentalAvailability(text, checkedAt) {
  const months = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august',
    'september', 'october', 'november', 'december'];
  const match = /Available\s+([A-Z]+)\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?/i.exec(text);
  if (!match) return null;
  const month = months.indexOf(match[1].toLowerCase());
  if (month < 0) return null;
  const observed = new Date(checkedAt);
  let year = match[3] ? Number(match[3]) : observed.getUTCFullYear();
  if (!match[3] && observed.getUTCMonth() - month > 6) year++;
  if (!match[3] && month - observed.getUTCMonth() > 6) year--;
  const day = Number(match[2]);
  const candidate = new Date(Date.UTC(year, month, day));
  return candidate.getUTCMonth() === month ? candidate.toISOString().slice(0, 10) : null;
}

export function parseLordEssex(html, checkedAt) {
  if (!/Apartment Openings/i.test(html) || !/345 Claremont Ave/i.test(html)) {
    throw new Error('Property management page could not be read');
  }
  const cards = html.split(/<div class="card-header bg-dark text-light">/);
  const records = [];
  for (const card of cards.slice(1)) {
    const headline = /<h2[^>]*>\s*(\d+)\s+bedroom[s]?,\s*(\d+)\s+bath/i.exec(card);
    const url = /Direct short URL:\s*<a[^>]+href="(https:\/\/lordessex\.com\/(\d+))"/i.exec(card);
    const rent = /Rent amount:<\/td>\s*<td>\s*(?:<em>)?\s*\$([\d,]+)(?:\.\d+)?\s*\/month/i.exec(card);
    if (!headline || !url || !rent) continue;
    const availableBy = rentalAvailability(clean(card.split(/<h4>Apartment details<\/h4>/i)[0]), checkedAt);
    records.push({
      address: '345 Claremont Ave', unit: 'Opening ' + url[2], city: 'Montclair', state: 'NJ',
      intent: 'rent', propertyType: 'Apartment', url: url[1], price: Number(rent[1].replaceAll(',', '')),
      beds: Number(headline[1]), baths: Number(headline[2]), availableBy,
      status: availableBy && availableBy > checkedAt.slice(0, 10) ? 'Coming soon' : 'Active'
    });
  }
  if (!records.length && !/(?:no (?:apartments|openings|vacancies)|no [^<>]*currently available|none at this time)/i.test(html)) {
    throw new Error('Property management availability could not be read');
  }
  return records;
}

export async function readPublicListings(feed, request, checkedAt) {
  const read = async url => {
    const response = await request(url, { redirect: 'error', signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error('Source returned HTTP ' + response.status);
    return response.text();
  };
  if (feed.format === 'lord-essex') return parseLordEssex(await read(feed.url), checkedAt);
  const rows = new Map();
  let url = feed.url;
  for (let page = 0; url && page < 5; page++) {
    const { records, next } = parseBrokerage(await read(url), url);
    for (const row of records) rows.set(row.url, row);
    url = next;
  }
  if (url) throw new Error('Brokerage pagination exceeded the refresh limit');
  const totals = new Map();
  for (const row of rows.values()) totals.set(row.address, (totals.get(row.address) ?? 0) + 1);
  return [...rows.values()].map(row => totals.get(row.address) > 1 && !row.unit
    ? { ...row, unit: 'MLS ' + new URL(row.url).pathname.split('/')[4] }
    : row);
}
