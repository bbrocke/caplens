// Read-only audit. No database connection or promotion.
import fs from 'node:fs';
const [batchPath] = process.argv.slice(2);
const batch=JSON.parse(fs.readFileSync(batchPath,'utf8'));
const legacyDallas=[{"nhl_player_id":8484938,"full_name":"Arttu Hyry","season_status":"active","team":"DAL"},{"nhl_player_id":8479193,"full_name":"Casey DeSmith","season_status":"active","team":"DAL"},{"nhl_player_id":8476278,"full_name":"Colin Blackwell","season_status":"active","team":"DAL"},{"nhl_player_id":8476902,"full_name":"Esa Lindell","season_status":"active","team":"DAL"},{"nhl_player_id":8479979,"full_name":"Jake Oettinger","season_status":"active","team":"DAL"},{"nhl_player_id":8480027,"full_name":"Jason Robertson","season_status":"active","team":"DAL"},{"nhl_player_id":8484829,"full_name":"Justin Hryckowian","season_status":"active","team":"DAL"},{"nhl_player_id":8478476,"full_name":"Kyle Capobianco","season_status":"active","team":"DAL"},{"nhl_player_id":8483425,"full_name":"Lian Bichsel","season_status":"active","team":"DAL"},{"nhl_player_id":8475168,"full_name":"Matt Duchene","season_status":"active","team":"DAL"},{"nhl_player_id":8478420,"full_name":"Mikko Rantanen","season_status":"active","team":"DAL"},{"nhl_player_id":8480036,"full_name":"Miro Heiskanen","season_status":"active","team":"DAL"},{"nhl_player_id":8480878,"full_name":"Nils Lundkvist","season_status":"active","team":"DAL"},{"nhl_player_id":8480840,"full_name":"Oskar Bäck","season_status":"active","team":"DAL"},{"nhl_player_id":8476889,"full_name":"Radek Faksa","season_status":"active","team":"DAL"},{"nhl_player_id":8478449,"full_name":"Roope Hintz","season_status":"active","team":"DAL"},{"nhl_player_id":8479351,"full_name":"Sam Steel","season_status":"active","team":"DAL"},{"nhl_player_id":8481581,"full_name":"Thomas Harley","season_status":"active","team":"DAL"},{"nhl_player_id":8474574,"full_name":"Tyler Myers","season_status":"active","team":"DAL"},{"nhl_player_id":8475794,"full_name":"Tyler Seguin","season_status":"active","team":"DAL"},{"nhl_player_id":8482740,"full_name":"Wyatt Johnston","season_status":"active","team":"DAL"}];
const old=new Map(batch.claims.filter(x=>x.source!=='ehlersio'&&x.season==='2026-27').map(x=>[x.nhl_player_id,x]));
const candidates=batch.claims.filter(x=>x.source==='ehlersio'&&x.season==='2026-27');
const byPlayer=new Map();
for(const c of candidates) byPlayer.set(c.nhl_player_id,[...(byPlayer.get(c.nhl_player_id)??[]),c]);
const slim=c=>({cap:c.cap_hit_usd,aav:c.aav_usd,team:c.raw?.contract?.team??null,name:c.raw?.contract?.player_name??c.raw?.name??null,start:c.start_season,end:c.end_season,term:c.term_years,observed:c.observed_on,source:c.source,urls:c.source_urls,key:c.record_key,tier:c.raw?.season?.best_tier??null,signed:c.raw?.contract?.signed_at??null,flags:c.raw?.contract?.flags??null});
const discrepancies=candidates.filter(c=>old.has(c.nhl_player_id)&&c.cap_hit_usd!==null&&old.get(c.nhl_player_id).cap_hit_usd!==c.cap_hit_usd)
 .map(c=>({id:c.nhl_player_id,prior:slim(old.get(c.nhl_player_id)),candidate:slim(c),candidateCount:byPlayer.get(c.nhl_player_id).length,delta:c.cap_hit_usd-old.get(c.nhl_player_id).cap_hit_usd}));
const api='https://api-web.nhle.com/v1/roster/DAL/current';
let roster=[], rosterError=null;
try {
 const response=await fetch(api,{signal:AbortSignal.timeout(30000)});
 if(!response.ok)throw Error('HTTP '+response.status);
 const data=await response.json();
 roster=['forwards','defensemen','goalies'].flatMap(group=>{
   if(!Array.isArray(data[group]))throw Error('Missing roster group '+group);
   return data[group].map(p=>({id:p.id,name:[p.firstName?.default,p.lastName?.default].filter(Boolean).join(' '),position:p.positionCode,group}));
 });
 if(roster.length===0||roster.some(p=>!Number.isSafeInteger(p.id))||new Set(roster.map(p=>p.id)).size!==roster.length) throw Error('Invalid roster evidence');
} catch(error) {rosterError=String(error);roster=[];}
const currentIds=new Set(roster.map(p=>p.id)), legacyIds=new Set(legacyDallas.map(p=>p.nhl_player_id));
const rosterRows=roster.map(p=>({...p,inLegacyDallas:legacyIds.has(p.id),prior:old.has(p.id)?slim(old.get(p.id)):null,candidates:(byPlayer.get(p.id)??[]).map(slim),rosterCorrection:batch.roster.find(r=>r.nhl_player_id===p.id)??null}));
const absent=rosterError?[]:legacyDallas.filter(p=>!currentIds.has(p.nhl_player_id));
console.log('AUDIT_SUMMARY '+JSON.stringify({batchId:batch.batch_id,manifest:batch.manifest,discrepancies:discrepancies.length,uniqueDiscrepancyIds:new Set(discrepancies.map(x=>x.id)).size,rosterSource:api,rosterError,rosterCount:roster.length,priorDallasCount:legacyDallas.length,added:rosterRows.filter(p=>!p.inLegacyDallas).length,absent:absent.length,observedAt:new Date().toISOString()}));
for(const row of discrepancies) console.log('AUDIT_DISCREPANCY '+JSON.stringify(row));
for(const row of rosterRows) console.log('AUDIT_ROSTER '+JSON.stringify(row));
for(const row of absent) console.log('AUDIT_ABSENT '+JSON.stringify(row));
if(rosterError)process.exitCode=1;
