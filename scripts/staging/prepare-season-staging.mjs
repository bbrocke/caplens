// Offline only: generates an auditable JSON batch and a staging-only SQL loader.
// No network requests, environment credentials, or database writes.
import { createHash } from 'node:crypto';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const sha256 = value => createHash('sha256').update(value).digest('hex');
export function seasonStart(value) {
  const m = typeof value === 'string' && /^(\d{4})-(\d{2})$/.exec(value);
  return m && Number(m[2]) === (Number(m[1]) + 1) % 100 ? Number(m[1]) : null;
}
const seasonString = y => `${y}-${String((y + 1) % 100).padStart(2, '0')}`;
const positiveId = x => Number.isSafeInteger(x) && x > 0;
const money = x => x === null || (Number.isSafeInteger(x) && x > 0);
const date = x => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x)
  && !Number.isNaN(Date.parse(x)) && new Date(x).toISOString().slice(0,10) === x;
const url = x => {
  try { return typeof x === 'string' && new URL(x).protocol === 'https:'; }
  catch { return false; }
};
const arr = (x, label) => {
  if (!Array.isArray(x)) throw Error(`${label} must be an array`);
  return x;
};
const strings = x => typeof x === 'string' ? x.split(';').map(v => v.trim()).filter(Boolean) : [];
const statuses = new Set([null,'unsigned_rfa','unsigned_ufa','retired','overseas']);
const teams = new Set('ANA BOS BUF CAR CBJ CGY CHI COL DAL DET EDM FLA LAK MIN MTL NJD NSH NYI NYR OTT PHI PIT SEA SJS STL TBL TOR UTA VAN VGK WPG WSH'.split(' '));
const check = (condition, message) => { if (!condition) throw Error(message); };

export function fromSnapshot(reported, verified, corrections) {
  const seen = new Set(), claims = [], roster = [];
  for (const [dataset, rows, review] of [
    ['caplens-reported', reported, 'reported'], ['caplens-reviewed', verified, 'individual_review']
  ]) {
    for (const r of arr(rows, dataset)) {
      const key = `${r.nhlPlayerId}:${r.season}`;
      check(positiveId(r.nhlPlayerId) && Number.isSafeInteger(r.season), 'Invalid snapshot identity');
      check(!seen.has(key), `Duplicate snapshot player-season ${key}`);
      seen.add(key);
      check(seasonStart(r.startSeason) !== null && seasonStart(r.endSeason) !== null
        && seasonStart(r.startSeason) <= r.season && seasonStart(r.endSeason) >= r.season, `Invalid season span ${key}`);
      check(money(r.capHit) && r.capHit !== null && money(r.aav), `Invalid amount ${key}`);
      check(Number.isSafeInteger(r.termYears) && r.termYears > 0, `Invalid term ${key}`);
      const observed = review === 'reported' ? r.fetchedAt : r.verifiedAt;
      check(url(r.source) && date(observed), `Missing provenance ${key}`);
      claims.push({source:dataset, record_key:key, nhl_player_id:r.nhlPlayerId, season:seasonString(r.season),
        start_season:r.startSeason, end_season:r.endSeason, term_years:r.termYears,
        cap_hit_usd:r.capHit, aav_usd:r.aav, observed_on:observed,
        review_state:review, source_urls:[r.source], raw:r});
    }
  }
  const ids = new Set();
  for (const r of arr(corrections, 'corrections')) {
    check(positiveId(r.nhlPlayerId) && !ids.has(r.nhlPlayerId), 'Duplicate or invalid roster correction identity');
    ids.add(r.nhlPlayerId);
    check(statuses.has(r.status) && (r.team === null || teams.has(r.team)), 'Invalid roster correction status/team');
    check(url(r.source) && date(r.asOf), 'Missing roster provenance');
    check(!(r.status && seen.has(`${r.nhlPlayerId}:2026`)), 'Unsigned/retired/overseas correction conflicts with accepted snapshot amount');
    roster.push({record_key:String(r.nhlPlayerId),nhl_player_id:r.nhlPlayerId,season:'2026-27',
      team:r.team,status:r.status,observed_on:r.asOf,source_urls:[r.source],raw:r});
  }
  return {claims,roster,held:[]};
}

