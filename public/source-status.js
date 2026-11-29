export const statuses = ['Active', 'Coming soon', 'Pending', 'Back on market', 'Sold', 'Rented', 'Off market'];
const confirmationWindow = 48 * 60 * 60 * 1000;

export function hasFreshStatusCheck(checkedAt, asOf = Date.now()) {
  const age = asOf - Date.parse(checkedAt);
  return age >= 0 && age <= confirmationWindow;
}

export function statusOf(sources, asOf = Date.now()) {
  const reported = sources.filter(source => statuses.includes(source.status));
  if (!reported.length) return 'Status unavailable';
  if (new Set(reported.map(source => source.status)).size > 1) return 'Status conflict';
  const fresh = reported.filter(source => hasFreshStatusCheck(source.checkedAt, asOf));
  if (!fresh.length) return 'Status outdated';
  const origins = new Set(fresh.map(source => source.origin?.trim().toLowerCase()).filter(Boolean));
  return origins.size >= 2 ? fresh[0].status : 'Status unconfirmed';
}
