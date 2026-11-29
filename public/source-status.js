export const statuses = ['Active', 'Coming soon', 'Pending', 'Back on market', 'Sold', 'Rented', 'Off market'];
const confirmationWindow = 48 * 60 * 60 * 1000;

export function hasFreshStatusCheck(checkedAt, asOf = Date.now()) {
  const age = asOf - Date.parse(checkedAt);
  return age >= 0 && age <= confirmationWindow;
}

export function hasPriceDisagreement(sources, asOf = Date.now()) {
  const prices = new Map();
  for (const report of sources) {
    if (!Number.isFinite(report.price) || !hasFreshStatusCheck(report.checkedAt, asOf)) continue;
    const basis = report.priceKind ?? 'asking-price';
    if (prices.has(basis) && prices.get(basis) !== report.price) return true;
    prices.set(basis, report.price);
  }
  return false;
}

export function statusOf(sources, asOf = Date.now()) {
  const reported = sources.filter(source => statuses.includes(source.status));
  if (!reported.length) return 'Status unavailable';
  if (new Set(reported.map(source => source.status)).size > 1) return 'Status conflict';
  const fresh = reported.filter(source => hasFreshStatusCheck(source.checkedAt, asOf));
  if (!fresh.length) return 'Status outdated';
  const origins = new Set(fresh.filter(source => !source.portalCapture)
    .map(source => source.origin?.trim().toLowerCase()).filter(Boolean));
  return origins.size >= 2 ? fresh[0].status : 'Status unconfirmed';
}

export function statusPresentation(sources, asOf = Date.now()) {
  const assessment = statusOf(sources, asOf);
  if (assessment === 'Status conflict') return { label: 'Sources disagree', conflict: true };
  if (assessment === 'Status unavailable') return { label: assessment };

  const reports = sources.filter(source => statuses.includes(source.status));
  const report = reports.filter(source => Date.parse(source.checkedAt) <= asOf).toSorted((left, right) =>
    Date.parse(right.checkedAt) - Date.parse(left.checkedAt))[0] ?? reports[0];
  if (assessment === 'Status unconfirmed') {
    return { label: (report.portalCapture ? 'Captured as ' : 'Reported ') + report.status.toLowerCase(), report };
  }
  if (assessment === 'Status outdated') {
    return { label: (report.portalCapture ? 'Last captured as ' : 'Last reported ') + report.status.toLowerCase(), report, stale: true };
  }
  return { label: assessment, report, confirmed: true };
}
