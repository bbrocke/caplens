-- CI only: proposed read projection includes no approval or canonical writes.
DO $guard$ BEGIN IF current_database()<>'caplens_ci' THEN RAISE EXCEPTION 'Disposable CI required'; END IF;
IF (SELECT count(*) FROM caplens_stage.review_plans)<>1 OR NOT EXISTS(SELECT 1 FROM caplens_stage.review_plans WHERE (payload->'release_check'->>'state'='exact_audited_release' OR (payload->'release_check'->>'state'='timestamp_only_drift' AND payload->'release_check'->>'disagreements'='47' AND payload->'release_check'->'eligible'='false'::jsonb))) THEN RAISE EXCEPTION 'Exact content and discrepancy set required for test-only replay'; END IF;
END $guard$;
CREATE VIEW caplens_stage.representative_read WITH (security_invoker=true) AS
WITH proposal AS (SELECT * FROM caplens_stage.review_proposals),
 identities AS (
 SELECT p.id,p.nhl_player_id,p.full_name,p.position,p.season_status,t.abbreviation AS team,t.cap_limit
 FROM public.players p LEFT JOIN public.teams t ON t.id=p.team_id
 UNION ALL
 SELECT md5('preview:'||r.nhl_player_id::text)::uuid,r.nhl_player_id,r.name,r.details->>'position','inactive','DAL',NULL::numeric
 FROM proposal r WHERE r.kind='roster_observation' AND r.legacy_cap_hit_usd IS NULL
 AND NOT EXISTS (SELECT 1 FROM public.players p WHERE p.nhl_player_id=r.nhl_player_id)
 )
SELECT i.id,i.nhl_player_id,i.full_name,i.position,i.season_status,
 CASE WHEN i.team IS NULL THEN NULL ELSE jsonb_build_object('abbreviation',i.team,'cap_limit',i.cap_limit) END AS teams,
 COALESCE((SELECT jsonb_agg(jsonb_build_object('cap_hit',c.cap_hit,'aav',c.aav,'years',c.years,'clause_type',c.clause_type,'start_season',c.start_season,'end_season',c.end_season,'cap_status',c.cap_status) ORDER BY c.id) FROM public.contracts c WHERE c.player_id=i.id),'[]'::jsonb) AS contracts,
 jsonb_build_object('decision',CASE WHEN d.nhl_player_id IS NULL THEN NULL ELSE to_jsonb(d)-'plan_id' END,
 'roster',CASE WHEN r.nhl_player_id IS NULL THEN NULL ELSE to_jsonb(r)-'plan_id' END,
 'extension',CASE WHEN e.nhl_player_id IS NULL THEN NULL ELSE to_jsonb(e)-'plan_id' END,
 'term',CASE WHEN b.nhl_player_id IS NULL THEN NULL ELSE to_jsonb(b)-'plan_id' END) AS review_preview
FROM identities i
LEFT JOIN proposal d ON d.kind='cap_decision' AND d.nhl_player_id=i.nhl_player_id
LEFT JOIN proposal r ON r.kind='roster_observation' AND r.nhl_player_id=i.nhl_player_id
LEFT JOIN proposal e ON e.kind='future_extension' AND e.nhl_player_id=i.nhl_player_id
LEFT JOIN proposal b ON b.kind='term_boundary' AND b.nhl_player_id=i.nhl_player_id;
REVOKE ALL ON caplens_stage.representative_read FROM PUBLIC,anon,authenticated,service_role;
DO $test$ BEGIN
 IF (SELECT count(*) FROM caplens_stage.representative_read)<>35 OR
 (SELECT count(DISTINCT nhl_player_id) FROM caplens_stage.representative_read)<>35 OR
 (SELECT count(*) FROM caplens_stage.representative_read WHERE review_preview->'roster' <> 'null'::jsonb)<>25 OR
 (SELECT sum((review_preview->'roster'->>'proposed_cap_hit_usd')::bigint) FROM caplens_stage.representative_read)<>106430333 OR
 (SELECT count(*) FROM caplens_stage.representative_read WHERE review_preview->'decision'->'details'->>'action'='correct')<>6 OR
 EXISTS(SELECT 1 FROM caplens_stage.representative_read WHERE review_preview->'roster'->'details'->>'active_status' IS NOT NULL) OR
 has_table_privilege('anon','caplens_stage.representative_read','SELECT') OR
 has_table_privilege('authenticated','caplens_stage.representative_read','SELECT') OR
 has_table_privilege('service_role','caplens_stage.representative_read','SELECT')
 THEN RAISE EXCEPTION 'Representative read assertions failed'; END IF;
 IF EXISTS (SELECT 1 FROM caplens_stage.representative_baseline b WHERE b.players IS DISTINCT FROM (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM public.players p) OR b.contracts IS DISTINCT FROM (SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id) FROM public.contracts c) OR b.teams IS DISTINCT FROM (SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public.teams t)) THEN RAISE EXCEPTION 'Legacy fixture changed'; END IF;
END $test$;
