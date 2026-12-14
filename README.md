

## Project origins

The [original build spec](docs/montclair-property-finder-spec.md) is preserved as written. It captures how the project started, before it evolved into the single-user dashboard documented here.
# Montclair Property Finder

A single-user dashboard for tracking places to buy or rent in Montclair, New Jersey. A demo shows what happens when listing sources disagree, prices change, or more than one feed carries the same property. Node.js 22 or newer. No dependencies to install.

```sh
npm start
```

Open [http://127.0.0.1:3000](http://127.0.0.1:3000). Try saving a listing or creating a search with its own filters. The demo has three records, sends no mail, and uses no third-party listing connections.

![Montclair Property Finder demo showing search filters, matching listings, and a Sources disagree badge](docs/images/dashboard-demo.png)

Open the **28 Marion Rd** listing to compare the two sample reports. One source shows **Active** and the other shows **Pending**. The dashboard flags the disagreement and shows both reports and their dates so you can see why the status is uncertain.

The dashboard artwork is a generated editorial illustration that combines the Wellmont Theater and the Manhattan skyline as seen from nearby Eagle Rock Reservation.

## Live mode

Set `MODE=live` and `FEEDS_FILE=./feeds.json` in `.env`. Start with `feeds.example.json` and supply complete, authorized JSON feeds. If a provider has a different schema, translate it upstream or add a connector in `src/sources.js`. The checked-in example endpoints are placeholders. Zillow prohibits automated listing queries under its standard terms. NJMLS offers an IDX feed subject to its agreement. [Zillow terms](https://www.zillow.com/corporate/terms-of-use/) · [NJMLS IDX](https://www.newjerseymls.com/services/internet-data-exchange-idx/)

Set `PUBLIC_MONTCLAIR_SOURCES=1` in live mode to enable the RobSellsNJ sales page (GSMLS) and the public rental listings from Lord Essex, Two South Willow, Rock Properties, and Sterling Properties when you have permission. This preset is used when `FEEDS_FILE` is unset. Two South Willow listings show the leasing site’s advertised starting monthly total. The brokerage can omit unit numbers, so separate records at the same address use their MLS numbers when unit numbers are unavailable.

To enable browser rendering for these sources, set `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_BROWSER_RUN_TOKEN` in the server environment. Use an account-scoped token with **Browser Run → Edit**. The app tries the normal fetch first and uses [Browser Run](https://developers.cloudflare.com/browser-run/quick-actions/content-endpoint/) when a permitted page fails to load or its listing data cannot be read. Explicit access denials, redirects, verification challenges, and rate-limit responses end the check. The Sources panel labels successful browser-rendered checks and keeps the original source attribution.

The JCMLiving Montclair Arms and Montclair Estates connectors share one Browser Run session per refresh. They wait for the availability section to render, read unit numbers, rents and move-in dates from the unit tables, and keep both buildings attributed to the same property manager.

The Essex County Sheriff’s public calendar feeds the **Essex County auction notices** panel. It shows upcoming Montclair and Upper Montclair addresses, scheduled dates and links to the official notices. Auction records are separate from the listing filters and alerts. Follow the official links for changes to the schedule.

### Search live

Submit **Search live** to query the dashboard’s connected providers with the filters you entered. **Live results** shows only records from providers that responded for the current check. A saved or captured portal report cannot supply the price or status used in live results. **All matches** also shows dated captures.

The private hosted site bypasses its ordinary cache for on-demand checks. A direct source check can be reused for 30 seconds. The two JCMLiving properties share a Cloudflare browser session. Their latest successful checks are stored so repeated on-demand searches within two minutes can reuse them. No additional RentCast requests are made.

### Portal imports

In live mode, **Sources → Import portal listings** accepts [Redfin listing CSV exports](https://support.redfin.com/hc/en-us/articles/360016476931-Downloading-Data) and JSON captures of Zillow, Redfin, or Realtor.com listing observations. Imports are grouped by portal and by For sale or For rent. The most recent import for each group replaces that group's previous capture. The dashboard uses the capture date, matches by address and unit, and only shows records exclusive to a portal capture in regular search results for seven days. Portal reports can carry prices and reported statuses but do not count as independent confirmation because they can share the same listing feed.

Use a JSON array of observations with a full Montclair, NJ address including ZIP, an intent, a price and a listing link. Add a status only if the portal explicitly showed it. The private hosted dashboard stores portal imports in its database so they are available from other devices.

```json
[
  {
    "address": "12 Sample Lane Unit 2, Montclair, NJ 07042",
    "intent": "rent",
    "price": 3150,
    "url": "https://www.redfin.com/NJ/Montclair/example/home/123456",
    "beds": 2,
    "baths": 1,
    "status": "Active"
  }
]
```

Portal imports are dated observations. Scheduled checks on the private hosted dashboard add recent public Zillow and Redfin observations without replacing unobserved records. The schedule sends only individually identified Montclair records with a price, direct listing link, status, and a dated same-portal evidence page observed within 48 hours. Explicit removals retire only that portal’s report. Scheduled records expire 48 hours after observation. An inaccessible page, an older search index result, or an omitted listing never renews or withdraws an earlier report.

Run `npm run rentcast:snapshot -- ./data/rentcast-snapshot.json` to capture a dated batch for the private demo. The command uses up to four requests, one per listing type and ZIP code, and keeps records RentCast saw in the previous seven days. Deploy the capture with the private Site’s snapshot data. Normal dashboard refreshes use the published capture and cost no RentCast requests.

Each JSON endpoint returns an array. The app reads only Montclair or Upper Montclair, NJ records. Each response must be a **full snapshot** of that feed. A successful empty result retires that source’s previous reports. A failed response keeps its last observations and marks the feed unavailable.

```json
[
  {
    "city": "Montclair",
    "state": "NJ",
    "address": "12 Sample Lane",
    "unit": "2",
    "intent": "rent",
    "url": "https://listings.example.com/sample",
    "status": "Active",
    "reportedAt": "2026-11-29T14:00:00Z",
    "price": 3150,
    "beds": 2,
    "baths": 1,
    "sqft": 1150,
    "neighborhood": "Walnut Street",
    "propertyType": "Apartment",
    "station": "Walnut Street",
    "petPolicy": "Cats allowed. Dogs considered with approval.",
    "petsAllowed": true,
    "parking": true
  }
]
```

Required fields are `city`, `state`, `address`, `intent` (`buy` or `rent`), and an HTTPS listing `url`. Optional fields include `photo` (HTTPS), `origin` (underlying feed ID when it differs by row), `availableBy` (YYYY-MM-DD), `commuteMinutes`, `schoolZone`, `assessment`, `block`, and `lot`. Supply known data from an authorized source. Assessments represent tax records. Commute times are approximate. Pet-policy text appears as supplied. Status values are Active, Coming soon, Pending, Back on market, Sold, Rented, and Off market.

Listings are grouped by buy/rent intent, street address, and unit. For syndicated listings, assign the same underlying `origin` in each source config or record. Two independent origins checked in the past 48 hours must agree to confirm a status. Reports outside that window remain dated and can surface disagreements. A listing date does not refresh a status report. Any disagreement appears as a conflict with both reports and their dates. Price drops, back-on-market events, and other status changes appear on listing cards and in the dated history, including for saved listings. Listing details show each advertised price and flag different prices reported on the same basis by sources checked in the past 48 hours. In Source coverage, “Only here” shows which records are found through a single reporting source after matching address and unit.

Live feeds are refreshed at startup, every 12 hours while the process runs, and on demand. Source coverage distinguishes successful zero results, failed refreshes, and saved snapshots. It also links to leasing pages, local reporting, property records, and permit portals for manual verification. The app does not automatically derive school, station, or assessment data, or harvest local leads. Price and neighborhood filters use the fields supplied by the feeds.

## RentCast coverage check

Add `RENTCAST_API_KEY` to the local `.env` file and run `npm run rentcast:coverage` from this checkout. The check requests active long-term rentals for 07042 and 07043, up to one page per ZIP. It reports unique local rentals, recent observations, and possible original listing links. Agent and office websites do not count as listing links. A page at the provider's limit is marked as incomplete so the test does not silently consume additional quota. The check does not add listings to the app or schedule refreshes. [RentCast rental endpoint](https://developers.rentcast.io/reference/rental-listings-long-term) · [Billing and quota](https://developers.rentcast.io/reference/billing-and-pricing)

## Saved-search notifications

In **Save search**, enable **Daily digest of new matches**, **Alert me to new matches**, or both. The **Notifications** panel shows matching listings first observed after you enabled the option. Daily digests group matches by completed New York calendar day, and new-match alerts show each listing separately. The panel shows up to 14 days of matches. An open, active dashboard checks about every 15 minutes while any saved search has notifications enabled. The hosted panel and its saved searches are browser-local. These options use the dashboard and do not send email or run when the dashboard is closed.

## Email digests

In **Save search**, use **Preview notifications** or **Preview email** to see both templates using up to three current matches. The email preview uses the same template as a configured sender. When delivery is unconfigured, **Demo mode** allows you to save an example cadence separately from real delivery. For a self-hosted instance, set `RESEND_API_KEY`, `DIGEST_FROM` (verified sender), and `DIGEST_TO` (the instance owner’s address) in `.env`, then turn on delivery for a saved search. Daily and twice-weekly cadences use elapsed intervals of 24 and 84 hours. The first digest contains matches available at the time of sending. Later digests are limited to matches first seen after the last successful delivery. Email is reserved for new matches. Listing changes appear in the dashboard.

Pending sends retain a stable idempotency key across retries and restarts. After the provider’s 24-hour key window, an unresolved delivery stays pending for the operator to verify in Resend. Turning off that search’s digest clears the pending batch. [Resend idempotency documentation](https://resend.com/docs/dashboard/emails/idempotency-keys)

All state is stored locally in separate `data/demo.json` and `data/live.json` files. Keep feed configuration containing credentials outside the checkout and pass tokens by environment variable. This is a single-instance, loopback-only app. A public multi-user service would require authentication, per-user storage, and a production scheduler.

## Tests

```sh
npm test
```

Tests cover address and unit matching, source conflicts, feed isolation, saved state, and digest retries. Tests use synthetic feed data and make no real mail or listing requests.
