export const publicSources = [
  { id: 'robsellsnj', name: 'RobSellsNJ', origin: 'GSMLS', format: 'robsellsnj', url: 'https://www.robsellsnj.com/montclair/' },
  { id: 'lord-essex', name: 'Lord Essex Apartments', origin: 'Lord Essex property management',
    format: 'lord-essex', url: 'https://lordessex.com/openings.php?type=p' },
  { id: 'two-south-willow', name: 'Two South Willow', origin: 'Bozzuto property management',
    format: 'bozzuto', url: 'https://www.bozzuto.com/apartments-for-rent/nj/montclair/two-south-willow/floor-plans' },
  { id: 'rock-properties', name: 'Rock Properties', origin: 'Rock Properties property management',
    format: 'appfolio', url: 'https://rockproperties.appfolio.com/listings/listings' },
  { id: 'sterling-properties', name: 'Sterling Properties', origin: 'Sterling Properties property management',
    format: 'appfolio', url: 'https://sterlingproperties.appfolio.com/listings/listings' },
  { id: 'montclair-arms', name: 'JCMLiving · Montclair Arms', origin: 'JCMLiving property management',
    format: 'jcmliving', browserOnly: true, url: 'https://jcmliving.com/apartment-rentals/nj/montclair/montclair-arms/availability/' },
  { id: 'montclair-estates', name: 'JCMLiving · Montclair Estates', origin: 'JCMLiving property management',
    format: 'jcmliving', browserOnly: true, url: 'https://jcmliving.com/apartment-rentals/nj/montclair/montclair-estates/availability/' },
  { id: 'essex-sheriff', name: 'Essex County Sheriff’s sales', origin: 'Essex County Sheriff’s Office',
    format: 'sheriff-sales', url: 'https://salesweb.civilview.com/Sales/SalesSearch?countyId=2' }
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

export function twoSouthWillowPlans(html, url) {
  const list = [];
  for (const [, data] of html.matchAll(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const graph = JSON.parse(data)['@graph'];
      if (Array.isArray(graph)) list.push(...graph);
    } catch {
      // Ignore unrelated structured-data scripts.
    }
  }
  const complex = list.find(item => item['@type'] === 'ApartmentComplex' && item.name === 'Two South Willow');
  const plans = list.filter(item => item['@type'] === 'FloorPlan');
  if (!complex || !Array.isArray(complex.accommodationFloorPlan)
      || complex.accommodationFloorPlan.length !== plans.length) {
    throw new Error('Two South Willow floor plans could not be read');
  }
  return [...new Set(plans.filter(plan => plan.offers?.availability === 'https://schema.org/InStock')
    .map(plan => {
      const detail = new URL(plan.url, url);
      if (detail.origin !== new URL(url).origin
          || !detail.pathname.startsWith(new URL(url).pathname + '/')
          || !/^\d+$/.test(detail.pathname.split('/').at(-1))) {
        throw new Error('Unrecognized Two South Willow floor-plan URL');
      }
      return detail.href;
    }))];
}

const easternDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit'
});

function availableOn(value, checkedAt) {
  const today = easternDate.format(new Date(checkedAt));
  if (/^(?:Available )?Now$/i.test(value)) return { availableBy: today, availabilityLabel: 'Available now' };
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})$/.exec(value);
  const year = match?.[3].length === 2 ? '20' + match[3] : match?.[3];
  const iso = match ? `${year}-${match[1].padStart(2, '0')}-${match[2].padStart(2, '0')}` : null;
  const validDate = iso && Number.isFinite(Date.parse(iso)) && new Date(iso).toISOString().slice(0, 10) === iso;
  return { availableBy: validDate ? iso : rentalAvailability('Available ' + value, checkedAt) };
}

