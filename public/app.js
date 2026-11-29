import { hasFreshStatusCheck, hasPriceDisagreement, statusPresentation } from '/source-status.js';
import { searchNotifications } from '/notifications.js';
import { listingAddress as address, listingFacts, listingPrice, listingReference, listingType } from '/listing-format.js';
import { digestTemplate } from '/digest-template.js';
import { listingFromLiveSources, matches } from '/matching.js';

const $ = selector => document.querySelector(selector);
const search = $('#search');
const picker = $('#profile-picker');
const profileForm = $('#profile-form');
let state;
let query = {};
let view = 'all';
let previousVisit;
let openListing;
let noticeError = '';
let refreshing = false;
let liveReady = false;
let pendingLiveCheck = false;
let lastRequest = Date.now();
const notificationReadKey = 'montclair-notifications-read-v1';
const refreshInterval = 15 * 60 * 1000;
const notificationsButton = $('#notifications-button');
const notificationsDialog = $('#notifications-dialog');

function readNotifications() {
  try {
    return new Set(JSON.parse(localStorage.getItem(notificationReadKey) ?? '[]'));
  } catch {
    return new Set();
  }
}

const escape = value => String(value ?? '').replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const calendar = new Intl.DateTimeFormat('en-US', {
  month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/New_York'
});
const date = value => {
  const time = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(value) ? value + 'T12:00:00Z' : value);
  return Number.isFinite(time) ? calendar.format(time) : '—';
};
const numeric = ['minPrice', 'maxPrice', 'beds', 'baths'];
const checkboxes = ['pets', 'parking'];

async function api(path, input) {
  const res = await fetch('/api/' + path, input == null ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input)
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? 'Could not complete the request.');
  return data;
}

function readQuery() {
  const values = Object.fromEntries(new FormData(search));
  for (const field of numeric) values[field] = values[field] === '' ? null : Number(values[field]);
  for (const field of checkboxes) values[field] = values[field] === 'on';
  for (const field of ['neighborhood', 'propertyType']) values[field] = values[field].trim();
  search.elements.maxPrice.setCustomValidity(values.minPrice > values.maxPrice && values.maxPrice != null
    ? 'Maximum price must be at least the minimum price.' : '');
  return search.reportValidity() ? values : null;
}

function restoreSearch(value) {
  query = value ?? {};
  for (const field of ['intent', 'neighborhood', 'propertyType', 'availableBy', ...numeric]) {
    search.elements[field].value = query[field] ?? '';
  }
  for (const field of checkboxes) search.elements[field].checked = query[field] === true;
  search.elements.maxPrice.setCustomValidity('');
}

function renderProfiles(id = picker.value) {
  picker.replaceChildren(new Option('New search', ''), ...state.profiles.map(row => new Option(row.name, row.id)));
  picker.value = state.profiles.some(row => row.id === id) ? id : '';
}

const sourceClock = new Intl.DateTimeFormat('en-US', {
  month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit',
  timeZone: 'America/New_York', timeZoneName: 'short'
});
const checkTime = value => {
  const time = Date.parse(value);
  return Number.isFinite(time) ? sourceClock.format(time) : 'Check time unavailable';
};

function renderNotice() {
  const connected = state.health.filter(source => source.health === 'Connected').length;
  const fallbacks = state.health.filter(source => source.health === 'Saved snapshot').length;
  const imported = state.health.filter(source => source.health === 'Imported snapshot').length;
  const failure = state.health.length - connected - fallbacks - imported;
  $('#notice').textContent = noticeError || (state.mode === 'demo'
    ? 'Demo data · Listing details and status reports are examples.'
    : state.health.length
      ? connected + ' of ' + (state.health.length - imported) + ' live sources refreshed'
        + (imported ? ' · ' + imported + (imported === 1 ? ' imported snapshot' : ' imported snapshots') : '')
        + (fallbacks ? ' · Saved data shown for ' + fallbacks : '')
        + (failure ? ' · ' + failure + ' could not refresh' : '')
        + (state.lastRefresh ? ' · Latest check ' + date(state.lastRefresh) : '')
      : 'Live mode · No listing feeds configured.');
  $('#refresh').hidden = state.mode === 'demo';
  $('button[data-filter="live"]').hidden = state.mode === 'demo';
  $('#search-listings').textContent = state.mode === 'live' ? 'Search live' : 'Apply filters';
}

