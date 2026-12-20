-- Assertions after loading the generated plan twice into disposable PostgreSQL.
DO $test$
BEGIN
 IF current_database()<>'caplens_ci' THEN RAISE EXCEPTION 'Disposable CI database required'; END IF;
 IF (SELECT count(*) FROM caplens_stage.review_plans)<>1 OR (SELECT count(*) FROM caplens_stage.review_proposals)<>75 THEN RAISE EXCEPTION 'Review count/replay failure'; END IF;
 IF (SELECT count(*) FROM caplens_stage.review_proposals WHERE kind='cap_decision' AND details->>'action'='correct')<>6
 OR (SELECT count(*) FROM caplens_stage.review_proposals WHERE kind='cap_decision' AND details->>'action'='retain')<>39
 OR (SELECT count(*) FROM caplens_stage.review_proposals WHERE kind='roster_observation')<>25
 OR (SELECT count(*) FROM caplens_stage.review_proposals WHERE kind='roster_observation' AND legacy_cap_hit_usd IS NULL)<>4
 OR (SELECT sum(proposed_cap_hit_usd) FROM caplens_stage.review_proposals WHERE kind='roster_observation')<>106430333
 OR (SELECT count(*) FROM caplens_stage.review_proposals WHERE kind='future_extension' AND season='2027-28')<>4
 OR EXISTS (SELECT 1 FROM caplens_stage.review_proposals WHERE review_state<>'pending_approval')
 THEN RAISE EXCEPTION 'Review details mismatch'; END IF;
 IF EXISTS (SELECT 1 FROM caplens_stage.review_proposals p JOIN caplens_stage.review_plans r USING(plan_id)
 LEFT JOIN caplens_stage.contract_claims c ON c.batch_id=r.snapshot_batch_id AND c.nhl_player_id=p.nhl_player_id AND c.season='2026-27'
 WHERE p.kind IN ('cap_decision','roster_observation','term_boundary') AND c.cap_hit_usd IS DISTINCT FROM p.legacy_cap_hit_usd)
 THEN RAISE EXCEPTION 'Legacy baseline changed'; END IF;
 IF EXISTS (SELECT 1 FROM caplens_stage.import_batches b WHERE
 jsonb_array_length(b.payload->'claims')<>(SELECT count(*) FROM caplens_stage.contract_claims c WHERE c.batch_id=b.batch_id)
 OR jsonb_array_length(b.payload->'roster')<>(SELECT count(*) FROM caplens_stage.roster_claims c WHERE c.batch_id=b.batch_id)
 OR jsonb_array_length(b.payload->'held')<>(SELECT count(*) FROM caplens_stage.held_claims c WHERE c.batch_id=b.batch_id))
 OR (SELECT count(*) FROM public.players)<>1 OR NOT EXISTS (SELECT 1 FROM public.players WHERE id=1 AND nhl_player_id=123)
 THEN RAISE EXCEPTION 'Raw staging or legacy fixture changed'; END IF;
 IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='caplens_stage' AND c.relkind='r' AND NOT c.relrowsecurity)
 OR has_table_privilege('anon','caplens_stage.review_proposals','SELECT')
 OR has_table_privilege('authenticated','caplens_stage.review_proposals','SELECT')
 OR has_table_privilege('service_role','caplens_stage.review_proposals','SELECT')
 THEN RAISE EXCEPTION 'Review evidence exposure'; END IF;
END $test$;
SELECT kind,details->>'action' AS action,count(*) AS count FROM caplens_stage.review_proposals GROUP BY 1,2 ORDER BY 1,2;
SELECT name,season,legacy_cap_hit_usd,proposed_cap_hit_usd,proposed_cap_hit_usd-legacy_cap_hit_usd AS delta
FROM caplens_stage.review_proposals WHERE kind='cap_decision' AND details->>'action'='correct' ORDER BY name;