// Upstream release files are optional. Only explicit season rows qualify;
// contract summary amounts are never copied into absent season rows.
export function fromUpstream(contracts, seasons, sources, timestamp) {
  const contractMap = new Map(), sourceMap = new Map(), claims = [], held = [];
  const keyOk = value => typeof value === 'string' && value.trim().length > 0;
  const groupCounts = (rows, key) => {
    const counts = new Map();
    for (const row of rows) counts.set(key(row), (counts.get(key(row)) ?? 0) + 1);
    return counts;
  };
  const contractRows = arr(contracts,'contracts'), sourceRows = arr(sources,'sources'), seasonRows = arr(seasons,'contract_seasons');
  for (const [label, rows, expected] of [
    ['contracts',contractRows,timestamp?.n_contracts],
    ['sources',sourceRows,timestamp?.n_sources],
    ['contract_seasons',seasonRows,timestamp?.n_contract_seasons]
  ]) if (expected != null) check(Number.isSafeInteger(expected) && expected === rows.length, 'Release row count mismatch: '+label);
  const contractCounts = groupCounts(contractRows,c=>c.contract_key);
  const sourceCounts = groupCounts(sourceRows,s=>s.source_id);
  const seasonKey = r => JSON.stringify([r.contract_key,r.season]);
  const seasonCounts = groupCounts(seasonRows,seasonKey);
  function hold(kind,index,reasons,raw) {
    held.push({source:'ehlersio',record_key:kind+':'+index+':'+sha256(JSON.stringify(raw)).slice(0,24),reasons,raw});
  }
  for (const [index,c] of contractRows.entries()) {
    if (!keyOk(c.contract_key) || contractCounts.get(c.contract_key)!==1) {
      hold('contract',index,[keyOk(c.contract_key)?'duplicate_contract_key':'invalid_contract_key'],c);
    } else contractMap.set(c.contract_key,c);
  }
  for (const [index,s] of sourceRows.entries()) {
    if (!keyOk(s.source_id) || sourceCounts.get(s.source_id)!==1) {
      hold('source',index,[keyOk(s.source_id)?'duplicate_source_id':'invalid_source_id'],s);
    } else sourceMap.set(s.source_id,s);
  }
  const observed = typeof timestamp?.updated_at === 'string' ? timestamp.updated_at.slice(0,10) : '';
  check(date(observed), 'Invalid release updated_at');
  for (const [index,r] of seasonRows.entries()) {
    const c = contractMap.get(r.contract_key);
    const key = `${r.contract_key}:${r.season}`;
    if (!keyOk(r.contract_key) || seasonCounts.get(seasonKey(r))!==1) {
      hold('season',index,[keyOk(r.contract_key)?'duplicate_contract_season':'invalid_contract_key'],r);
      continue;
    }
    const y = seasonStart(r.season);
    const urls = [...new Set(strings(r.source_ids).map(id => sourceMap.get(id)?.url ?? sourceMap.get(id)?.source_url).filter(url))];
    const reasons = [];
    if (!c || !positiveId(c.player_id)) reasons.push('unresolved_player_or_contract');
    if ((contractCounts.get(r.contract_key)??0)>1) reasons.push('duplicate_contract_key');
    if (c?.player_id != null && r.player_id != null && c.player_id !== r.player_id) reasons.push('player_id_mismatch');
    if (y === null || seasonStart(c?.start_season) === null || seasonStart(c?.end_season) === null
        || y < seasonStart(c?.start_season) || y > seasonStart(c?.end_season)) reasons.push('invalid_or_outside_contract_span');
    if (c?.contract_type === 'PTO') reasons.push('tryout_not_signed_contract');
    if (strings(r.conflicts).length || strings(c?.conflicts).length) reasons.push('source_conflict');
    if (/retained_salary_adjusted|unconfirmed|player_name_ambiguous|player_id_ruled_out/.test(`${r.flags ?? ''};${c?.flags ?? ''}`)) reasons.push('adjusted_or_unconfirmed_source');
    if (!money(r.cap_hit_usd ?? null) || !money(r.aav_usd ?? null)) reasons.push('invalid_amount');
    if (r.cap_hit_usd == null && r.aav_usd == null) reasons.push('no_season_amount');
    if (!urls.length || strings(r.source_ids).some(id => !url(sourceMap.get(id)?.url ?? sourceMap.get(id)?.source_url))) reasons.push('missing_season_provenance');
    if (reasons.length) { held.push({source:'ehlersio',record_key:key,reasons,raw:{season:r,contract:c??null}}); continue; }
    claims.push({source:'ehlersio',record_key:key,nhl_player_id:c.player_id,season:r.season,
      start_season:c.start_season,end_season:c.end_season,term_years:Number.isSafeInteger(c.term_years)&&c.term_years>0?c.term_years:null,
      cap_hit_usd:r.cap_hit_usd??null,aav_usd:r.aav_usd??null,observed_on:observed,
      review_state:'candidate',source_urls:urls,raw:{season:r,contract:c}});
  }
  return {claims,held};
}