function notificationItem(entry, unread = false) {
  return `<div class="notification">
    <h3>${entry.type === 'daily' ? 'Daily digest' : 'New match'} · ${escape(entry.search)}</h3>
    <p class="muted">${date(entry.date)}${unread ? ' · <span class="unread">Unread</span>' : ''}</p>
    <ul>${entry.rows.map(row => {
      const url = row.sources.find(source => source.url)?.url;
      const title = escape(address(row));
      const reference = listingReference(row);
      return `<li>${url ? `<a href="${escape(url)}" target="_blank" rel="noopener noreferrer">${title}</a>`
        : title} · ${listingPrice(row.price, row.intent, row.priceKind)}${reference ? ' · ' + reference : ''}</li>`;
    }).join('')}</ul>
  </div>`;
}

function renderNotifications() {
  const entries = searchNotifications(state.profiles, state.listings, new Date().toISOString());
  const enabled = state.profiles.some(profile => profile.notifications?.daily || profile.notifications?.newMatch);
  const empty = enabled ? 'No matching listings have been discovered since you enabled notifications.'
    : 'Use Save search to turn on a daily digest or alerts for new matches.';
  const read = readNotifications();
  const unread = entries.filter(entry => !read.has(entry.id)).length;
  notificationsButton.textContent = unread ? 'Notifications (' + unread + ')' : 'Notifications';
  $('#notifications-read').hidden = !unread;
  $('#notifications-content').innerHTML = entries.length ? '<ul>'
    + entries.map(entry => '<li>' + notificationItem(entry, !read.has(entry.id)) + '</li>').join('')
    + '</ul>' : '<p>' + empty + '</p>';
  return entries;
}

function statusNote({ report, confirmed, stale }) {
  if (!report) return '';
  const attribution = confirmed ? 'Confirmed by independent sources' : report.name;
  const checked = checkTime(report.checkedAt);
  return [attribution, report.checkedAt ? (report.portalCapture ? 'Captured ' : stale ? 'Last checked ' : 'Checked ') + checked : null]
    .filter(Boolean).join(' · ');
}

function renderAuctions() {
  const panel = $('#auction-notices');
  const source = state.health.find(item => item.format === 'sheriff-sales');
  panel.hidden = !source || query.intent === 'rent' || view !== 'all';
  if (panel.hidden) return;
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York',
    year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const rows = (state.auctions ?? []).filter(row => row.saleDate >= today);
  const count = rows.length ? ' (' + rows.length + ')' : '';
  const note = source.health === 'Connected' ? 'Checked ' + checkTime(source.checkedAt)
    : source.checkedAt ? 'Saved results from ' + checkTime(source.checkedAt) : 'Live check unavailable';
  panel.innerHTML = '<summary>Essex County auction notices' + count + '</summary>'
    + '<p class="muted">' + escape(note) + ' · Check the Sheriff’s calendar for postponements and cancellations.</p>'
    + (rows.length ? '<ul>' + rows.map(row => '<li>' + sourceLink(address(row), row.url)
        + ' · ' + date(row.saleDate) + '</li>').join('') + '</ul>'
      : source.health === 'Connected' ? '<p>No upcoming Montclair auctions were posted at the last check.</p>' : '')
    + '<p>' + sourceLink('Open the Sheriff’s sale calendar', source.url) + '</p>';
}

function liveSourceChecks() {
  return new Map(state.health.filter(source => source.health === 'Connected')
    .map(source => [source.id, source.checkedAt]));
}

