import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { demoListings } from './demo.js';
import { assemble, propertyKey } from './model.js';
import { catalog, loadFeeds, refreshFeeds } from './sources.js';
import { notificationSettings } from '../public/notifications.js';
import { portalBatches, portalFileLimit } from '../public/portal-import.js';
import { nextDigest, sendDigest } from './digests.js';

const files = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/notifications.js', ['notifications.js', 'text/javascript; charset=utf-8']],
  ['/digest-template.js', ['digest-template.js', 'text/javascript; charset=utf-8']],
  ['/source-status.js', ['source-status.js', 'text/javascript; charset=utf-8']],
  ['/listing-format.js', ['listing-format.js', 'text/javascript; charset=utf-8']],
  ['/matching.js', ['matching.js', 'text/javascript; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
  ['/montclair-illustration.webp', ['montclair-illustration.webp', 'image/webp']]
]);

const defaultState = () => ({
  listings: [], health: [], profiles: [], seen: {}, saved: [], lastVisit: null, lastRefresh: null
});

async function persist(path, value) {
  await mkdir(dirname(path), { recursive: true });
  const temp = path + '.' + randomUUID();
  try {
    await writeFile(temp, JSON.stringify(value), { mode: 0o600 });
    await rename(temp, path);
  } finally {
    await rm(temp, { force: true });
  }
}

function validateProfile(input) {
  const { name, query, frequency, previewFrequency } = input ?? {};
  if (typeof name !== 'string' || !name.trim() || name.length > 80 || !query || typeof query !== 'object') {
    throw new Error('Enter a search name of up to 80 characters.');
  }
  const result = {};
  for (const field of ['intent', 'neighborhood', 'propertyType', 'availableBy']) {
    if (query[field] == null || query[field] === '') continue;
    if (typeof query[field] !== 'string' || query[field].length > 80) throw new Error('Invalid ' + field);
    result[field] = query[field];
  }
  if (result.intent && !['buy', 'rent'].includes(result.intent)) throw new Error('Invalid search type');
  if (result.availableBy && !/^\d{4}-\d{2}-\d{2}$/.test(result.availableBy)) throw new Error('Invalid date');
  for (const field of ['minPrice', 'maxPrice', 'beds', 'baths']) {
    if (query[field] == null) continue;
    if (!Number.isFinite(query[field]) || query[field] < 0) throw new Error('Enter a valid ' + field);
    result[field] = query[field];
  }
  if (result.minPrice > result.maxPrice) throw new Error('Minimum price must be within the price range.');
  result.pets = query.pets === true;
  result.parking = query.parking === true;
  if ([frequency, previewFrequency].some(value => value && !['daily', 'twice-weekly'].includes(value))) {
    throw new Error('Digest delivery is unavailable for this search.');
  }
  return { name: name.trim(), query: result, frequency: frequency || null, previewFrequency: previewFrequency || null };
}

function json(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(value));
}

async function body(req, limit = 15000) {
  if (req.headers['content-type'] !== 'application/json') throw new Error('Expected JSON');
  let text = '';
  req.setEncoding('utf8');
  for await (const chunk of req) {
    text += chunk;
    if (text.length > limit) throw new Error('Request too large');
  }
  return JSON.parse(text);
}

