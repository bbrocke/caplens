// Read-only Dallas pilot. Run: npx tsx scripts/audit-team.ts
// Requires existing .env.local; no database writes or third-party packages added.
import { loadEnvConfig } from "@next/env";
import { createClient } from "@supabase/supabase-js";
loadEnvConfig(process.cwd());
const TEAM = "DAL";
const SEASON = "2026-27";
const RELEASE = "https://github.com/ehlersio/nhl-contracts/releases/download/contracts/";
type Row = Record<string, unknown>;
async function json(url: string): Promise<unknown> {
  const response = await fetch(url, { signal: AbortSignal.timeout(90000) });
  if (!response.ok) throw new Error("HTTP " + response.status + " for " + url);
  return response.json();
}
function rows(value: unknown, name: string): Row[] {
  if (!Array.isArray(value) || !value.length || value.some(r => !r || typeof r !== "object")) throw new Error("Invalid or empty " + name);
  return value as Row[];
}
function money(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
}
function season(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const m = /^(\d{4})-(\d{2})$/.exec(value);
  return m && (Number(m[1]) + 1) % 100 === Number(m[2]) ? Number(m[1]) : null;
}
function conflict(row: Row): boolean { return typeof row.conflicts === "string" ? row.conflicts.trim().length > 0 : Array.isArray(row.conflicts) ? row.conflicts.length > 0 : row.conflicts != null && row.conflicts !== false; }
async function main() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error("Missing existing public Supabase URL or anon key.");
  const db = createClient(url, key, {auth:{persistSession:false,autoRefreshToken:false}});
  const before = await json(RELEASE + "timestamp.json");
  const [rosterRaw, contractRaw, seasonRaw] = await Promise.all([
    json("https://api-web.nhle.com/v1/roster/" + TEAM + "/current"),
    json(RELEASE + "contracts.json"), json(RELEASE + "contract_seasons.json")
  ]);
  const after = await json(RELEASE + "timestamp.json");
  if (JSON.stringify(before) !== JSON.stringify(after)) throw new Error("Provider release changed during download; retry.");
  const updated = (after as Row)?.updated_at;
  if (typeof updated !== "string" || !Number.isFinite(Date.parse(updated))) throw new Error("Missing provider freshness timestamp.");
  if (Date.now() - Date.parse(updated) > 48 * 3600000 || Date.parse(updated) > Date.now() + 300000) throw new Error("Provider timestamp outside allowed freshness window.");
  const roster = rosterRaw as Record<string, unknown>;
  const players = ["forwards","defensemen","goalies"].flatMap(k => rows(roster[k],k));
  const ids = players.map(p => Number(p.id));
  if (players.some(p => typeof p.id !== "number") || ids.some(id => !Number.isSafeInteger(id) || id <= 0) || new Set(ids).size !== ids.length) throw new Error("Invalid or duplicate NHL roster identity.");
  const contracts = rows(contractRaw,"contracts");
  const annual = rows(seasonRaw,"contract_seasons");
  if (!contracts.some(c => typeof c.contract_key === "string" && typeof c.player_id === "number") || !annual.some(c => typeof c.contract_key === "string" && typeof c.season === "string")) throw new Error("Unexpected provider schema.");
  // Include players assigned to Dallas in storage, even if absent from the live roster.
  const select = "id,nhl_player_id,full_name,teams:team_id(abbreviation),contracts(id,start_season,end_season,cap_hit,aav,source_url)";
  const team = await db.from("teams").select("id").eq("abbreviation",TEAM).single();
  if (team.error) throw new Error(team.error.message);
  const [live,stored] = await Promise.all([db.from("players").select(select).in("nhl_player_id",ids),db.from("players").select(select).eq("team_id",team.data.id)]);
  if (live.error || stored.error) throw new Error(live.error?.message || stored.error?.message);
  const existing = [...new Map([...(live.data ?? []),...(stored.data ?? [])].map(p => [p.id,p])).values()] as unknown as Row[];
  const report = players.map(p => {
    const old = existing.find(x => x.nhl_player_id === p.id);
    const candidates = contracts.filter(c => c.player_id === p.id && season(c.start_season) !== null && season(c.end_season) !== null && season(c.start_season)! <= 2026 && season(c.end_season)! >= 2026 && c.contract_type !== "PTO" && c.bought_out === false);
    const chosen = candidates.length === 1 ? candidates[0] : null;
    const years = chosen ? annual.filter(y => y.contract_key === chosen.contract_key && y.season === SEASON) : [];
    const year = years.length === 1 ? years[0] : null;
    const oldContracts = (Array.isArray(old?.contracts) ? old.contracts : []) as Row[];
    const oldCurrent = oldContracts.filter(c => season(c.start_season) !== null && season(c.end_season) !== null && season(c.start_season)! <= 2026 && season(c.end_season)! >= 2026);
    const hit = year && !conflict(year) && chosen && !conflict(chosen) ? money(year.cap_hit_usd) : null;
    const aav = year && !conflict(year) && chosen && !conflict(chosen) ? money(year.aav_usd) : null;
    // These legacy summary amounts are not verified for the target season.
    const storedHit = oldCurrent.length === 1 ? money(oldCurrent[0].cap_hit) : null;
    const storedTeam = (old?.teams as Row | null)?.abbreviation ?? null;
    const review = !chosen || !year || hit === null || oldCurrent.length > 1 || (chosen && conflict(chosen)) || (year && conflict(year));
    return { nhlPlayerId:p.id, name:[(p.firstName as Row)?.default,(p.lastName as Row)?.default].join(" "), storedTeam, currentTeam:TEAM,
      storedUnverifiedSummaryCapHit:storedHit, incomingSeasonCapHit:hit, incomingAav:aav,
      unverifiedSummaryDelta:hit !== null && storedHit !== null ? hit-storedHit:null,
      startSeason:chosen?.start_season ?? null,endSeason:chosen?.end_season ?? null,
      contractKey:chosen?.contract_key ?? null, sourceIds:year?.source_ids ?? chosen?.source_ids ?? null,
      confidence:year?.best_tier ?? chosen?.best_tier ?? null, providerFlags:chosen?.flags ?? null,
      conflicts:chosen?.conflicts ?? null, annualConflicts:year?.conflicts ?? null,
      action:review?"review":!old?"propose_player_and_contract":storedTeam!==TEAM?"review_team_change":oldCurrent.length===0?"propose_new_contract":storedHit!==hit?"review_amount_change":"retain",
      candidateCount:candidates.length,annualRowCount:years.length };
  });
  const departed = existing.filter(p => (p.teams as Row | null)?.abbreviation === TEAM && !ids.includes(Number(p.nhl_player_id))).map(p => ({nhlPlayerId:p.nhl_player_id,name:p.full_name,action:"review_roster_absence"}));
  console.log(JSON.stringify({team:TEAM,season:SEASON,retrievedAt:new Date().toISOString(),providerUpdatedAt:updated,providerAgeHours:(Date.now()-Date.parse(updated))/3600000,rosterCount:players.length,storedDallasCount:stored.data?.length,knownSeasonCapHits:report.filter(r=>r.incomingSeasonCapHit!==null).length,report,departed,warning:"Read-only proposals; NHL roster membership is not proof of cap-accounting status. No writes performed."},null,2));
}
main().catch(error=>{console.error(error instanceof Error?error.message:String(error));process.exitCode=1;});