function renderListings() {
  if (!state) return;
  renderNotifications();
  renderAuctions();
  if (view === 'live' && !liveReady) {
    $('#count').textContent = '';
    $('#listings').textContent = refreshing ? 'Checking live sources…' : 'No live results are available. Try checking again.';
    return;
  }
  const checks = view === 'live' ? liveSourceChecks() : null;
  const listings = checks ? state.listings.map(row => listingFromLiveSources(row, checks)).filter(Boolean) : state.listings;
  let rows = listings.filter(row => view === 'saved'
    ? state.saved.includes(row.id)
    : matches(row, query));
  if (view === 'new' && previousVisit) rows = rows.filter(row => row.firstSeen > previousVisit);
  rows.sort($('#sort').value === 'price'
    ? (left, right) => (left.price ?? Infinity) - (right.price ?? Infinity) || right.firstSeen.localeCompare(left.firstSeen)
    : (left, right) => right.firstSeen.localeCompare(left.firstSeen));
  $('#count').textContent = rows.length + (view === 'live' ? ' live' : '') + (rows.length === 1 ? ' listing' : ' listings');
  $('#listings').innerHTML = rows.map(row => {
    const seen = state.seen[row.id];
    const saved = state.saved.includes(row.id);
    const facts = listingFacts(row);
    const type = listingType(row.propertyType);
    const reference = listingReference(row);
    const status = statusPresentation(row.sources);
    const note = statusNote(status);
    const latest = row.changes.at(-1);
    return `<article class="listing">
      ${row.photo ? `<img class="listing-photo" src="${escape(row.photo)}" alt="" loading="lazy">` : ''}
      <div class="listing-copy">
        <div class="listing-meta"><span>${escape(row.neighborhood ?? 'Montclair')}${type ? ' · ' + escape(type) : ''}</span>
          <span class="pill ${status.conflict ? 'conflict' : ''}">${escape(status.label)}</span></div>
        <h3><button class="address" data-open="${escape(row.id)}">${escape(address(row))}</button></h3>
        <div class="price">${listingPrice(row.price, row.intent, row.priceKind)}</div>
        ${facts ? `<p class="facts">${facts}</p>` : ''}
        ${note ? `<p class="facts muted">${escape(note)}</p>` : ''}
        ${reference ? `<p class="facts">${reference}</p>` : ''}
        ${latest ? `<p class="change">${escape(latest.type)} · ${date(latest.date)}</p>` : ''}
        <footer><span>${row.available ? row.sources.length + (row.sources.length === 1 ? ' source' : ' sources') : 'No current source reports'} · ${seen ? 'Viewed' : 'Unviewed'}</span>
          <button class="quiet small" data-save="${escape(row.id)}" aria-pressed="${saved}">${saved ? 'Saved' : 'Save listing'}</button>
        </footer>
      </div></article>`;
  }).join('') || '<p class="empty">' + (view === 'saved' ? 'Save a listing to keep track of it here.'
    : view === 'new' ? 'No new matches since your last visit.'
      : view === 'live' ? 'No responding live sources reported listings matching these filters.'
        : 'No listings match these filters.') + '</p>';
}

