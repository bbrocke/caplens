-- Read-only checks in the isolated database after loading a batch.
-- Run with staging owner. No production changes.
SELECT b.batch_id, b.imported_at,
  jsonb_array_length(b.payload->'claims') AS expected_claims,
  (SELECT count(*) FROM caplens_stage.contract_claims c WHERE c.batch_id=b.batch_id) AS loaded_claims,
  jsonb_array_length(b.payload->'roster') AS expected_roster,
  (SELECT count(*) FROM caplens_stage.roster_claims r WHERE r.batch_id=b.batch_id) AS loaded_roster,
  jsonb_array_length(b.payload->'held') AS expected_held,
  (SELECT count(*) FROM caplens_stage.held_claims h WHERE h.batch_id=b.batch_id) AS loaded_held
FROM caplens_stage.import_batches b;
SELECT batch_id, season, source, review_state, count(*) AS records,
  count(cap_hit_usd) AS cap_hits, count(aav_usd) AS aavs
FROM caplens_stage.contract_claims GROUP BY 1,2,3,4 ORDER BY 1,2,3;
-- Different amounts for a player-season are disagreements, not an overwrite.
SELECT batch_id,nhl_player_id,season,array_agg(DISTINCT cap_hit_usd) FILTER(WHERE cap_hit_usd IS NOT NULL) AS cap_hits,
  array_agg(DISTINCT aav_usd) FILTER(WHERE aav_usd IS NOT NULL) AS aavs
FROM caplens_stage.contract_claims GROUP BY 1,2,3
HAVING count(DISTINCT cap_hit_usd)>1 OR count(DISTINCT aav_usd)>1;
-- Cross-check identities against the legacy clone; unmatched upstream players require review.
SELECT c.batch_id,c.source,c.nhl_player_id,c.season,c.record_key
FROM caplens_stage.contract_claims c LEFT JOIN public.players p ON p.nhl_player_id=c.nhl_player_id
WHERE p.id IS NULL ORDER BY c.source,c.nhl_player_id;
-- Expose any new contracts for a previously unsigned or non-active player for review.
SELECT c.batch_id,c.nhl_player_id,c.season,c.source,r.status
FROM caplens_stage.contract_claims c JOIN caplens_stage.roster_claims r USING(batch_id,nhl_player_id,season)
WHERE r.status IS NOT NULL;
