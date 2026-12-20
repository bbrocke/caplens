// Offline review overlay. No DB connection. Never imports canonical data.
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {sha256,seasonStart} from './prepare-season-staging.mjs';
const season='2026-27', rosterApi='https://api-web.nhle.com/v1/roster/DAL/current';
const check=(condition,message)=>{if(!condition)throw Error(message)};
const idOk=v=>Number.isSafeInteger(v)&&v>0;
const amount=v=>Number.isSafeInteger(v)&&v>0;
const evidence=v=>Array.isArray(v)&&v.length>0&&v.every(u=>typeof u==='string'&&new URL(u).protocol==='https:');
const manifestKeys=['reported-contract-seasons','verified-contract-seasons','current-roster-corrections'];
export const readReview=()=>JSON.parse(readFileSync(new URL('./review-2026-12-19.json',import.meta.url),'utf8'));
export function checkRelease(review,external){
 const differences=Object.keys(review.manifest).filter(k=>external.manifest[k]!==review.manifest[k]);
 const timestampOnly=differences.length===1&&differences[0]==='upstream/timestamp';
 if(differences.length&&!timestampOnly)return {state:'release_drift',differences,eligible:false};
 if(!timestampOnly)check(external.batch_id===review.external_batch_id,'Audited input matched but batch ID differs');
 const prior=new Map(external.claims.filter(x=>x.source!=='ehlersio'&&x.season===season).map(x=>[x.nhl_player_id,x]));
 const sorted=a=>a.sort();
 const actual=external.claims.filter(c=>c.source==='ehlersio'&&c.season===season&&c.cap_hit_usd!==null&&prior.has(c.nhl_player_id)&&prior.get(c.nhl_player_id).cap_hit_usd!==c.cap_hit_usd)
 .map(c=>JSON.stringify([c.nhl_player_id,prior.get(c.nhl_player_id).cap_hit_usd,c.cap_hit_usd,c.start_season,c.end_season]));
 const expected=review.discrepancies.map(c=>JSON.stringify([c.id,c.legacy,c.candidate,c.start,c.end]));
 check(JSON.stringify(sorted(actual))===JSON.stringify(sorted(expected)),'Audited discrepancy set differs');
 return timestampOnly?{state:'timestamp_only_drift',differences,eligible:false,disagreements:actual.length}:{state:'exact_audited_release',eligible:true,disagreements:actual.length};
}
export function buildPlan(review,snapshot,releaseCheck={state:'not_checked',eligible:false}){
 for(const k of manifestKeys)check(snapshot.manifest[k]===review.manifest[k],'Snapshot hash drift: '+k);
 check(snapshot.claims.every(c=>c.source!=='ehlersio'),'Expected snapshot-only batch');
 const prior=new Map(snapshot.claims.filter(c=>c.season===season).map(c=>[c.nhl_player_id,c]));
 const proposals=[],decisions=new Map();
 const push=(kind,d,before,after,details)=>{
  check(idOk(d.id)&&amount(after)&&evidence(d.evidence),'Invalid proposal evidence or amount');
  proposals.push({kind,nhl_player_id:d.id,name:d.name,season:details.start??season,legacy_cap_hit_usd:before,proposed_cap_hit_usd:after,
   evidence_urls:d.evidence,details,review_state:'pending_approval'});
 };
 check(review.discrepancies.length===47,'Expected 47 discrepancy rows');
 for(const d of review.discrepancies){
  check(idOk(d.id)&&amount(d.legacy)&&amount(d.candidate)&&amount(d.proposed)&&d.candidate!==d.legacy&&evidence(d.evidence)&&evidence(d.upstream),'Invalid audited discrepancy');
  check(prior.get(d.id)?.cap_hit_usd===d.legacy,'Legacy cap mismatch: '+d.id);
  check(seasonStart(d.start)!==null&&seasonStart(d.end)!==null&&d.start<=season&&season<=d.end,'Bad candidate span');
  const previous=decisions.get(d.id);
  if(previous)check(previous.proposed===d.proposed&&previous.legacy===d.legacy,'Conflicting reviewed decisions');
  else decisions.set(d.id,{...d,candidates:[]});
  decisions.get(d.id).candidates.push({cap:d.candidate,start:d.start,end:d.end,tier:d.tier,source_urls:d.upstream,reason:d.reason});
 }
 check(decisions.size===45,'Expected 45 distinct decisions');
 for(const d of decisions.values())push('cap_decision',d,d.legacy,d.proposed,{action:d.legacy===d.proposed?'retain':'correct',candidates:d.candidates,legacy_aav_usd:prior.get(d.id).aav_usd,aav_policy:'unchanged'});
 check(proposals.filter(p=>p.details.action==='correct').length===6,'Expected six amount changes');
 check(review.roster.length===25&&new Set(review.roster.map(r=>r.id)).size===25,'Expected 25 distinct Dallas observations');
 for(const d of review.roster){
  const existing=prior.get(d.id);
  check((existing?.cap_hit_usd??null)===d.legacy,'Dallas baseline mismatch: '+d.id);
  check(!existing||existing.cap_hit_usd===d.proposed,'Dallas existing amount changed');
  const isNew=d.legacy===null;
  const details={action:isNew?'add_observation':'retain_observation',team:'DAL',position:d.position,roster_membership:'observed',active_status:null,roster_source:rosterApi,observed_at:review.observed_at,reason:d.reason,
   upstream_candidate_cap:d.candidate,contract_start:isNew?season:null,contract_end:isNew?season:null,performance_bonus_usd:d.id===8473994?1150000:null,reported_aav_usd:d.id===8473994?2000000:null};
  push('roster_observation',{...d,evidence:[...d.evidence,rosterApi]},d.legacy,d.proposed,details);
 }
 check(proposals.filter(p=>p.details.action==='add_observation').length===4,'Expected four new Dallas observations');
 check(review.extensions.length===4&&new Set(review.extensions.map(d=>d.id)).size===4,'Expected four extensions');
 for(const d of review.extensions){
  const current=prior.get(d.id);
  check(current&&seasonStart(d.start)===seasonStart(current.end_season)+1&&d.start==='2027-28'&&seasonStart(d.end)>=seasonStart(d.start),'Extension overlaps or skips current contract: '+d.id);
  push('future_extension',d,null,d.cap,{start:d.start,end:d.end,action:'record_extension_only',current_contract_end:current.end_season,current_cap:current.cap_hit_usd,reason:d.reason,season_amounts_unverified:true});
 }
 const d=review.term,current=prior.get(d.id);
 check(current?.cap_hit_usd===d.cap&&current.start_season===d.start&&current.end_season===d.end&&seasonStart(d.end)-seasonStart(d.start)+1===8,'Rantanen baseline/term mismatch');
 push('term_boundary',d,d.cap,d.cap,{action:'reject_candidate_span',old_start:d.old_start,old_end:d.old_end,correct_start:d.start,correct_end:d.end});
 check(proposals.length===75,'Expected 75 proposal rows');
 const payload={format_version:1,snapshot_batch_id:snapshot.batch_id,audit_source:review.source_run,audit_observed_at:review.observed_at,manifest:review.manifest,release_check:releaseCheck,proposals};
 return {plan_id:sha256(JSON.stringify(payload)),...payload};
}
export function planSql(plan){
 check(/^[a-f0-9]{64}$/.test(plan.plan_id),'Invalid plan ID');
 const json=JSON.stringify(plan);let tag='$review_'+sha256(json).slice(0,24)+'$';while(json.includes(tag))tag=tag.slice(0,-1)+'x$';
 return `BEGIN;
DO $guard$ BEGIN IF current_database() <> 'caplens_ci' THEN RAISE EXCEPTION 'Disposable CI database required'; END IF; END $guard$;
CREATE TEMP TABLE review_payload(doc jsonb NOT NULL) ON COMMIT DROP;
INSERT INTO review_payload VALUES (${tag}${json}${tag}::jsonb);
INSERT INTO caplens_stage.review_plans(plan_id,snapshot_batch_id,payload)
SELECT doc->>'plan_id',doc->>'snapshot_batch_id',doc FROM review_payload ON CONFLICT DO NOTHING;
DO $guard$ BEGIN
 IF EXISTS (SELECT 1 FROM review_payload p JOIN caplens_stage.review_plans r ON r.plan_id=p.doc->>'plan_id' WHERE r.payload<>p.doc) THEN RAISE EXCEPTION 'Review plan collision'; END IF;
END $guard$;
INSERT INTO caplens_stage.review_proposals(plan_id,kind,nhl_player_id,season,name,legacy_cap_hit_usd,proposed_cap_hit_usd,evidence_urls,details,review_state)
SELECT doc->>'plan_id',r.* FROM review_payload,jsonb_to_recordset(doc->'proposals') AS r(kind text,nhl_player_id bigint,season text,name text,legacy_cap_hit_usd bigint,proposed_cap_hit_usd bigint,evidence_urls jsonb,details jsonb,review_state text)
ON CONFLICT DO NOTHING;
DO $guard$ BEGIN
 IF EXISTS (SELECT 1 FROM review_payload p WHERE jsonb_array_length(p.doc->'proposals')<>(SELECT count(*) FROM caplens_stage.review_proposals r WHERE r.plan_id=p.doc->>'plan_id')) THEN RAISE EXCEPTION 'Review count mismatch'; END IF;
END $guard$;
COMMIT;
`;
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const [snapshotPath,externalPath,out]=process.argv.slice(2);
 check(snapshotPath&&externalPath&&out,'Usage: node prepare-review-plan.mjs SNAPSHOT.json EXTERNAL.json NEW_OUTPUT_DIR');
 const review=readReview(),snapshot=JSON.parse(readFileSync(snapshotPath)),external=JSON.parse(readFileSync(externalPath));
 const plan=buildPlan(review,snapshot,checkRelease(review,external));
 mkdirSync(out);
 writeFileSync(join(out,'review-plan.json'),JSON.stringify(plan,null,2)+'\n',{flag:'wx'});
 writeFileSync(join(out,'load-review.sql'),planSql(plan),{flag:'wx'});
 console.log('REVIEW_RELEASE '+JSON.stringify(plan.release_check));
 for(const p of plan.proposals) console.log('REVIEW_PROPOSAL '+JSON.stringify(p));
}
