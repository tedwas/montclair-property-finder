# Montclair Property Finder — Build Spec

A Montclair, NJ website / dashboard that finds upcoming for-sale and rental listings matching what you're looking for, by searching many sources behind the scenes. Hand this to ChatGPT (or any builder) as the spec.

## The idea

You tell it what you want in Montclair. It goes and looks everywhere, every day, and shows you the newest listings that fit — or emails you a digest.

## How it works (user view)

1. **Set your search:** fill in your criteria on a simple form — for sale or for rent, price range, bedrooms, bathrooms, property type (single-family house, condo, townhouse, etc.), neighborhood (Upper Montclair, Montclair Center, Watchung Plaza, Walnut Street, etc.), and anything else that matters to you (e.g. pets allowed, parking, available-by date).
2. **It searches behind the scenes:** every day it checks the sources listed below — the big aggregators, the MLS feeds, rental sites, and Montclair-specific sources — for new or upcoming listings that match.
3. **Come back and browse:** a dashboard shows the latest matching Montclair listings, newest first, with the key details (price, beds/baths, neighborhood, photos, link to the original listing). Listings you've already seen are marked so you only look at what's new.
4. **Or get it by email:** subscribe to a daily digest (or pick another frequency — e.g. twice a week) and the newest matches land in your inbox. No need to visit the site.

## What makes it different from just searching Zillow

- **It searches many places at once**, including Montclair-specific sources people don't usually check — so it can surface listings (including coming-soon / pre-market ones) that a single site would miss.
- **It watches over time.** A listing that's new today shows up today; if its price changes or its status flips, that's flagged too.
- **It remembers what you've seen**, so each visit or email is only the new stuff.
- **It's built for Montclair:** neighborhoods, the Montclair school district, the NYC commute, and the local market are baked in, not bolted on.

## Montclair details worth capturing

- **Neighborhood** (Upper Montclair, Montclair Center, Watchung Plaza, Walnut Street, etc.)
- **Montclair Public Schools** zone, where known
- **Commute notes** — nearest Midtown Direct station (Bay Street, Walnut Street, Watchung Avenue, Upper Montclair, Mountain Avenue, Montclair Heights) and approximate train time to NYC
- **Property tax assessment** — assessed value and block/lot where available from public township records (a real signal in Montclair, where assessments and market prices often diverge)
- **Pet policy** — Montclair rentals vary widely; capture it verbatim

## Sources to check — the actual research list

This is the list built up over a real Montclair house hunt in Nov 2026. Don't guess at sources — start here.

### Tier 1 — listing aggregators (check daily)

- **Zillow** — Montclair listings. Example listing pages used in the hunt: https://www.zillow.com/homedetails/74-Elm-St-Montclair-NJ-07042/38685058_zpid/ and https://www.zillow.com/homedetails/446-Washington-Ave-Montclair-NJ-07042/338481686_zpid/ . Warning: Zillow statuses lag reality, and a list date is not a status.
- **Redfin** — good for price history and days-on-market; its source field cites the underlying MLS (e.g. "Source: GSMLS #4063316"). Example: https://www.redfin.com/NJ/Montclair/185-Fernwood-Ave-07043/home/195087181
- **Realtor.com** — Montclair search. In our experience the most reliable for pending status — it caught 28 Marion Rd as pending when other sites still showed it active.
- **Homes.com** — Montclair search: https://www.homes.com/montclair-nj/houses-for-sale/ . Warning: Homes.com served a stale snapshot in the Marion Rd case (showed "Active" days after it went pending). Treat it as a secondary source — never the sole source for a status.

### Tier 2 — the MLS feeds (the underlying data)

- **NJMLS (New Jersey Multiple Listing Service)** — public search at https://www.njmls.com . Montclair listings carry NJMLS numbers starting 26 (e.g. 26042478 for 28 Marion Rd). Its search URLs use query parameters, e.g. the results endpoint at `njmls.com/listings/index.cfm?action=dsp.results` with filters for beds, baths, price, property type, and status.
- **GSMLS (Garden State MLS)** — no direct public search page; it reaches the tool through Redfin's "Source: GSMLS" field and through brokerage listing pages. Montclair GSMLS numbers start 40 (e.g. 4063739 for 28 Marion Rd).
- **Important:** most big aggregators carry the same GSMLS/NJMLS feed, so they are NOT independent of each other. Independence means a different underlying feed or the brokerage's own page — not just a different aggregator skin.

