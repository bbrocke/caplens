import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fromSnapshot,fromUpstream,makeBatch,loaderSql,seasonStart} from './prepare-season-staging.mjs';
const read = n=>JSON.parse(readFileSync(new URL('../../lib/'+n+'.json',import.meta.url)));
const source='https://example.test/contract';
const snapshot = () => fromSnapshot(read('reported-contract-seasons'),read('verified-contract-seasons'),read('current-roster-corrections'));
const sample = {nhlPlayerId:12,season:2026,startSeason:'2026-27',endSeason:'2028-29',termYears:3,capHit:1000000,aav:null,source,fetchedAt:'2026-09-06'};
const contract={contract_key:'abc',player_id:12,start_season:'2026-27',end_season:'2028-29',term_years:3,cap_hit_usd:9000000,aav_usd:9000000};
const row={contract_key:'abc',season:'2026-27',cap_hit_usd:1000000,aav_usd:null,source_ids:'s1'};
const sources=[{source_id:'s1',url:source}],timestamp={updated_at:'2026-12-19T12:00:00Z'};
const upstream=(r=row,c=contract,s=sources)=>fromUpstream([c],[r],s,timestamp);

test('real checked-in snapshot: 691 IDs, 606 reported, 85 individually reviewed, 25 corrections',()=>{
 const x=snapshot(); assert.equal(x.claims.length,691); assert.equal(new Set(x.claims.map(r=>r.nhl_player_id)).size,691);
 assert.equal(x.claims.filter(r=>r.review_state==='reported').length,606);
 assert.equal(x.claims.filter(r=>r.aav_usd===null).length,606);
 assert.equal(x.claims.filter(r=>r.review_state==='individual_review').length,85);
 assert.equal(x.roster.length,25); assert.equal(x.roster.filter(r=>r.status==='unsigned_rfa').length,7);
});
test('season must be consecutive',()=>{assert.equal(seasonStart('2026-27'),2026);assert.equal(seasonStart('2026-28'),null);assert.equal(seasonStart('bad'),null);});
test('snapshot rejects duplicate player-season',()=>assert.throws(()=>fromSnapshot([sample,sample],[],[]),/Duplicate/));
test('snapshot rejects negative/zero amounts and invalid dates',()=>{
 for(const capHit of [-1,0]) assert.throws(()=>fromSnapshot([{...sample,capHit}],[],[]),/Invalid amount/);
 assert.throws(()=>fromSnapshot([{...sample,fetchedAt:'2026-02-30'}],[],[]),/provenance/);
});
test('snapshot rejects mismatched season and unsourced records',()=>{
 assert.throws(()=>fromSnapshot([{...sample,season:2029}],[],[]),/span/);
 assert.throws(()=>fromSnapshot([{...sample,source:'file:///bad'}],[],[]),/provenance/);
});
test('unsigned correction cannot coexist with accepted snapshot cap hit',()=>assert.throws(()=>fromSnapshot([sample],[],[{nhlPlayerId:12,team:'DAL',status:'unsigned_rfa',asOf:'2026-09-06',source}]),/conflicts/));
test('upstream season amount remains distinct from contract summary and preserves null AAV',()=>{
 const x=upstream(); assert.equal(x.claims.length,1); assert.equal(x.claims[0].cap_hit_usd,1000000); assert.equal(x.claims[0].aav_usd,null); assert.equal(x.claims[0].review_state,'candidate');
});
test('no season money is held even with a summary cap hit',()=>assert.ok(upstream({...row,cap_hit_usd:null}).held[0].reasons.includes('no_season_amount')));
test('unresolved identity, conflicts and missing evidence are held',()=>{
 assert.ok(upstream(row,{...contract,player_id:null}).held[0].reasons.includes('unresolved_player_or_contract'));
 assert.ok(upstream({...row,conflicts:'cap_hit_usd'}).held[0].reasons.includes('source_conflict'));
 assert.ok(upstream(row,contract,[]).held[0].reasons.includes('missing_season_provenance'));
});
test('PTO, retained-adjusted and invalid season span held',()=>{
 assert.ok(upstream(row,{...contract,contract_type:'PTO'}).held[0].reasons.includes('tryout_not_signed_contract'));
 assert.ok(upstream({...row,flags:'retained_salary_adjusted'}).held[0].reasons.includes('adjusted_or_unconfirmed_source'));
 assert.ok(upstream({...row,season:'2029-30'}).held[0].reasons.includes('invalid_or_outside_contract_span'));
});
test('duplicate upstream seasons are both quarantined',()=>{
 const x=fromUpstream([contract],[row,row],sources,timestamp);
 assert.equal(x.claims.length,0); assert.equal(x.held.length,2);
 assert.ok(x.held.every(r=>r.reasons.includes('duplicate_contract_season')));
 assert.equal(new Set(x.held.map(r=>r.record_key)).size,2);
});
test('duplicate upstream contract keys and dependent season are all held',()=>{
 const x=fromUpstream([contract,{...contract,player_id:13}],[row],sources,timestamp);
 assert.equal(x.claims.length,0); assert.equal(x.held.length,3);
 assert.ok(x.held.every(r=>r.reasons.includes('duplicate_contract_key')));
});
test('duplicate source IDs do not provide evidence',()=>{
 const x=fromUpstream([contract],[row],[...sources,{...sources[0],url:'https://example.test/other'}],timestamp);
 assert.equal(x.claims.length,0); assert.equal(x.held.length,3);
 assert.ok(x.held.some(r=>r.reasons.includes('missing_season_provenance')));
});
test('release declared row counts must match files',()=>assert.throws(()=>fromUpstream([contract],[row],sources,{...timestamp,n_contracts:2}),/Release row count mismatch/));
test('external disagreements preserved rather than replacing existing claims',()=>{
 const x=fromSnapshot([sample],[],[]), y=upstream({...row,cap_hit_usd:2000000});
 const b=makeBatch(x,y,{}); assert.equal(b.claims.length,2); assert.deepEqual(b.claims.map(r=>r.cap_hit_usd),[1000000,2000000]);
});
test('batch hash deterministic and loader targets only staging tables',()=>{
 const a=makeBatch(snapshot(),null,{input:'x'}); const b=makeBatch(snapshot(),null,{input:'x'});
 assert.equal(a.batch_id,b.batch_id);assert.notEqual(a.batch_id,makeBatch(snapshot(),null,{input:'y'}).batch_id);
 const sql=loaderSql(a); assert.match(sql,/INSERT INTO caplens_stage\.contract_claims/);
 assert.doesNotMatch(sql,/INSERT INTO public\.|UPDATE public\.|DELETE FROM public\./i);
 assert.match(sql,/ON CONFLICT \(batch_id,source,record_key\) DO NOTHING/);
});