export function parseTwoSouthWillowUnits(html, url, checkedAt) {
  const units = new Map();
  const cards = html.split(/<div class="UnitCard_unitCard__[^"]*"[^>]*>/g);
  for (const card of cards.slice(1)) {
    const unit = clean(card.match(/<h3 class="UnitCard_unitId__[^"]*"[^>]*>([\s\S]*?)<\/h3>/)?.[1]);
    const fields = new Map([...card.matchAll(/class="UnitCard_infoLabel__[^"]*"[^>]*>([\s\S]*?)<\/span>\s*<span class="UnitCard_infoValue__[^"]*"[^>]*>([\s\S]*?)<\/span>/g)]
      .map(([, label, value]) => [clean(label), clean(value)]));
    const rooms = /^(Studio|\d+ Bed(?:rooms?)?)\s*\/\s*(\d+(?:\.\d+)?) Bath/i.exec(fields.get('Bedrooms') ?? '');
    const amount = /\$([\d,]+(?:\.\d{2})?)/.exec(fields.get('Total Price') ?? '')?.[1];
    const availability = fields.get('Availability');
    if (!unit || !rooms || !amount || !availability) throw new Error('Two South Willow unit fields were incomplete');
    const dates = availableOn(availability, checkedAt);
    if (!dates.availableBy) throw new Error('Two South Willow move-in date could not be read');
    units.set(unit, {
      address: '2 South Willow St', unit, city: 'Montclair', state: 'NJ', intent: 'rent',
      propertyType: 'Apartment', url, price: Number(amount.replaceAll(',', '')), priceKind: 'starting-total',
      beds: rooms[1] === 'Studio' ? 0 : Number.parseInt(rooms[1], 10), baths: Number(rooms[2]),
      sqft: Number.parseInt((fields.get('Sq. Ft.') ?? '').replaceAll(',', ''), 10) || null,
      ...dates,
      status: dates.availableBy > easternDate.format(new Date(checkedAt)) ? 'Coming soon' : 'Active'
    });
  }
  if (!units.size && !/no (?:available|matching) units|no units (?:are )?(?:currently )?available/i.test(html)) {
    throw new Error('Two South Willow unit availability could not be read');
  }
  return [...units.values()];
}

export function parseAppFolioRentals(html, url, checkedAt) {
  const cards = html.split(/<div class="listing-item result js-listing-item"[^>]*>/g).slice(1);
  if (!cards.length && !/(?:no available rentals|no current listings|no rental listings|no results found)/i.test(html)) {
    throw new Error('AppFolio listing results could not be read');
  }
  const rows = [];
  for (const card of cards) {
    const fullAddress = clean(card.match(/class="[^"]*js-listing-address[^"]*"[^>]*>([\s\S]*?)<\/span>/)?.[1]);
    const local = /^(.*),\s*(?:Upper )?Montclair,\s*NJ\s+\d{5}$/i.exec(fullAddress);
    if (!local) continue;
    const [, street, explicit, bare] = /^(.*?)(?:\s*,\s*(?:(?:(?:unit|apt\.?)\s+#?\s*|#\s*)([a-z0-9-]+)|([a-z0-9-]*\d[a-z0-9-]*)))?$/i
      .exec(local[1]);
    const address = street.trim();
    const unit = (explicit ?? bare)?.toUpperCase();
    const detail = card.match(/href="(\/listings\/detail\/[a-f0-9-]+)"/i)?.[1];
    const fields = new Map([...card.matchAll(/<dt class="detail-box__label">([\s\S]*?)<\/dt>\s*<dd class="detail-box__value[^"]*">([\s\S]*?)<\/dd>/g)]
      .map(([, label, value]) => [clean(label), clean(value)]));
    const rooms = /^(Studio|\d+ bd)\s*\/\s*(\d+(?:\.\d+)?) ba/i.exec(fields.get('Bed / Bath') ?? '');
    const amount = /\$([\d,]+(?:\.\d{2})?)/.exec(fields.get('RENT') ?? '')?.[1];
    if (!detail || !rooms || !amount) throw new Error('AppFolio rental fields were incomplete');
    const dates = availableOn(fields.get('Available') ?? '', checkedAt);
    const policy = clean(card.match(/class="js-listing-pet-policy"[^>]*>\s*<span[^>]*>Pet Policy:<\/span>([\s\S]*?)<\/span>/i)?.[1]);
    rows.push({
      address, unit, city: 'Montclair', state: 'NJ', intent: 'rent', url: new URL(detail, url).href,
      price: Number(amount.replaceAll(',', '')),
      beds: /^studio$/i.test(rooms[1]) ? 0 : Number.parseInt(rooms[1], 10), baths: Number(rooms[2]),
      sqft: Number.parseInt((fields.get('Square Feet') ?? '').replaceAll(',', ''), 10) || null,
      ...(policy ? { petPolicy: policy } : {}),
      ...(/(?:cats|dogs) allowed/i.test(policy) ? { petsAllowed: true } : {}),
      ...dates,
      status: !dates.availableBy ? null
        : dates.availableBy > easternDate.format(new Date(checkedAt)) ? 'Coming soon' : 'Active'
    });
  }
  return rows;
}

export function parseJcmRentals(html, url, checkedAt) {
  const graph = [...html.matchAll(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi)]
    .flatMap(([, json]) => {
      try {
        const entities = JSON.parse(json)['@graph'];
        return Array.isArray(entities) ? entities : [];
      } catch {
        return [];
      }
    });
  const complex = graph.find(entity => [entity['@type']].flat().includes('ApartmentComplex'));
  const address = complex?.address;
  const cards = html.split(/<div\b[^>]*class="(floor-plan-item [^"]*)"[^>]*>/gi);
  if (!address?.streetAddress || address.addressLocality !== 'Montclair' || address.addressRegion !== 'NJ'
      || !['07042', '07043'].includes(address.postalCode)
      || !/id="the-floorplans"[^>]*class="[^"]*\bgal-loaded\b/.test(html) || cards.length < 3) {
    throw new Error('JCMLiving availability did not finish loading');
  }
  const units = new Map();
  for (let index = 1; index < cards.length; index += 2) {
    const classes = cards[index];
    const card = cards[index + 1];
    if (classes.split(/\s+/).includes('no-avail-true')) continue;
    const table = /<table class="units-table">([\s\S]*?)<\/table>/i.exec(card)?.[1];
    const rooms = /(Studio|\d+ Beds?),\s*(\d+(?:\.\d+)?) Baths?/i.exec(card);
    const sqft = /([\d,]+) sq ft/i.exec(card)?.[1];
    const rows = [...(table ?? '').matchAll(/<tr>\s*<td>([^<]+)<\/td>\s*<td>\s*\$([\d,]+(?:\.\d{2})?)\s*<\/td>\s*<td>\s*<span class="dt-date">([^<]+)<\/span>/gi)];
    if (!rooms || !rows.length || rows.length !== (table?.match(/<tr>\s*<td>/gi) ?? []).length) {
      throw new Error('JCMLiving unit details were incomplete');
    }
    for (const [, unit, rent, availability] of rows) {
      const dates = availableOn(/^available$/i.test(availability.trim()) ? 'Now' : availability.trim(), checkedAt);
      if (!dates.availableBy) throw new Error('JCMLiving availability date could not be read');
      const number = unit.trim();
      units.set(number, { address: address.streetAddress, unit: number, city: 'Montclair', state: 'NJ',
        intent: 'rent', propertyType: 'Apartment', url, price: Number(rent.replaceAll(',', '')),
        beds: /^studio$/i.test(rooms[1]) ? 0 : Number.parseInt(rooms[1], 10),
        baths: Number(rooms[2]), sqft: sqft ? Number(sqft.replaceAll(',', '')) : null, ...dates,
        status: dates.availableBy > easternDate.format(new Date(checkedAt)) ? 'Coming soon' : 'Active' });
    }
  }
  return [...units.values()];
}

export function parseSheriffSales(html, url, checkedAt) {
  const tables = [...html.matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/gi)];
  const calendar = tables.find(([, table]) => /<th\b[^>]*>\s*Sheriff #\s*<\/th>/i.test(table)
    && /<th\b[^>]*>\s*Sales Date\s*<\/th>/i.test(table))?.[1];
  if (!/Essex County, NJ\s*-\s*Foreclosure Sales Listing/i.test(html) || !calendar) {
    throw new Error('Essex County sale calendar could not be read');
  }
  const today = easternDate.format(new Date(checkedAt));
  const notices = new Map();
  let detailedRows = 0;
  for (const [, row] of calendar.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(([, value]) => value);
    if (cells.length !== 6) continue;
    const detail = /href="(\/Sales\/SaleDetails\?PropertyId=\d+)"/i.exec(cells[0])?.[1];
    if (!detail) throw new Error('Essex County sale record link could not be read');
    detailedRows++;
    const address = /^(.*?)\s+(?:UPPER\s+)?MONTCLAIR,?\s+NJ(?:\s+\d{5}(?:-\d{4})?)?$/i.exec(clean(cells[5]))?.[1];
    if (!address) continue;
    const id = clean(cells[1]);
    const { availableBy: saleDate } = availableOn(clean(cells[2]), checkedAt);
    if (!/^F-\d+$/.test(id) || !saleDate) throw new Error('Montclair auction details could not be read');
    if (saleDate < today) continue;
    notices.set(id, { id, address, saleDate, url: new URL(detail, url).href });
  }
  if (!detailedRows && !/no (?:sales|records) (?:found|available)/i.test(calendar)) {
    throw new Error('Essex County sale calendar was incomplete');
  }
  return [...notices.values()].sort((left, right) => left.saleDate.localeCompare(right.saleDate)
    || left.address.localeCompare(right.address));
}

const jcmSelector = '#the-floorplans.gal-loaded .floor-plan-item';

function browserCredentials(env) {
  const accountId = env.CLOUDFLARE_ACCOUNT_ID;
  const token = env.CLOUDFLARE_BROWSER_RUN_TOKEN;
  if (!/^[a-f0-9]{32}$/i.test(accountId ?? '') || !token) return null;
  return { endpoint: `https://api.cloudflare.com/client/v4/accounts/${accountId}/browser-run`,
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' } };
}

export async function refreshJcmSources(feeds, request, checkedAt, env) {
  const credentials = browserCredentials(env);
  if (!credentials || !feeds.length) return new Map();
  const urls = [...new Set(feeds.map(feed => feed.url))];
  if (urls.some(url => !publicSources.some(source => source.format === 'jcmliving' && source.url === url))) {
    throw new Error('Unexpected JCMLiving URL');
  }
  // Use one Cloudflare browser session for both properties to stay within Free plan limits.
  const code = async ({ page }, urls, selector) => {
    const results = [];
    for (const url of urls) {
      try {
        const target = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 6500 });
        if (!target?.ok() || page.url() !== url) continue;
        await page.locator(selector).first().waitFor({ state: 'attached', timeout: 6000 });
        results.push([url, await page.content()]);
      } catch {
        // A slow or unavailable property does not prevent checking the next one.
      }
    }
    return results;
  };
  const response = await request(credentials.endpoint + '/script?keep_alive=10000', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(34000), headers: credentials.headers,
    body: JSON.stringify({
      code: `async args => (${code.toString()})(args, ${JSON.stringify(urls)}, ${JSON.stringify(jcmSelector)})`,
      library: 'playwright', timeout: 28000
    })
  });
  if (!response.ok) throw new Error('Cloudflare Browser Run returned HTTP ' + response.status);
  const { success, result } = await response.json();
  if (!success || !Array.isArray(result)) throw new Error('Cloudflare Browser Run did not return JCMLiving pages');
  const rowsByUrl = new Map();
  for (const entry of result) {
    if (!Array.isArray(entry) || !urls.includes(entry[0]) || typeof entry[1] !== 'string') continue;
    const [url, html] = entry;
    try {
      rowsByUrl.set(url, parseJcmRentals(html, url, checkedAt));
    } catch {
      // Retain a previous observation for a property whose page could not be read.
    }
  }
  return rowsByUrl;
}

