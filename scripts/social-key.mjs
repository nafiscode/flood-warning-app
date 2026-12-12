// Set the YouTube key of the social flood feed (A20):
//
//   npm run social:key -- <YouTube Data API v3 key>
//
// The free key comes from the Google Cloud project you already use (APIs & Services → Credentials
// → Create credentials → API key), with the YouTube Data API v3 enabled. Restrict it to that one
// API. It is stored in `social_feed_key`, which no browser role can read; only the hourly job
// inside the database uses it. Run it again to replace the key, and `-- --clear` to take it away,
// which stops the hourly search (links pasted by admins keep working).
//
// The key is never printed, and it is not kept in .env.local: the database is the only place it
// lives, so a laptop that is lost does not hold it.
import { readFileSync } from "node:fs";
import pg from "pg";

const arg = (process.argv[2] ?? "").trim();
const clearing = arg === "--clear";
if (!clearing && !/^[A-Za-z0-9_-]{20,100}$/.test(arg)) {
  console.error("Usage: npm run social:key -- <YouTube API key>   (or -- --clear)");
  process.exit(1);
}

const env = {};
for (const line of readFileSync(".env.local", "utf8").split(/\r?\n/)) {
  const i = line.indexOf("=");
  if (i > 0)
    env[line.slice(0, i).trim()] = line
      .slice(i + 1)
      .trim()
      .replace(/^["']|["']$/g, "");
}
if (!env.SUPABASE_DB_URL) {
  console.error("SUPABASE_DB_URL must be in .env.local");
  process.exit(1);
}

const db = new pg.Client({
  connectionString: env.SUPABASE_DB_URL,
  ssl: { rejectUnauthorized: false },
});
await db.connect();
try {
  if (clearing) {
    await db.query("delete from public.social_feed_key");
    console.log("The YouTube key is gone. The hourly search will do nothing until one is set.");
  } else {
    await db.query(
      `insert into public.social_feed_key (id, youtube_key) values (true, $1)
       on conflict (id) do update set youtube_key = excluded.youtube_key, updated_at = now()`,
      [arg],
    );
    console.log("The YouTube key is set. The hourly search runs at 17 minutes past each hour.");
  }
} finally {
  await db.end();
}