function renderDetails(row) {
  $('#details-title').textContent = address(row);
  const facts = listingFacts(row);
  const status = statusPresentation(row.sources);
  const note = statusNote(status);
  const data = [
    ['Property type', listingType(row.propertyType)], ['Listing reference', listingReference(row)],
    ['Neighborhood', row.neighborhood], ['Nearest station', row.station],
    ['Approximate train time to NYC', row.commuteMinutes == null ? null : row.commuteMinutes + ' minutes'],
    ['School zone', row.schoolZone], ['Tax assessment', row.assessment == null ? null : listingPrice(row.assessment)],
    ['Block / lot', [row.block, row.lot].filter(Boolean).join(' / ')], ['Pet policy', row.petPolicy],
    ['Parking', row.parking == null ? null : row.parking ? 'Available' : 'Unavailable'], ['Move-in availability', row.availabilityLabel ?? (row.availableBy ? date(row.availableBy) : null)],
    ['Price basis', row.priceKind === 'starting-total' ? 'Property manager’s advertised starting total' : null]
  ].filter(([, value]) => value);
  const reports = row.sources.map(report => `<li><strong>${report.url
    ? `<a href="${escape(report.url)}" target="_blank" rel="noopener noreferrer">${escape(report.name)}</a>`
    : escape(report.name)}</strong>
    <span>${escape(report.status ?? 'Status unavailable')} · ${report.reportedAt ? 'Reported ' + date(report.reportedAt) + ' · ' : ''}${report.portalCapture ? 'Captured' : 'Checked'} ${checkTime(report.checkedAt)}${hasFreshStatusCheck(report.checkedAt) ? '' : ' · Outside 48-hour window'}</span>
    ${Number.isFinite(report.price) ? `<span>Advertised ${escape(listingPrice(report.price, row.intent, report.priceKind))}</span>` : ''}
    ${report.evidenceUrl ? `<span>${sourceLink('Page used for scheduled check', report.evidenceUrl)}</span>` : ''}
    <span>Underlying feed: ${escape(report.origin)}${{
      'Unavailable': ' · Live check unavailable', 'Saved snapshot': ' · Live check unavailable',
      'Imported snapshot': ' · Imported snapshot'
    }[state.health.find(source => source.id === report.id)?.health] ?? ''}</span></li>`).join('');
  const verifyUrl = 'https://www.google.com/search?q=' + encodeURIComponent(address(row) + ' Montclair NJ listing');
  $('#details-content').innerHTML = `
    <p><strong>${listingPrice(row.price, row.intent, row.priceKind)}</strong> · ${escape(status.label)}</p>
    ${note ? `<p class="muted">${escape(note)}</p>` : ''}
    ${facts ? `<p class="facts">${facts}</p>` : ''}
    <p class="muted">First seen ${date(row.firstSeen)} · Last checked ${date(row.lastChecked)}</p>
    ${data.length ? `<dl>${data.map(([label, value]) => `<dt>${label}</dt><dd>${escape(value)}</dd>`).join('')}</dl>` : ''}
    <h3>Source reports</h3>
    ${hasPriceDisagreement(row.sources) ? '<p class="muted">Sources checked in the past 48 hours report different prices.</p>' : ''}
    <ul class="report-list">${reports || '<li>No current source reports.</li>'}</ul>
    <p class="muted"><a href="${escape(verifyUrl)}" target="_blank" rel="noopener noreferrer">Search this address on the web</a></p>
    <h3>Change history</h3>
    <ul class="report-list">${row.changes.toReversed().map(change => `<li><strong>${escape(change.type)}</strong>
      <span>${escape(typeof change.from === 'number' ? listingPrice(change.from, row.intent) : change.from)} to ${escape(typeof change.to === 'number' ? listingPrice(change.to, row.intent) : change.to)}</span>
      <span>${date(change.date)} · ${escape(change.source)}</span></li>`).join('') || '<li>No recorded changes.</li>'}</ul>`;
}

function sourceLink(name, url) {
  return url ? `<a href="${escape(url)}" target="_blank" rel="noopener noreferrer">${escape(name)}</a>` : escape(name);
}

