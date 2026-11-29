import { matches } from './matching.js';

const easternDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York',
  year: 'numeric', month: '2-digit', day: '2-digit' });

const criteriaKey = query => JSON.stringify(Object.entries(query ?? {}).filter(([, value]) =>
  value != null && value !== '' && value !== false).sort(([a], [b]) => a.localeCompare(b)));

export function notificationSettings(current, query, requested, now) {
  const keep = criteriaKey(current?.query) === criteriaKey(query) ? current?.notifications : null;
  return {
    daily: requested?.daily === true ? keep?.daily ?? now : null,
    newMatch: requested?.newMatch === true ? keep?.newMatch ?? now : null
  };
}

export function searchNotifications(profiles, listings, now) {
  const today = easternDay.format(new Date(now));
  const earliest = new Date(Date.parse(now) - 14 * 86400000).toISOString();
  const recent = listings.filter(row => row.firstSeen >= earliest && row.firstSeen <= now);
  const entries = [];
  for (const profile of profiles) {
    const { daily, newMatch } = profile.notifications ?? {};
    if (!daily && !newMatch) continue;
    const days = new Map();
    for (const row of recent) {
      if (!matches(row, profile.query, Date.parse(now))) continue;
      if (newMatch && row.firstSeen > newMatch) {
        entries.push({ id: JSON.stringify([profile.id, 'match', row.id]),
          type: 'match', search: profile.name, date: row.firstSeen, rows: [row] });
      }
      if (daily && row.firstSeen > daily) {
        const day = easternDay.format(new Date(row.firstSeen));
        if (day === today) continue;
        const entry = days.get(day) ?? {
          id: JSON.stringify([profile.id, 'daily', day]), type: 'daily',
          search: profile.name, date: row.firstSeen, rows: []
        };
        entry.rows.push(row);
        if (row.firstSeen > entry.date) entry.date = row.firstSeen;
        days.set(day, entry);
      }
    }
    entries.push(...days.values());
  }
  return entries.toSorted((a, b) => b.date.localeCompare(a.date));
}
