-- REVIEW CANDIDATE, not a registered Supabase migration. Run only in an isolated clone.
-- Create a CLI-generated migration after local database tests and explicit approval.
-- Existing public tables, RLS policies, API grants and application code are untouched.
BEGIN;
CREATE SCHEMA caplens_stage;
REVOKE ALL ON SCHEMA caplens_stage FROM PUBLIC, anon, authenticated;

CREATE TABLE caplens_stage.import_batches (
  batch_id text PRIMARY KEY CHECK (batch_id ~ '^[0-9a-f]{64}$'),
  manifest jsonb NOT NULL CHECK (jsonb_typeof(manifest) = 'object'),
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
  imported_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((payload->>'batch_id') IS NOT DISTINCT FROM batch_id)
);
CREATE TABLE caplens_stage.contract_claims (
  batch_id text NOT NULL REFERENCES caplens_stage.import_batches(batch_id),
  source text NOT NULL CHECK (source IN ('caplens-reported','caplens-reviewed','ehlersio')),
  record_key text NOT NULL CHECK (length(record_key)>0),
  nhl_player_id bigint NOT NULL CHECK (nhl_player_id>0),
  season text NOT NULL CHECK (season ~ '^[0-9]{4}-[0-9]{2}$'),
  start_season text NOT NULL CHECK (start_season ~ '^[0-9]{4}-[0-9]{2}$'),
  end_season text NOT NULL CHECK (end_season ~ '^[0-9]{4}-[0-9]{2}$'),
  term_years integer CHECK (term_years>0),
  cap_hit_usd bigint CHECK (cap_hit_usd>0),
  aav_usd bigint CHECK (aav_usd>0),
  observed_on date NOT NULL,
  review_state text NOT NULL CHECK (review_state IN ('reported','individual_review','candidate')),
  source_urls jsonb NOT NULL CHECK (jsonb_typeof(source_urls)='array' AND jsonb_array_length(source_urls)>0),
  raw jsonb NOT NULL CHECK (jsonb_typeof(raw)='object'),
  PRIMARY KEY (batch_id,source,record_key),
  CHECK (cap_hit_usd IS NOT NULL OR aav_usd IS NOT NULL),
  CHECK (start_season <= season AND season <= end_season),
  CHECK ((left(season,4)::integer+1)%100 = right(season,2)::integer),
  CHECK ((left(start_season,4)::integer+1)%100 = right(start_season,2)::integer),
  CHECK ((left(end_season,4)::integer+1)%100 = right(end_season,2)::integer),
  CHECK ((source='caplens-reported' AND review_state='reported') OR
         (source='caplens-reviewed' AND review_state='individual_review') OR
         (source='ehlersio' AND review_state='candidate'))
);
CREATE INDEX stage_claim_player_season ON caplens_stage.contract_claims(nhl_player_id,season);
CREATE TABLE caplens_stage.roster_claims (
  batch_id text NOT NULL REFERENCES caplens_stage.import_batches(batch_id),
  record_key text NOT NULL CHECK (length(record_key)>0),
  nhl_player_id bigint NOT NULL CHECK (nhl_player_id>0),
  season text NOT NULL CHECK (season ~ '^[0-9]{4}-[0-9]{2}$'),
  team text CHECK (team ~ '^[A-Z]{3}$'),
  status text CHECK (status IN ('unsigned_rfa','unsigned_ufa','retired','overseas')),
  observed_on date NOT NULL,
  source_urls jsonb NOT NULL CHECK (jsonb_typeof(source_urls)='array' AND jsonb_array_length(source_urls)>0),
  raw jsonb NOT NULL CHECK (jsonb_typeof(raw)='object'),
  PRIMARY KEY (batch_id,record_key),
  UNIQUE(batch_id,nhl_player_id,season),
  CHECK ((left(season,4)::integer+1)%100 = right(season,2)::integer)
);
CREATE TABLE caplens_stage.held_claims (
  batch_id text NOT NULL REFERENCES caplens_stage.import_batches(batch_id),
  source text NOT NULL CHECK (source='ehlersio'),
  record_key text NOT NULL,
  reasons jsonb NOT NULL CHECK (jsonb_typeof(reasons)='array' AND jsonb_array_length(reasons)>0),
  raw jsonb NOT NULL CHECK (jsonb_typeof(raw)='object'),
  PRIMARY KEY(batch_id,source,record_key)
);
ALTER TABLE caplens_stage.import_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE caplens_stage.contract_claims ENABLE ROW LEVEL SECURITY;
ALTER TABLE caplens_stage.roster_claims ENABLE ROW LEVEL SECURITY;
ALTER TABLE caplens_stage.held_claims ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA caplens_stage FROM PUBLIC, anon, authenticated, service_role;
-- No API policies or grants. Load with a trusted database owner only, in a clone.
COMMIT;
