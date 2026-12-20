-- Execute on an isolated Supabase clone after applying season-schema.review.sql.
-- Every test row rolls back; an unexpected acceptance aborts the transaction.
BEGIN;
DO $test$
DECLARE b text := repeat('f',64);
BEGIN
  IF has_schema_privilege('anon','caplens_stage','USAGE') OR
     has_schema_privilege('authenticated','caplens_stage','USAGE') OR
     has_table_privilege('anon','caplens_stage.contract_claims','SELECT') OR
     has_table_privilege('authenticated','caplens_stage.contract_claims','INSERT') THEN
    RAISE EXCEPTION 'Staging is exposed to client roles';
  END IF;
  INSERT INTO caplens_stage.import_batches(batch_id,manifest,payload)
  VALUES (b,'{}',jsonb_build_object('batch_id',b));
  INSERT INTO caplens_stage.contract_claims
  VALUES (b,'caplens-reported','fixture',123,'2026-27','2026-27','2027-28',2,1000000,NULL,current_date,'reported','["https://example.test"]','{}');
  IF NOT EXISTS (SELECT 1 FROM caplens_stage.contract_claims WHERE batch_id=b AND aav_usd IS NULL) THEN
    RAISE EXCEPTION 'NULL AAV not preserved';
  END IF;
  BEGIN
    INSERT INTO caplens_stage.contract_claims
    VALUES (b,'caplens-reported','fixture',123,'2026-27','2026-27','2027-28',2,1000000,NULL,current_date,'reported','["https://example.test"]','{}');
    RAISE EXCEPTION 'duplicate unexpectedly accepted';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO caplens_stage.contract_claims
    VALUES (b,'ehlersio','negative',123,'2026-27','2026-27','2027-28',2,-1,NULL,current_date,'candidate','["https://example.test"]','{}');
    RAISE EXCEPTION 'negative amount unexpectedly accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO caplens_stage.contract_claims
    VALUES (b,'ehlersio','no-source',123,'2026-27','2026-27','2027-28',2,1000000,NULL,current_date,'candidate','[]','{}');
    RAISE EXCEPTION 'no source unexpectedly accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO caplens_stage.contract_claims
    VALUES (b,'ehlersio','invalid-season',123,'2026-28','2026-27','2027-28',2,1000000,NULL,current_date,'candidate','["https://example.test"]','{}');
    RAISE EXCEPTION 'invalid season unexpectedly accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  INSERT INTO caplens_stage.contract_claims
  VALUES (b,'ehlersio','different',123,'2026-27','2026-27','2027-28',2,2000000,NULL,current_date,'candidate','["https://example.test"]','{}');
  IF (SELECT count(DISTINCT cap_hit_usd) FROM caplens_stage.contract_claims WHERE batch_id=b) <> 2 THEN
    RAISE EXCEPTION 'conflicting source observations were not preserved';
  END IF;
END
$test$;
ROLLBACK;
