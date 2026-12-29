// Write pipeline/out/basins/zones.json, the input of `python -m basins areas`: each warning zone's
// tambons and its river gauges (code, armed, position). Read-only; reads SUPABASE_DB_URL from the
// environment or .env.local:
//   node scripts/export-gauge-zones.mjs
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "pg";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
let url = process.env.SUPABASE_DB_URL;
const envFile = join(repo, ".env.local");
if (!url && existsSync(envFile)) {
  const line = readFileSync(envFile, "utf8").match(/^SUPABASE_DB_URL\s*=\s*(.+?)\s*$/m);
  url = line?.[1].replace(/^["']|["']$/g, "");
}
if (!url) {
  console.error("SUPABASE_DB_URL is missing (environment or .env.local).");
  process.exit(2);
}

const db = new Client({ connectionString: url });
await db.connect();
try {
  await db.query("begin transaction read only");
  const r = await db.query(`
    select z.basin,
           array(select t.tambon_code from public.warning_zone_tambons t
                  where t.zone_id = z.id order by 1) as tambons,
           json_agg(json_build_object(
             'code', s.code, 'armed', coalesce(a.enabled, false),
             'lon', extensions.st_x(s.point), 'lat', extensions.st_y(s.point)
           ) order by s.code) as gauges
      from public.warning_zones z
      join public.stations s on s.zone_id = z.id and s.source = 'thaiwater'
      left join public.auto_alarm_gauges a on a.station_id = s.id
     group by z.id, z.basin
     order by z.basin`);
  await db.query("rollback");
  const path = join(repo, "pipeline", "out", "basins", "zones.json");
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(r.rows, null, 1));
  console.log("wrote", path, "zones:", r.rows.length);
} catch (e) {
  console.error("FAILED:", e.message);
  process.exitCode = 1;
} finally {
  await db.end();
}
