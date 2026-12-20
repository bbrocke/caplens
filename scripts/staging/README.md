# Season-aware architecture and isolated staging plan

Prepared 2026-12-19. **Review only. Nothing in this directory is authorized for production execution.**

## Baseline

Read-only production audit: 32 teams, 704 players, 704 contract summaries, zero contract_years rows; 702 active legacy records. The last contract-row update was July 19, 2026. All team cap_limit values are $95.5M; the app independently uses $104M for 2026–27. The app combines existing SQL rows with the September 6 checked-in amount snapshot (606 bulk-reported plus 85 individually reviewed distinct IDs; 25 roster corrections). The 699 current-season displayed players have 691 cap hits and 85 AAVs; the 8 unpriced entries have dated unsigned statuses. These are historical snapshot figures, not an independent December roster validation.

## Source evaluation

| Source | Proposed role | Constraints |
| --- | --- | --- |
| NHL Web API / official club announcements | NHL ID association, dated roster observations and official transaction corroboration | Current roster feed includes prospects; no blanket active-status assignment. |
| NHL/NHLPA payroll announcements | Season Upper Limit ($95.5M in 2025–26; $104M in 2026–27) | https://www.nhl.com/news/topic/catching-up-with/nhl-nhlpa-announce-team-payroll-ranges-for-next-3-seasons-through-2027-28 and https://www.nhl.com/news/nhl-nhlpa-announce-team-payroll-range-for-2026-27-season |
| [ehlersio/nhl-contracts](https://github.com/ehlersio/nhl-contracts) | Candidate supplement for contract and explicit per-season amounts, with contract keys, confidence tiers, source IDs and conflicts | Repository declares CC0 data/MIT code; rolling [release](https://github.com/ehlersio/nhl-contracts/releases/tag/contracts) is mutable. Record file hashes, timestamp and claim URLs. Source tier is not a guarantee of correctness; don't overwrite reviewed records or infer missing season amounts. The actual current release files were not downloaded/validated in this environment. |
| [Martin Ellis NHL Game Data](https://www.kaggle.com/datasets/martinellis/nhl-game-data) | Future historical game/player/team analytics | Data card is an aged game/play dataset, not a present-day contract or roster source. Exact release contents and redistribution license must be confirmed before use. Exclude from this migration. |
| Existing September CapLens sources | Preserve reported/reviewed values and evidence | Old snapshot; cross-check with fresh sources before publishing. |

## Target architecture (next migration, not yet implemented)

- **Identity:** retain legacy player UUID and unique NHL ID; crosswalk external contract keys to internal stable contract IDs only after identity/span review. Missing IDs remain held, never matched by name alone.
- **Seasons/limits:** a season table keyed by consecutive season-start year with sourced USD upper limits and dates; no single mutable team limit as denominator.
- **Contract identity:** distinct rows for each signed agreement, extension, buyout/end event, signing team and effective span. Preserve legacy contracts without updating them in place. Historical contract signing team is not roster assignment.
- **Contract-year values:** one accepted record per (contract_id, season), nullable cap_hit and AAV separately, optional base/signing/performance bonus values; never derive cap hit from AAV or copy a contract summary across seasons. Use existing empty contract_years only if its constraints and provenance can be safely migrated; otherwise additive v2 tables.
- **Source observations:** immutable file-hashed batches, per-field evidence/source, confidence/review state and as-of date; allow multiple conflicting claims. Human reviewer records a decision separately; never conflate source tier with accepted accuracy.
- **Roster:** season and as-of snapshots of NHL ID, team, roster classification, rights affiliation and playing status; separate unsigned/overseas/retired and actual NHL active roster observations. Preserve historical team snapshots.
- **Publication:** versioned approved release ID with an explicit pointer per season, atomic promotion after coverage and conflict checks. No staging roles/API access; public view exposes only approved values, uses invoker security/RLS and explicit SELECT only. Rollback restores previous release pointer without deleting evidence.
- **Accounting:** gross loaded cap hits only until validated active-roster coverage; retained/dead-cap and LTIR require separate accounting and are out of this sprint.

## Implementation included

The proposed schema creates a private, additive caplens_stage schema with import_batches, contract_claims, roster_claims and held_claims. It does not alter existing public tables or expose API access. SHA-256 fingerprints and unique per-batch keys make replay nonduplicating. Existing values and dated corrections remain separate from upstream candidates. No canonical promotion function is included deliberately.

### Offline tests and preparation (no database connection)

From repository root, Node 24 tested:

```bash
node --test scripts/staging/season-staging.test.mjs
node scripts/staging/prepare-season-staging.mjs --out ./caplens-stage-local
```

Choose a new output directory (the generator refuses overwrite). Output includes batch.json and load-staging.sql. **Do not commit generated batches or run the loader on production**. Initial result: 691 claims (606 null AAV), 25 roster corrections, zero held rows for the local snapshot only. Expected same hash for identical input bytes. The 13 Node checks exercise actual snapshot counts, lossless nulls, validation and synthetic upstream edge cases. They do not establish external-source accuracy or confirm SQL execution.

### Optional external release (not tested against real release)

Download one matching release's contracts.json, contract_seasons.json, sources.json and timestamp.json into a separate local directory; confirm asset names and format against the release first (if sources are CSV-only, convert losslessly to JSON or update adapter). Save the release metadata and hashes. Adapter expects season row source_ids as semicolon-separated IDs referring to source URLs; actual release schema must be checked before accepting. Rows without explicit season evidence, ambiguous IDs, conflicts, invalid spans/amounts or adjusted/unconfirmed flags are held, not promoted. Unknown fields stay NULL. The script does not infer contract status from signing team or NHL roster membership.

```bash
node scripts/staging/prepare-season-staging.mjs --out ./caplens-stage-external --upstream ./release-files
```

### Isolated database rehearsal (required before approval)

1. Use a local Supabase instance or disposable isolated clone; do not link production. Obtain a verified backup and record public table counts/constraints. Never run this against a production connection string.
2. With Supabase CLI installed, generate a migration via `supabase migration new caplens_season_staging` (see [CLI reference](https://supabase.com/docs/reference/cli/supabase-issue-bug)). Copy only reviewed `season-schema.review.sql` content into generated migration after local rehearsal. This branch intentionally has no auto-applied migration.
3. Apply review SQL to isolated database as owner and execute `season-schema.test.sql`; ensure RLS/access tests and negative fixtures behave correctly. SQL script has its own transaction; do not apply repeatedly to the same schema. Use fresh disposable clone for rehearsals.
4. Execute generated load-staging.sql as owner in that isolated database, then replay identical batch. Validate count reconciliation, no duplicate observations and no changes in public counts. Run validate-staging.sql; inspect disagreements, holds, missing NHL IDs and unsigned-status conflicts. Test backup/rollback and read-denial for application roles.
5. Validate Dallas against newly retrieved NHL roster and contract evidence, confirm 32-team coverage rules and review new prospects individually. Reconcile all eight dated unsigned statuses. Validate history and current roster teams independently.
6. Only after these checks, design canonical migration (above), release gates, API read tests and a separate preview application PR. Confirm what data is approved, take a fresh backup, and request explicit production authorization. No production execution or application cutover is authorized by this branch.

### Rollback and operations

Offline output is disposable. In the isolated environment, restore from clean clone or remove only the newly created staging schema after backing up evidence and confirming it has no dependencies. Production rollback must be rehearsed before any deployment, with legacy tables and application code preserved. Do not run existing sync scripts in live apply mode.