export async function createApp({ mode = 'demo', dataPath, feeds = [], email, now = () => new Date().toISOString(),
  request = fetch } = {}) {
  if (!['live', 'demo'].includes(mode)) throw new Error('MODE must be live or demo');
  const path = dataPath ?? resolve('data', mode + '.json');
  let state;
  try {
    state = JSON.parse(await readFile(path, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    state = defaultState();
    if (mode === 'demo') state.listings = demoListings(now());
  }
  const emailEnabled = mode === 'live' && Boolean(email?.key && email?.from && email?.to);
  let queue = Promise.resolve();
  let activeRefresh;
  const serialized = operation => {
    const next = queue.then(operation);
    queue = next.catch(() => {});
    return next;
  };
  const commit = async mutate => {
    const next = structuredClone(state);
    await mutate(next);
    await persist(path, next);
    state = next;
  };
  const snapshot = () => ({
    ...state, mode, emailEnabled, catalog,
    profiles: state.profiles.map(({ pendingDigest, ...profile }) => ({
      ...profile, deliveryPending: Boolean(pendingDigest)
    }))
  });

  function refresh() {
    if (mode === 'demo') return Promise.resolve(snapshot());
    if (activeRefresh) return activeRefresh;
    activeRefresh = (async () => {
      const results = await refreshFeeds(feeds, now(), request);
      await serialized(async () => {
        const time = now();
        await commit(next => {
          const auctionSource = results.find(source => source.format === 'sheriff-sales');
          if (auctionSource?.rows) next.auctions = auctionSource.rows;
          next.listings = assemble(next.listings, results.filter(source => source.rows && source !== auctionSource), time);
          next.lastRefresh = time;
          const imported = next.health.filter(source => source.format === 'portal-capture');
          next.health = results.map(({ id, name, url, format, health, checkedAt, attemptedAt, rows, browserRendered }) => {
            const previous = next.health.find(source => source.id === id);
            if (format === 'sheriff-sales' && !rows && previous?.checkedAt) {
              return { ...previous, health: 'Saved snapshot', attemptedAt };
            }
            return { id, name, url, format, health, checkedAt, attemptedAt, count: rows?.length, browserRendered };
          }).concat(imported);
        });
        if (!emailEnabled) return;
        for (const profile of state.profiles) {
          const digest = nextDigest(profile, state.listings, time);
          if (!digest) continue;
          if (!profile.pendingDigest) await commit(next => {
            next.profiles.find(row => row.id === profile.id).pendingDigest = digest;
          });
          // Resend retains idempotency keys for 24 hours. Leave older uncertain deliveries for review.
          if (Date.parse(time) - Date.parse(digest.through) >= 86400000) continue;
          try {
            await sendDigest(digest, email, request);
          } catch (error) {
            console.warn('Digest delivery could not be confirmed:', error.message);
            continue;
          }
          await commit(next => {
            const row = next.profiles.find(item => item.id === profile.id);
            row.lastDigest = digest.through;
            delete row.pendingDigest;
          });
        }
      });
      return snapshot();
    })().finally(() => { activeRefresh = null; });
    return activeRefresh;
  }

  const server = createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' https:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    const route = req.url?.split('?')[0];
    try {
      if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host ?? '')) {
        return json(res, 403, { error: 'Open the dashboard on localhost.' });
      }
      if (req.method === 'GET' && files.has(route)) {
        const [file, type] = files.get(route);
        const bytes = await readFile(new URL('../public/' + file, import.meta.url));
        res.writeHead(200, { 'Content-Type': type });
        return res.end(bytes);
      }
      if (req.method === 'GET' && route === '/api/state') return json(res, 200, snapshot());
      if (req.method !== 'POST') return json(res, 404, { error: 'Page unavailable' });
      if (req.headers.origin && req.headers.origin !== 'http://' + req.headers.host) {
        return json(res, 403, { error: 'Open the dashboard on localhost.' });
      }
      let input;
      try { input = await body(req, route === '/api/portal-import' ? portalFileLimit * 2 : 15000); }
      catch { return json(res, 400, { error: 'Invalid request' }); }
      if (route === '/api/refresh') return json(res, 200, await refresh());
      if (route === '/api/portal-import' && mode === 'live') {
        let batches;
        try { batches = portalBatches(input?.file, now(), propertyKey); }
        catch (error) { return json(res, 400, { error: error.message }); }
        await serialized(() => commit(next => {
          for (const batch of batches) {
            next.listings = assemble(next.listings, [batch], batch.checkedAt);
            const { rows, ...health } = batch;
            next.health = next.health.filter(source => source.id !== batch.id).concat({ ...health, count: rows.length });
          }
        }));
        return json(res, 200, { count: batches.reduce((total, batch) => total + batch.rows.length, 0) });
      }
      if (route !== '/api/preferences') return json(res, 404, { error: 'Page unavailable' });
      const result = await serialized(async () => {
        if (input?.action === 'visit') {
          const previous = state.lastVisit;
          await commit(next => { next.lastVisit = now(); });
          return { previous };
        }
        if (['seen', 'save'].includes(input?.action)) {
          if (!state.listings.some(row => row.id === input.id)) throw new Error('Listing unavailable');
          await commit(next => {
            if (input.action === 'seen') next.seen[input.id] = now();
            else next.saved = next.saved.includes(input.id)
              ? next.saved.filter(id => id !== input.id) : [...next.saved, input.id];
          });
        } else if (input?.action === 'remove-profile') {
          await commit(next => { next.profiles = next.profiles.filter(row => row.id !== input.id); });
        } else if (input?.action === 'profile') {
          const profile = validateProfile(input.profile);
          const current = state.profiles.find(row => row.id === input.id);
          if (input.id && !current) throw new Error('Search unavailable');
          if (!Object.hasOwn(input.profile, 'frequency')) profile.frequency = current?.frequency ?? null;
          if (!Object.hasOwn(input.profile, 'previewFrequency')) profile.previewFrequency = current?.previewFrequency ?? null;
          if (!emailEnabled && profile.frequency && profile.frequency !== current?.frequency) {
            throw new Error('Digest delivery is unavailable for this search.');
          }
          const requested = input.profile.notifications ?? {
            daily: Boolean(current?.notifications?.daily), newMatch: Boolean(current?.notifications?.newMatch)
          };
          profile.notifications = notificationSettings(current, profile.query, requested, now());
          await commit(next => {
            if (!current) {
              next.profiles.push({ ...profile, id: randomUUID() });
              return;
            }
            const target = next.profiles.find(row => row.id === current.id);
            Object.assign(target, profile);
            // Keep an unresolved delivery while the search remains subscribed.
            if (!profile.frequency) delete target.pendingDigest;
          });
        } else {
          throw new Error('Unknown action');
        }
        return snapshot();
      }).catch(error => ({ error: error.message }));
      return json(res, result.error ? 400 : 200, result);
    } catch (error) {
      console.error(error);
      return json(res, 500, { error: 'The dashboard could not complete this request.' });
    }
  });
  return { server, refresh };
}

async function start() {
  const mode = process.env.MODE || 'demo';
  const feeds = mode === 'live' ? await loadFeeds(process.env.FEEDS_FILE) : [];
  const email = { key: process.env.RESEND_API_KEY, from: process.env.DIGEST_FROM, to: process.env.DIGEST_TO };
  const { server, refresh } = await createApp({ mode, feeds, email });
  server.listen(Number(process.env.PORT || 3000), '127.0.0.1', () => {
    console.log('Montclair Property Finder · http://127.0.0.1:' + server.address().port);
  });
  if (mode === 'live') {
    const run = () => refresh().catch(error => console.error('Refresh failed:', error.message));
    run();
    setInterval(run, 12 * 60 * 60 * 1000).unref();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await start();
}