export function makeBatch(snapshot, external, manifest) {
  const payload = {format_version:1,manifest,claims:[...snapshot.claims,...(external?.claims??[])],
    roster:snapshot.roster,held:[...snapshot.held,...(external?.held??[])]};
  const batchId = sha256(JSON.stringify(payload));
  return {batch_id:batchId,...payload};
}

// JSON is dollar-quoted using a collision-checked tag; no source data can become SQL.
export function loaderSql(batch) {
  check(typeof batch.batch_id === 'string' && /^[0-9a-f]{64}$/.test(batch.batch_id), 'Invalid batch hash');
  const json = JSON.stringify(batch);
  let tag = '$stage_' + sha256(json).slice(0,24) + '$';
  while (json.includes(tag)) tag = tag.slice(0,-1) + 'x$';
  return `-- Staging only. Review target before execution. Does not reference public tables.
BEGIN;
CREATE TEMP TABLE caplens_batch_payload (batch_id text NOT NULL, doc jsonb NOT NULL) ON COMMIT DROP;
INSERT INTO caplens_batch_payload VALUES ('${batch.batch_id}',${tag}${json}${tag}::jsonb);
INSERT INTO caplens_stage.import_batches (batch_id,manifest,payload)
SELECT batch_id,doc->'manifest',doc FROM caplens_batch_payload
ON CONFLICT (batch_id) DO NOTHING;
INSERT INTO caplens_stage.contract_claims (batch_id,source,record_key,nhl_player_id,season,start_season,end_season,term_years,cap_hit_usd,aav_usd,observed_on,review_state,source_urls,raw)
SELECT batch_id,r.* FROM caplens_batch_payload,
jsonb_to_recordset(doc->'claims') AS r(source text,record_key text,nhl_player_id bigint,season text,start_season text,end_season text,term_years integer,cap_hit_usd bigint,aav_usd bigint,observed_on date,review_state text,source_urls jsonb,raw jsonb)
ON CONFLICT (batch_id,source,record_key) DO NOTHING;
INSERT INTO caplens_stage.roster_claims (batch_id,record_key,nhl_player_id,season,team,status,observed_on,source_urls,raw)
SELECT batch_id,r.* FROM caplens_batch_payload,
jsonb_to_recordset(doc->'roster') AS r(record_key text,nhl_player_id bigint,season text,team text,status text,observed_on date,source_urls jsonb,raw jsonb)
ON CONFLICT (batch_id,record_key) DO NOTHING;
INSERT INTO caplens_stage.held_claims (batch_id,source,record_key,reasons,raw)
SELECT batch_id,r.* FROM caplens_batch_payload,
jsonb_to_recordset(doc->'held') AS r(source text,record_key text,reasons jsonb,raw jsonb)
ON CONFLICT (batch_id,source,record_key) DO NOTHING;
COMMIT;
`;
}

function main() {
  const args = process.argv.slice(2);
  const option = name => { const i=args.indexOf(name); return i<0?null:args[i+1]; };
  const out = option('--out'), upstream = option('--upstream');
  check(out && !out.startsWith('--'), 'Usage: node scripts/staging/prepare-season-staging.mjs --out NEW_DIRECTORY [--upstream RELEASE_DIRECTORY]');
  const root = resolve(dirname(fileURLToPath(import.meta.url)),'../..');
  const manifest = {};
  const read = (path,label) => {const b=readFileSync(path);manifest[label]=sha256(b);return JSON.parse(b);};
  const snapshot = fromSnapshot(...['reported-contract-seasons','verified-contract-seasons','current-roster-corrections'].map(n=>read(join(root,'lib',n+'.json'),n)));
  const external = upstream ? fromUpstream(...['contracts','contract_seasons','sources','timestamp'].map(n=>read(join(upstream,n+'.json'),'upstream/'+n))) : null;
  const batch = makeBatch(snapshot,external,manifest);
  mkdirSync(out); // refuse to overwrite an existing batch directory
  writeFileSync(join(out,'batch.json'),JSON.stringify(batch,null,2)+'\n',{flag:'wx'});
  writeFileSync(join(out,'load-staging.sql'),loaderSql(batch),{flag:'wx'});
  console.log(JSON.stringify({batch_id:batch.batch_id,claims:batch.claims.length,roster:batch.roster.length,held:batch.held.length,output:out},null,2));
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
