const suffixes = {
  avenue: 'Ave', ave: 'Ave', street: 'St', st: 'St', road: 'Rd', rd: 'Rd',
  place: 'Pl', pl: 'Pl', drive: 'Dr', dr: 'Dr', lane: 'Ln', ln: 'Ln',
  terrace: 'Ter', ter: 'Ter', court: 'Ct', ct: 'Ct', boulevard: 'Blvd', blvd: 'Blvd',
  circle: 'Cir', cir: 'Cir', parkway: 'Pkwy', pkwy: 'Pkwy'
};
const directions = {
  north: 'N', n: 'N', south: 'S', s: 'S', east: 'E', e: 'E', west: 'W', w: 'W',
  northeast: 'NE', ne: 'NE', northwest: 'NW', nw: 'NW',
  southeast: 'SE', se: 'SE', southwest: 'SW', sw: 'SW'
};
const propertyTypes = new Map([
  ['single family', 'Single-family'], ['multi family', 'Multi-family'],
  ['condo', 'Condo'], ['condominium', 'Condo'], ['townhouse', 'Townhouse'],
  ['townhome', 'Townhouse'], ['apartment', 'Apartment'], ['coop', 'Co-op'], ['co op', 'Co-op'],
  ['condo townhouse', 'Condo / townhouse']
]);
const number = new Intl.NumberFormat('en-US', { maximumFractionDigits: 3 });
const dollars = new Intl.NumberFormat('en-US', {
  style: 'currency', currency: 'USD', minimumFractionDigits: 0, maximumFractionDigits: 2
});
const unitLabel = /^(?:(?:apartment|apt\.?|unit|suite|ste\.?)(?:\s*#\s*|\s+)|#\s*)(.+)$/i;
const inlineUnit = /(?:,\s*|\s+)((?:(?:apartment|apt\.?|unit|suite|ste\.?)(?:\s*#\s*|\s+)|#\s*)[\w-]+(?:\s+[\w-]+)?)$/i;

function lookup(table, word) {
  const key = word?.toLowerCase().replace(/\.$/, '');
  return Object.hasOwn(table, key) ? table[key] : undefined;
}

export function listingAddress({ address, unit }) {
  // Site IDs stay in stored records for deduplication and saved-listing history.
  const street = address.trim().replace(/\s+/g, ' ')
    .replace(/(?:,\s*(?:Upper )?Montclair(?: Twp\.?)?(?:,?\s+NJ(?:\s+\d{5})?)?|\s+(?:Upper )?Montclair(?: Twp\.?)?,?\s+NJ(?:\s+\d{5})?)$/i, '');
  const inline = inlineUnit.exec(street);
  const words = (inline ? street.slice(0, inline.index) : street).trim().split(' ');
  let end = words.length - 1;
  if (end > 2 && lookup(suffixes, words[end - 1]) && lookup(directions, words[end])) {
    words[end] = lookup(directions, words[end]);
    end--;
  }
  if (end > 1) {
    words[end] = lookup(suffixes, words[end]) ?? words[end];
    words[1] = lookup(directions, words[1]) ?? words[1];
  }
  const formatted = words.map(word => word.replace(/[A-Za-z]+/g, letters => {
    if (/^[A-Z]{1,2}$/.test(letters) || /[a-z].*[A-Z]/.test(letters)) return letters;
    return letters[0].toUpperCase() + letters.slice(1).toLowerCase();
  })).join(' ');
  const value = unit?.trim() || inline?.[1];
  if (!value || /^(?:Opening|MLS) \d+$/i.test(value)) return formatted;
  const cleanUnit = unitLabel.exec(value)?.[1] ?? value;
  return formatted + ', Unit ' + cleanUnit.toUpperCase();
}

export function listingReference({ unit }) {
  const match = /^MLS (\d+)$/i.exec(unit?.trim() ?? '');
  return match ? 'MLS #' + match[1] : null;
}

export function listingPrice(value, intent, priceKind) {
  if (!Number.isFinite(value)) return 'Price unavailable';
  return (priceKind === 'starting-total' ? 'From ' : '') + dollars.format(value) + (intent === 'rent' ? ' / month' : '');
}

export function listingFacts({ beds, baths, sqft }) {
  return [
    Number.isFinite(beds) ? (beds === 0 ? 'Studio' : number.format(beds) + (beds === 1 ? ' bed' : ' beds')) : null,
    Number.isFinite(baths) ? number.format(baths) + (baths === 1 ? ' bath' : ' baths') : null,
    Number.isFinite(sqft) ? number.format(sqft) + ' sq ft' : null
  ].filter(Boolean).join(' · ');
}

export function listingType(value) {
  if (!value) return null;
  const key = value.toLowerCase().trim().replace(/[-/\s]+/g, ' ');
  return propertyTypes.get(key) ?? value.trim();
}