function cloudflareRenderer(env, request, waitForSelector) {
  const credentials = browserCredentials(env);
  if (!credentials) return null;

  return async url => {
    const response = await request(credentials.endpoint + '/content', {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(20000),
      headers: credentials.headers,
      body: JSON.stringify({
        url,
        gotoOptions: { waitUntil: waitForSelector ? 'domcontentloaded' : 'load', timeout: waitForSelector ? 9000 : 15000 },
        ...(waitForSelector ? { waitForSelector: { selector: waitForSelector, timeout: 9000 } } : {})
      })
    });
    if (!response.ok) throw new Error('Cloudflare Browser Run returned HTTP ' + response.status);
    const { success, result, meta } = await response.json();
    if (!success || typeof result !== 'string' || !result.trim()
        || (meta?.status != null && (meta.status < 200 || meta.status >= 300))
        || (meta?.finalUrl && new URL(meta.finalUrl).href !== url)) {
      throw new Error('Cloudflare Browser Run did not return the requested listing page');
    }
    return result;
  };
}

export async function refreshPublicListings(feed, request, checkedAt, env) {
  let browserRendered = false;
  const configured = publicSources.find(source => source.url === feed.url && source.format === feed.format);
  const selector = configured?.format === 'jcmliving' ? jcmSelector : null;
  const render = configured ? cloudflareRenderer(env, request, selector) : null;
  const rows = await readPublicListings(feed, request, checkedAt, render && (async url => {
    if (new URL(url).origin !== new URL(feed.url).origin) throw new Error('Unexpected listing page origin');
    const html = await render(url);
    browserRendered = true;
    return html;
  }));
  return { rows, browserRendered };
}

