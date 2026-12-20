-- Disposable PostgreSQL CI only; not a Supabase migration.
BEGIN;
DO $guard$ BEGIN IF current_database() <> 'caplens_ci' THEN RAISE EXCEPTION 'Disposable CI database required'; END IF; END $guard$;
CREATE TABLE caplens_stage.review_plans(
 plan_id text PRIMARY KEY CHECK(plan_id ~ '^[a-f0-9]{64}$'),
 snapshot_batch_id text NOT NULL REFERENCES caplens_stage.import_batches(batch_id),
 payload jsonb NOT NULL CHECK(jsonb_typeof(payload)='object'),
 CHECK(payload->>'plan_id'=plan_id),
 CHECK(payload->>'snapshot_batch_id'=snapshot_batch_id)
);
CREATE TABLE caplens_stage.review_proposals(
 plan_id text NOT NULL REFERENCES caplens_stage.review_plans(plan_id),
 kind text NOT NULL CHECK(kind IN ('cap_decision','roster_observation','future_extension','term_boundary')),
 nhl_player_id bigint NOT NULL CHECK(nhl_player_id>0),
 season text NOT NULL CHECK(season ~ '^[0-9]{4}-[0-9]{2}$' AND (left(season,4)::int+1)%100=right(season,2)::int),
 name text NOT NULL CHECK(length(name)>0),
 legacy_cap_hit_usd bigint CHECK(legacy_cap_hit_usd>0),
 proposed_cap_hit_usd bigint NOT NULL CHECK(proposed_cap_hit_usd>0),
 evidence_urls jsonb NOT NULL CHECK(jsonb_typeof(evidence_urls)='array' AND jsonb_array_length(evidence_urls)>0),
 details jsonb NOT NULL CHECK(jsonb_typeof(details)='object'),
 review_state text NOT NULL CHECK(review_state='pending_approval'),
 PRIMARY KEY(plan_id,kind,nhl_player_id,season),
 CHECK(kind<>'roster_observation' OR (details->>'team'='DAL' AND details->>'roster_membership'='observed' AND details ? 'active_status' AND details->'active_status'='null'::jsonb)),
 CHECK(kind<>'future_extension' OR (season='2027-28' AND details->>'start'=season AND details->>'current_contract_end'='2026-27' AND legacy_cap_hit_usd IS NULL)),
 CHECK(kind<>'cap_decision' OR (season='2026-27' AND legacy_cap_hit_usd IS NOT NULL))
);
ALTER TABLE caplens_stage.review_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE caplens_stage.review_proposals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON caplens_stage.review_plans,caplens_stage.review_proposals FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