function renderSources() {
  $('#portal-import').hidden = state.mode !== 'live';
  const names = new Set(state.health.map(source => source.name));
  const exclusive = new Map();
  for (const listing of state.listings) {
    if (!matches(listing, {}) || listing.sources.length !== 1) continue;
    const id = listing.sources[0].id;
    const counts = exclusive.get(id) ?? { buy: 0, rent: 0 };
    counts[listing.intent]++;
    exclusive.set(id, counts);
  }
  const checks = state.health.map(source => {
    const isAuction = source.format === 'sheriff-sales';
    const noun = isAuction ? 'auction notice' : 'listing';
    const count = source.count + ' ' + noun + (source.count === 1 ? '' : 's');
    let status = 'Live check unavailable · ' + checkTime(source.attemptedAt ?? source.checkedAt);
    if (source.health === 'Connected') {
      status = (source.count ? count : 'Checked successfully · ' + count) + ' · ' + checkTime(source.checkedAt);
      if (source.browserRendered) status += ' · Browser rendered';
      if (source.reusedLiveCheck) status += ' · Recent check reused';
    } else if (source.health === 'Saved snapshot') {
      status = (source.browserRendered ? 'Cloudflare capture · ' + count : 'Showing ' + count)
        + ' from ' + checkTime(source.checkedAt) + ' · Live check unavailable';
    } else if (source.health === 'Imported snapshot') {
      const total = source.saleCount == null ? count : `${source.saleCount} for sale · ${source.rentalCount} for rent`;
      status = total + (source.scheduled ? ' · Latest portal observation ' : ' · Captured ')
        + checkTime(source.observedAt ?? source.checkedAt);
    }
    const contribution = exclusive.get(source.id);
    const unique = !isAuction && source.count > 0
      ? ' · Only here: ' + (contribution?.buy ?? 0) + ' for sale, ' + (contribution?.rent ?? 0) + ' for rent' : '';
    return `<dt>${sourceLink(source.name, source.url)}</dt><dd>${escape(status + unique)}</dd>`;
  }).join('');
  const references = state.catalog.filter(([name]) => !names.has(name));
  const links = references.filter(([, , url, searches]) => url || searches).map(([name, description, url, searches]) =>
    `<dt>${sourceLink(name, url)}</dt><dd>${searches
      ? Object.entries(searches).map(([label, searchUrl]) => sourceLink(label, searchUrl)).join(' · ')
      : escape(description)}</dd>`).join('');
  const access = references.filter(([, , url, searches]) => !url && !searches).map(([name, description]) =>
    `<dt>${escape(name)}</dt><dd>${escape(description)}</dd>`).join('');
  $('#sources-content').innerHTML = '<p class="muted">A reported status shows what a source says and when it was checked. Confirmation requires two independent sources checked within 48 hours. Reports from the same feed count once.</p>'
    + '<h3>Sources feeding the dashboard</h3>'
    + (checks ? '<dl>' + checks + '</dl><p class="muted">“Only here” counts dashboard records with one reporting source. Listings are matched by address and unit. Scheduled portal observations expire after 48 hours. Zero results apply to the individual source.</p>'
      : '<p class="muted">No automated checks have run here yet.</p>')
    + '<h3>Browse listings and public records</h3><dl>' + links + '</dl>'
    + (access ? '<h3>Access or setup needed</h3><dl>' + access + '</dl>' : '');
}

$('#portal-import').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const result = $('#portal-import-result');
  const file = form.elements.file.files[0];
  if (!file) return;
  if (file.size > 300000) {
    result.textContent = 'Choose a file under 300 KB.';
    return;
  }
  const submit = form.querySelector('button');
  submit.disabled = true;
  result.textContent = 'Importing listings…';
  try {
    const { count } = await api('portal-import', { file: await file.text() });
    result.textContent = count + (count === 1 ? ' portal record imported.' : ' portal records imported.');
    form.reset();
    try {
      state = await api('state');
      renderSources();
      renderNotice();
      renderListings();
    } catch {
      result.textContent += ' Refresh the dashboard to see the updated listings.';
    }
  } catch (error) {
    result.textContent = error.message;
  } finally {
    submit.disabled = false;
  }
});

function updateNotice(error) {
  noticeError = error?.message ?? '';
  renderNotice();
}

function selectView(next) {
  view = next;
  for (const button of document.querySelectorAll('.tabs button')) {
    button.setAttribute('aria-pressed', String(button.dataset.filter === view));
  }
}

search.addEventListener('input', () => search.elements.maxPrice.setCustomValidity(''));
search.addEventListener('submit', event => {
  event.preventDefault();
  const values = readQuery();
  if (values) {
    query = values;
    if (state?.mode === 'live') {
      selectView('live');
      refreshListings(true);
    } else renderListings();
  }
});
picker.addEventListener('change', () => {
  restoreSearch(state.profiles.find(row => row.id === picker.value)?.query);
  if (view === 'live') refreshListings(true);
  else renderListings();
});
$('#sort').addEventListener('change', renderListings);
document.querySelector('.tabs').addEventListener('click', event => {
  if (!event.target.dataset.filter) return;
  selectView(event.target.dataset.filter);
  if (view === 'live') refreshListings(true);
  else renderListings();
});