export async function readPublicListings(feed, request, checkedAt, render = null) {
  if (feed.format === 'jcmliving') {
    if (!render) throw new Error('Cloudflare Browser Run credentials are required for JCMLiving');
    return parseJcmRentals(await render(feed.url), feed.url, checkedAt);
  }
  const read = async (url, parse) => {
    // Inspect redirects and access responses before deciding whether to render the page.
    let response;
    try {
      response = await request(url, { redirect: 'manual', signal: AbortSignal.timeout(10000) });
    } catch (error) {
      if (!render) throw error;
      return parse(await render(url));
    }
    if (!response.ok && (!render || response.status < 500)) {
      throw new Error('Source returned HTTP ' + response.status);
    }
    const html = await response.text();
    if (/(?:<title>\s*(?:Just a moment|Access denied)\b|id="challenge-form")/i.test(html)) {
      throw new Error('Source requires browser verification');
    }
    try {
      if (!response.ok) throw new Error('Source returned HTTP ' + response.status);
      return parse(html);
    } catch (error) {
      if (!render) throw error;
      return parse(await render(url));
    }
  };
  if (feed.format === 'sheriff-sales') return read(feed.url, html => parseSheriffSales(html, feed.url, checkedAt));
  if (feed.format === 'lord-essex') return read(feed.url, html => parseLordEssex(html, checkedAt));
  if (feed.format === 'appfolio') return read(feed.url, html => parseAppFolioRentals(html, feed.url, checkedAt));
  if (feed.format === 'bozzuto') {
    const plans = await read(feed.url, html => twoSouthWillowPlans(html, feed.url));
    if (plans.length > 24) throw new Error('Two South Willow floor-plan count exceeded refresh limit');
    const units = new Map();
    for (let index = 0; index < plans.length; index += 4) {
      const lists = await Promise.all(plans.slice(index, index + 4).map(url =>
        read(url, html => parseTwoSouthWillowUnits(html, url, checkedAt))));
      for (const row of lists.flat()) units.set(row.unit, row);
    }
    return [...units.values()];
  }
  const rows = new Map();
  let url = feed.url;
  for (let page = 0; url && page < 5; page++) {
    const { records, next } = await read(url, html => parseBrokerage(html, url));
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
