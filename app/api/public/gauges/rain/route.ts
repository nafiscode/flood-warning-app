import type { NextRequest } from "next/server";
import { nearbyThaiWaterRain, parseThaiWaterRain, THAIWATER_PROVINCES, thaiWaterRainUrl } from "@/lib/thaiwater-rain";
import { unavailable } from "@/lib/supabase/public";
import { USER_AGENT } from "@/lib/weather";

const CACHE="public, max-age=0, s-maxage=900, stale-while-revalidate=900, stale-if-error=1800";

/** Read-only public data. Fixed province URLs, cached independently; only return nearby,
 * sanitized observations for this public gauge. Never access alert rules or any database.
 */
export async function GET(req:NextRequest) {
  const q=req.nextUrl.searchParams;
  const lat=Number(q.get("lat")),lon=Number(q.get("lon")),code=q.get("code")||null;
  if(!q.has("lat") || !q.has("lon") || !Number.isFinite(lat) || !Number.isFinite(lon) ||
    lat<5 || lat>8 || lon<99 || lon>103 || (code && !/^[A-Za-z0-9._-]{1,40}$/.test(code))) return unavailable(400);
  const responses=await Promise.allSettled(THAIWATER_PROVINCES.map(async province=>{
    const r=await fetch(thaiWaterRainUrl(province),{headers:{"User-Agent":USER_AGENT,Accept:"application/json"},signal:AbortSignal.timeout(8_000),next:{revalidate:900}});
    if(!r.ok) throw new Error("rain feed unavailable");
    const raw:unknown=await r.json();
    if(!raw || typeof raw!=="object" || !("result" in raw) || raw.result!=="OK" || !("data" in raw) || !Array.isArray(raw.data)) throw new Error("invalid rain feed");
    return parseThaiWaterRain(raw);
  }));
  const ok=responses.filter(r=>r.status==="fulfilled");
  if(!ok.length) return unavailable();
  const now=Date.now();
  const stations=nearbyThaiWaterRain(ok.flatMap(r=>r.value),{lat,lon,code},now);
  return Response.json({stations,checkedProvinces:ok.length},{headers:{"Cache-Control":CACHE}});
}