$('#listings').addEventListener('click', async event => {
  const { open, save } = event.target.dataset;
  if (!open && !save) return;
  event.target.disabled = true;
  try {
    if (open) {
      openListing = open;
      const row = state.listings.find(row => row.id === open);
      const displayed = view === 'live' && row ? listingFromLiveSources(row, liveSourceChecks()) : row;
      if (!displayed) return;
      renderDetails(displayed);
      $('#details-dialog').showModal();
      state = await api('preferences', { action: 'seen', id: open });
    } else {
      state = await api('preferences', { action: 'save', id: save });
    }
    renderListings();
    if (save) [...document.querySelectorAll('[data-save]')].find(button => button.dataset.save === save)?.focus();
  } catch (error) {
    updateNotice(error);
  } finally {
    event.target.disabled = false;
  }
});

$('#details-dialog').addEventListener('close', () => {
  [...document.querySelectorAll('[data-open]')].find(button => button.dataset.open === openListing)?.focus();
});
const deliveryPreviews = [
  { button: $('#preview-email'), panel: $('#email-example'), type: 'email' },
  { button: $('#preview-alerts'), panel: $('#alerts-example'), type: 'alerts' }
];

function closeDeliveryPreviews() {
  for (const { panel, button } of deliveryPreviews) {
    panel.hidden = true;
    button.setAttribute('aria-expanded', 'false');
  }
}

function renderDeliveryPreview({ type, panel }) {
  const values = readQuery();
  if (!values) return false;
  const rows = state.listings.filter(row => matches(row, values))
    .toSorted((a, b) => b.firstSeen.localeCompare(a.firstSeen)).slice(0, 3);
  const name = profileForm.elements.name.value.trim() || 'Montclair listings';
  const cadence = profileForm.elements.frequency.value || 'daily';
  if (type === 'email') {
    const example = digestTemplate(name, rows, cadence);
    panel.innerHTML = `<p class="muted">Example email · Up to three current matches</p>
      <p class="email-message-header"><strong>Subject</strong> · ${escape(example.subject)}</p>${example.html}`;
  } else if (rows.length) {
    const sample = { search: name, date: new Date().toISOString() };
    panel.innerHTML = '<p class="muted">Example notifications</p>'
      + notificationItem({ ...sample, type: 'match', rows: rows.slice(0, 1) }, true)
      + notificationItem({ ...sample, type: 'daily', rows }, true);
  } else {
    panel.textContent = 'No current listings match these filters. Try broadening your search to preview an alert.';
  }
  return true;
}

for (const preview of deliveryPreviews) {
  preview.button.addEventListener('click', () => {
    const opening = preview.panel.hidden;
    closeDeliveryPreviews();
    if (opening && renderDeliveryPreview(preview)) {
      preview.panel.hidden = false;
      preview.button.setAttribute('aria-expanded', 'true');
    }
  });
}
profileForm.elements.frequency.addEventListener('change', () => {
  const preview = deliveryPreviews[0];
  if (!preview.panel.hidden) renderDeliveryPreview(preview);
});
profileForm.elements.name.addEventListener('change', () => {
  const preview = deliveryPreviews.find(item => !item.panel.hidden);
  if (preview) renderDeliveryPreview(preview);
});