### Tier 3 — rentals beyond the MLS

- **Apartments.com** — e.g. https://www.apartments.com/20-lexington-ave-montclair-nj/zltsy5z/
- **PadMapper and ApartmentList** — useful for cross-checking pet policies, which often contradict each other across sites.
- **Facebook Marketplace** — had zero Montclair listings when checked Nov 21, 2026; login required for full access.
- **Nextdoor** — login-walled; never successfully checked. Mark it unavailable, don't work around it.
- **Airbnb / Vrbo (via Expedia vacation rentals)** — Expedia returned no Montclair properties in Jan/Feb 2027 windows; Vrbo's own site blocked automated access.

### Tier 4 — Montclair-specific leading indicators (upcoming supply)

- **The Montclair Girl, Real Estate section** — https://www.themontclairgirl.com/lifestyle/real-estate/ — covers coming-soon and notable listings (e.g. the Sherrill home at 176 S Mountain Ave).
- **Montclair Local** — local news site; check its real-estate stories for leads.
- **Estate-sale announcements** — a scheduled estate sale often precedes a listing (e.g. the 102 Harrison Ave estate sale, Nov 21–22, 2026).
- **Montclair township property tax portal (Edmunds GovTech WIPP, wippId=0713)** — reverse lookup with no login needed: address gives owner name, assessed value, and block/lot, and vice versa. Quirk found in practice: including the "Rd" suffix breaks the match — search without it. Note: assessed value is a tax figure, not a market value.
- **SDL permit portal (sdlportal.com)** — township building & dumpster permits; needs a free account.
- **Essex County Surrogate's Court (probate filings), tax-lien / delinquent-tax lists, lis pendens / pre-foreclosure** — there is no public online probate index, so these are manual checks, not automated ones.
- **Local agents on Instagram** (coming-soon hints): @montclairnewjersey (Lane Team), @hollysellsjersey (Holly Martins, Compass), @grayscalehomes, @lindencreek_montclair_nj, @michaelaiduss.

### Brokerage pages (primary source for their own listings)

- Prominent Properties Sotheby's International Realty (Montclair), Compass New Jersey, Coldwell Banker, Keller Williams NJ Metro Group, Serhant.

### Known limits — bake these in

- **Statuses lag reality.** A listing can show Active days after going pending. Never report a status from a single source; when sources disagree, show the conflict with each source's date rather than picking a side.
- **Homes.com stale snapshots; Zillow list date ≠ status** (see Tier 1 warnings).
- **Nextdoor is login-walled; Vrbo blocked automated access; Facebook Marketplace is thin for Montclair.** If a source is unavailable, say so — don't silently skip it.

## Data to track per listing

- Address, neighborhood, price (or monthly rent), beds, baths, sq ft, property type
- Status (active, coming soon, pending, price change) and when that status was last seen
- Photos, link back to the original listing, which source(s) it was found on
- First-seen date, last-checked date
- Whether the user has already viewed it

## Features

- **Search profiles:** save one or more searches (e.g. one for buying, one for renting) with different criteria.
- **Dashboard:** latest matches per search, newest first, with filters and a "new since your last visit" view.
- **Daily refresh:** all sources re-checked at least once a day; each listing records when it was last checked.
- **Email digest:** opt-in per search, frequency the user picks (daily is the default). Only new matches since the last digest.
- **Deduplication:** the same home listed on three sites shows up once, with all three source links.
- **Alerts on change:** price drop, back on market, status change on a saved listing.

## Non-goals (V1)

- No contacting agents, landlords, or sellers — read-only.
- No valuation estimates or "good deal" scores.
- No user accounts beyond what's needed to save a search and an email address for the digest.
- No scraping behind a login — if a source requires sign-in, mark it unavailable rather than working around it.

## Suggested stack (not mandatory)

- A simple web app (whatever the builder is comfortable with) + a database for listings, searches, and seen-state.
- A scheduled job that runs the source checks daily.
- An email sender for the digest (any standard transactional email service).
- Keep each source in its own small module so one broken source doesn't take down the rest.

## How you know it works

- Set a Montclair search, and within a day the dashboard shows real Montclair listings that match it, each linking back to a live source page.
- The same home on multiple sites appears once.
- The digest only contains listings that are new since the last one.
- A listing whose price or status changes shows the change, with a date.
- Test case from the real hunt: given 28 Marion Rd with a stale Homes.com "Active" and a live Realtor.com "Pending," the tool must report a **conflict**, not "Active."
