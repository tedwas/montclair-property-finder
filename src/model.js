const suffix = new Map(Object.entries({
  avenue: 'ave', street: 'st', road: 'rd', place: 'pl', drive: 'dr',
  lane: 'ln', terrace: 'ter', court: 'ct', boulevard: 'blvd', circle: 'cir'
}));
const directions = new Map(Object.entries({ north: 'n', south: 's', east: 'e', west: 'w' }));
export const statuses = ['Active', 'Coming soon', 'Pending', 'Back on market', 'Sold', 'Rented', 'Off market'];

export function propertyKey(row) {
  const address = row.address.toLowerCase().replace(/[.,]/g, '').trim();
  const [street, inlineUnit] = address.split(/\s+(?:unit\s*|apt\s*|#\s*)/);
  const words = street.split(/\s+/);
  const last = words.at(-1);
  words[words.length - 1] = suffix.get(last) ?? last;
  if (directions.has(words[1])) words[1] = directions.get(words[1]);
  const unit = (row.unit ?? inlineUnit ?? '').toLowerCase().replace(/^(?:apt|unit|#)\s*/, '').trim();
  return [row.intent, words.join(' '), unit].join('|');
}

export function statusOf(sources) {
  const reported = sources.filter(source => statuses.includes(source.status));
  const values = new Set(reported.map(source => source.status));
  if (values.size > 1) return 'Status conflict';
  if (new Set(reported.map(source => source.origin)).size >= 2) return reported[0].status;
  return reported.length ? 'Status unconfirmed' : 'Status unavailable';
}

export function assemble(previous, batches, checkedAt) {
  const map = new Map(previous.map(row => [row.id, row]));
  const seenByFeed = new Map();
  for (const batch of batches) {
    const seen = new Set();
    seenByFeed.set(batch.id, seen);
    for (const row of batch.rows) {
      const id = propertyKey(row);
      const listing = map.get(id) ?? { id, firstSeen: checkedAt, changes: [], sources: [] };
      const source = { ...row, id: batch.id, name: batch.name, origin: row.origin ?? batch.origin, checkedAt };
      const old = listing.sources.find(item => item.id === batch.id);
      if (old && old.price != null && row.price != null && old.price !== row.price) {
        listing.changes.push({
          type: row.price < old.price ? 'Price drop' : 'Price increase', from: old.price,
          to: row.price, date: checkedAt, source: batch.name
        });
      }
      if (old?.status && row.status && old.status !== row.status) {
        listing.changes.push({
          type: row.status === 'Back on market' || (row.status === 'Active' && old.status === 'Pending')
            ? 'Back on market' : 'Status change',
          from: old.status, to: row.status, date: checkedAt, source: batch.name
        });
      }
      listing.sources = listing.sources.filter(item => item.id !== batch.id).concat(source);
      listing.lastChecked = checkedAt;
      map.set(id, listing);
      seen.add(id);
    }
  }
  for (const listing of map.values()) {
    const before = listing.sources.length;
    listing.sources = listing.sources.filter(row => !seenByFeed.has(row.id) || seenByFeed.get(row.id).has(listing.id));
    if (before !== listing.sources.length) listing.lastChecked = checkedAt;
    listing.available = listing.sources.length > 0;
    const reports = listing.sources.toSorted((left, right) =>
      right.checkedAt.localeCompare(left.checkedAt) || left.id.localeCompare(right.id));
    const fields = ['address', 'unit', 'intent', 'neighborhood', 'price', 'beds', 'baths', 'sqft',
      'propertyType', 'photo', 'petPolicy', 'petsAllowed', 'parking', 'availableBy', 'station',
      'commuteMinutes', 'schoolZone', 'assessment', 'block', 'lot'];
    if (listing.available) {
      for (const field of fields) {
        listing[field] = reports.find(row => row[field] != null && row[field] !== '')?.[field] ?? null;
      }
    }
    listing.address ??= listing.sources[0]?.address;
    listing.status = statusOf(reports);
    listing.changes = listing.changes.slice(-50);
  }
  return [...map.values()];
}