$('#save-search').addEventListener('click', () => {
  if (!state || !readQuery()) return;
  const row = state.profiles.find(item => item.id === picker.value);
  profileForm.elements.name.value = row?.name ?? '';
  profileForm.elements.notifyDaily.checked = Boolean(row?.notifications?.daily);
  profileForm.elements.notifyNewMatch.checked = Boolean(row?.notifications?.newMatch);
  profileForm.elements.frequency.value = (state.emailEnabled ? row?.frequency : row?.previewFrequency) ?? '';
  profileForm.elements.frequency.disabled = false;
  $('#email-delivery-status').textContent = state.emailEnabled ? 'Available' : 'Demo mode';
  $('#email-delivery-status').classList.toggle('available', state.emailEnabled);
  $('#email-note').textContent = state.emailEnabled
    ? row?.deliveryPending
      ? 'A previous delivery is awaiting confirmation. Check the email provider before turning this digest off and back on.'
      : 'Delivery goes to the address configured for this instance.'
    : 'Save a demo cadence and preview a digest. No emails are sent.';
  $('#search-feedback').textContent = '';
  closeDeliveryPreviews();
  $('#profile-error').textContent = '';
  $('#remove-profile').hidden = !row;
  $('#profile-dialog').showModal();
});
profileForm.addEventListener('submit', async event => {
  event.preventDefault();
  const values = readQuery();
  if (!values) return;
  const id = picker.value;
  const cadence = profileForm.elements.frequency.value;
  const button = event.submitter;
  button.disabled = true;
  try {
    const prior = new Set(state.profiles.map(item => item.id));
    state = await api('preferences', { action: 'profile', id,
      profile: {
        name: profileForm.elements.name.value, query: values,
        frequency: state.emailEnabled ? cadence : undefined,
        previewFrequency: state.emailEnabled ? undefined : cadence,
        notifications: { daily: profileForm.elements.notifyDaily.checked,
          newMatch: profileForm.elements.notifyNewMatch.checked }
      } });
    renderProfiles(id || state.profiles.find(item => !prior.has(item.id))?.id);
    query = values;
    renderListings();
    const label = cadence === 'daily' ? 'Daily' : 'Twice-weekly';
    $('#search-feedback').textContent = !cadence ? 'Search saved.' : state.emailEnabled
      ? label + ' email digest enabled.' : label + ' email demo saved. No emails will be sent.';
    $('#profile-dialog').close();
  } catch (error) {
    $('#profile-error').textContent = error.message;
  } finally {
    button.disabled = false;
  }
});
$('#remove-profile').addEventListener('click', async event => {
  event.target.disabled = true;
  try {
    state = await api('preferences', { action: 'remove-profile', id: picker.value });
    renderProfiles('');
    restoreSearch();
    renderListings();
    $('#profile-dialog').close();
  } catch (error) {
    $('#profile-error').textContent = error.message;
  } finally {
    event.target.disabled = false;
  }
});
$('#sources-button').addEventListener('click', () => {
  if (!state) return;
  renderSources();
  $('#sources-dialog').showModal();
});
notificationsButton.addEventListener('click', () => {
  if (!state) return;
  renderNotifications();
  notificationsDialog.showModal();
});
$('#notifications-read').addEventListener('click', () => {
  const entries = searchNotifications(state.profiles, state.listings, new Date().toISOString());
  const read = readNotifications();
  for (const entry of entries) read.add(entry.id);
  localStorage.setItem(notificationReadKey, JSON.stringify([...read].slice(-5000)));
  renderNotifications();
  $('button[aria-label="Close notifications"]').focus();
});

async function refreshListings(force = false) {
  if (state?.mode !== 'live') return;
  if (refreshing) {
    pendingLiveCheck ||= force;
    return;
  }
  refreshing = true;
  if (force) liveReady = false;
  lastRequest = Date.now();
  const button = $('#refresh');
  button.disabled = true;
  button.textContent = 'Refreshing…';
  if (view === 'live' && force) renderListings();
  try {
    state = await (force ? api('refresh', {}) : api('state'));
    if (force) liveReady = true;
    updateNotice();
  } catch (error) {
    updateNotice(error);
  } finally {
    button.textContent = 'Check live sources';
    button.disabled = false;
    refreshing = false;
  }
  if (pendingLiveCheck) {
    pendingLiveCheck = false;
    return refreshListings(true);
  }
  renderListings();
}

function refreshActiveSearches() {
  if (document.visibilityState !== 'visible') return;
  if (!state?.profiles.some(profile => profile.notifications?.daily || profile.notifications?.newMatch)) return;
  if (Date.now() - lastRequest >= refreshInterval) refreshListings();
}
$('#refresh').addEventListener('click', () => refreshListings(true));
document.addEventListener('visibilitychange', refreshActiveSearches);
setInterval(refreshActiveSearches, refreshInterval);
for (const button of document.querySelectorAll('[data-close]')) {
  button.addEventListener('click', () => button.closest('dialog').close());
}

try {
  state = await api('state');
  previousVisit = state.lastVisit;
  renderProfiles();
  renderListings();
  renderNotice();
  const visit = await api('preferences', { action: 'visit' });
  previousVisit = visit.previous;
  if (view === 'new') renderListings();
} catch (error) {
  $('#notice').textContent = error.message;
}
