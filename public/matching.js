export function matches(row, query, asOf = Date.now()) {
  return row.available
    && (!row.sources?.length || row.sources.some(source => !source.portalCapture
      || (source.expiresAt ? asOf < Date.parse(source.expiresAt) : asOf - Date.parse(source.checkedAt) <= 7 * 86400000)))
    && (!query.intent || row.intent === query.intent)
    && (!query.neighborhood || row.neighborhood?.toLowerCase() === query.neighborhood.toLowerCase())
    && (!query.propertyType || row.propertyType?.toLowerCase() === query.propertyType.toLowerCase())
    && (query.minPrice == null || (row.price != null && row.price >= query.minPrice))
    && (query.maxPrice == null || (row.price != null && row.price <= query.maxPrice))
    && (query.beds == null || (row.beds != null && row.beds >= query.beds))
    && (query.baths == null || (row.baths != null && row.baths >= query.baths))
    && (!query.pets || row.petsAllowed === true)
    && (!query.parking || row.parking === true)
    && (!query.availableBy || (row.availableBy && row.availableBy <= query.availableBy));
}

export function listingFromLiveSources(row, checks) {
  const sources = row.sources.filter(report => !report.portalCapture && report.checkedAt
    && checks.get(report.id) === report.checkedAt);
  const recent = sources.toSorted((left, right) => right.checkedAt.localeCompare(left.checkedAt))[0];
  if (!recent) return null;
  return { ...recent, id: row.id, sources, available: true, changes: row.changes,
    firstSeen: row.firstSeen, lastChecked: recent.checkedAt };
}
