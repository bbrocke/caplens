# CapLens

CapLens is an NHL contract comparison tool for exploring player cap hits across the 2025–26 and 2026–27 seasons. It is a hockey analytics and data-quality portfolio project by Blessen Brocke.

[Live beta](https://caplensbeta.vercel.app/) · [Compare players](https://caplensbeta.vercel.app/compare)

**Status:** Beta / active development. CapLens is not official NHL cap-space accounting. Current roster and contract coverage is a dated snapshot, not a live league-wide feed.

## Features

- Compare up to three players side by side, with a cap-hit bar chart.
- Switch between 2025–26 and 2026–27 (the default season).
- Search players by name, team or position; filter by team and position and browse paginated results.
- Inspect cap hit, cap percentage, available AAV, contract term, seasons remaining, clause and roster/contract status.
- Follow available record-level source links; distinguish individually reviewed and bulk-reported season amounts.
- Show missing or ambiguous amounts as `Unknown` instead of substituting zero. Unknown cap hits are not charted.
- View gross roster contract totals when the application has sufficient amount coverage; these are currently withheld for incomplete season amounts.

## Data sources and coverage

The application combines Supabase player, team and contract records with version-controlled season data and roster corrections.

| Source | Role |
| --- | --- |
| [NHL web API](https://api-web.nhle.com/v1/roster/DAL/current) | Player IDs, names, positions and loaded team affiliations across 32 clubs; feed membership does not prove an NHL roster slot. |
| [The Stanley Cap — 2025–26](https://thestanleycap.com/transactions/active_contracts/20252026) | Original historical contract-summary import, still under review. |
| [The Stanley Cap — 2026–27](https://thestanleycap.com/transactions/active_contracts/20262027) | Bulk-reported current-season cap hits. |
| [PuckPedia](https://puckpedia.com/) and [Elite Prospects](https://www.eliteprospects.com/) | Individual season-contract review; exact record-level links are stored with the reviewed values. |
| NHL/team announcements and other linked sources | Roster, contract and status cross-checks documented in the audit. |

### 2026–27 checked-in snapshot

The source and review dates in these datasets are **September 6, 2026**. The following counts describe unique NHL player IDs in the committed data files, not a fresh query of the production database.

| Data-quality category | Records |
| --- | ---: |
| [Bulk source-reported cap hits](lib/reported-contract-seasons.json) | 606 |
| [Individually reviewed cap hits](lib/verified-contract-seasons.json) | 85 |
| Total distinct IDs with sourced amounts | 691 |

The two amount datasets do not overlap. Bulk-reported records have no sourced AAV in this snapshot; AAV remains unknown rather than being copied from cap hit. The [September roster audit](audits/2026-09-06/README.md) also documents 25 roster corrections, including 14 affiliation changes, seven unsigned RFAs, one unsigned UFA, two overseas classifications and one retirement. Unsigned records may be visible without a signed current-season amount; they are not automatically missing contracts or errors.

The historical 2025–26 data uses the original import and remains under review. Current production record counts, league-wide coverage and the last database/application refresh have not been independently reconciled for this documentation. No new roster prospects are assumed to be covered.

## Methodology

The core data transformation is in [`lib/players.ts`](lib/players.ts).

1. Load player records, NHL player IDs, team associations and related contracts from Supabase.
2. Match season amounts by NHL player ID and selected season. One individually reviewed record takes precedence over one unambiguous bulk-reported record.
3. For 2025–26 only, allow the original database amount as a historical fallback when exactly one dated contract covers the selected season. Never carry that historical cap hit into 2026–27 as an estimate.
4. Apply documented current-season affiliation and status corrections. A source-reported contract does not establish an active NHL roster slot.
5. When a season amount is unavailable or ambiguous, display `Unknown`. The status filter excludes records classified as non-active; unsigned rights holders can still appear.

### Cap percentage

CapLens uses the NHL season-specific Upper Limit rather than an old team cap-limit field.

| Season | Upper Limit |
| --- | ---: |
| 2025–26 | $95,500,000 |
| 2026–27 | $104,000,000 |

Sources: [NHL/NHLPA multi-season payroll announcement](https://www.nhl.com/news/topic/catching-up-with/nhl-nhlpa-announce-team-payroll-ranges-for-next-3-seasons-through-2027-28) and [2026–27 confirmed payroll range](https://www.nhl.com/news/nhl-nhlpa-announce-team-payroll-range-for-2026-27-season).

`Cap percentage = (season cap hit / season Upper Limit) × 100`

Percentages are displayed to one decimal place. Individual monetary amounts are displayed in US dollars with no decimal places; the comparison chart uses compact currency labels. Cap hit and AAV are separate source fields and can differ. Remaining seasons include the selected season and are measured from its start; contract term is not inferred from the date span because entry-level slides can extend that span.

### Important limitations

- Gross loaded contract totals are not net team cap charges or available cap space. LTIR, retained salary, dead-cap charges and other CBA adjustments are not calculated.
- A current or loaded team label is not a historical team assignment, and a signed contract does not prove an active NHL roster slot.
- AAV, clauses, status and other fields may remain incomplete. Source-reported figures are not all individually verified.
- `Unknown` is not zero and does not necessarily mean a player has no contract. Some records are intentionally unpriced because they are unsigned; others may require review.
- Team totals are withheld when the loaded active-player set has missing amounts. Even complete amount coverage would not establish accurate official roster or cap accounting.

## Technology

Next.js (App Router), React, TypeScript, Tailwind CSS, Supabase, Recharts and Vercel.

## Local development

Use Node.js and npm compatible with the repository's dependencies, Git, and an existing Supabase project with the CapLens schema.

```bash
git clone https://github.com/bbrocke/caplens.git
cd caplens
npm ci
```

Copy `.env.example` to `.env.local` (PowerShell: `Copy-Item .env.example .env.local`; bash: `cp .env.example .env.local`). Set:

| Environment variable | Purpose |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Public application key, used with appropriate database access policies |
| `SUPABASE_SECRET_KEY` | Server-side sync and validation only; not needed for the comparison interface. Never commit or expose this key. |
| `NHL_SEASON` | Optional roster-sync season; script defaults to `current`, or accepts a value such as `20262027`. |

```bash
npm run dev
```

Open the local URL printed by Next.js (normally [http://localhost:3000](http://localhost:3000)) and navigate to `/compare`.

Checks available without modifying data:

```bash
npx tsc --noEmit
npm run lint
npm run build
```

## Data refresh and validation

The [September 6 audit](audits/2026-09-06/README.md) records the review process, classifications, source evidence, known limitations and prior regression checks.

Rebuild the version-controlled derived amount dataset from the checked-in candidates and review files:

```bash
node --import tsx scripts/build-season-data.ts
```

This rebuild writes local derived files, not Supabase; review the resulting changes before committing them.

**Do not apply live roster or contract syncs yet.** The current scripts predate a complete season-aware refresh workflow. Review roster coverage, database backups, historical contract retention and status rules in an isolated database first.

| Existing command | Current scope |
| --- | --- |
| `npm run sync:rosters` | Dry-run roster checks across 32 clubs; validates IDs and rejects duplicated affiliations. It defaults to the current NHL feed but would mark all imported players active on apply, including players whose NHL roster status is unverified. |
| `npm run sync:contracts` | Dry-run scrape and reconciliation for the **2025–26** source, not a current-season refresh. |
| `npm run validate:contracts` | Legacy database integrity checks (unique IDs, orphan contracts, positive values, provenance, team coverage). Its fixed historical counts and contract rules are not a 2026–27 validation standard. |

Existing SQL setup scripts include [roster sync preparation](scripts/prepare-roster-sync.sql) and [status classification](scripts/add-status-classification.sql). They are partial migrations for an existing database, not a complete fresh database bootstrap. Review them before running them.

## Roadmap

- [ ] Reconcile December 2026 roster and season-contract coverage against current sources, starting with Dallas.
- [ ] Evaluate additional contract and historical game-data sources for appropriate use, including [nhl-contracts](https://github.com/ehlersio/nhl-contracts) and [NHL Game Data](https://www.kaggle.com/datasets/martinellis/nhl-game-data). These are candidates, not confirmed production inputs.
- [ ] Add a reproducible, season-aware refresh and validation workflow with safe staging.
- [ ] Publish a Data & Methodology page and an as-of date for displayed data.
- [ ] Distinguish current playing roster, NHL rights, contract status and historical assignments.
- [ ] Re-enable gross team totals only after validating coverage and clearly explaining exclusions.
- [ ] Verify search, filters, comparison behavior and accessibility on desktop and mobile.
- [ ] Add screenshots and a portfolio case study documenting analysis, findings and limitations.

## Feedback

Data corrections and suggestions are welcome via [GitHub issues](https://github.com/bbrocke/caplens/issues). Please include the player, season, disputed field and source when reporting a discrepancy.

CapLens is an independent learning and portfolio project. It is not affiliated with the NHL or NHLPA.
