# Friday handoff: Malaysian stations on the existing Jaga Live Map

Nafis requested on 30 Dec 2026: "Maybe we can add them to our Live map as
well? you can tell claude code in the same repo to do that".

Please continue the existing Jaga repo/session, not another repo/worktree.
Jarvis's changes are on `dot/malaysia-monitoring-reference`; review that
branch and latest remote main. The admin monitor already includes Kelantan,
Perlis and Kedah. Cross-border same-reach review is a separate, non-dispatching
feature. Do not deploy, merge, change public warnings or thresholds without
Nafis's approval.

## Deliver the map feature

- Add an optional, default-off layer titled "Malaysia · reference stations"
  (Thai and Malay translations too). Reuse the existing map layer control
  patterns. Clearly distinguish it as a cross-border reference, NOT Malaysian
  service coverage, Thai warning areas, or an authoritative Jaga alert.
- Pull station IDs/coordinates and attribution from the licensed government
  open API (data.gov.my); reuse the reviewed station allowlist for Kelantan,
  Perlis and Kedah. Use river stage and observed rainfall only when the
  individual record is fresh/valid, ATS and timezone unambiguous, and
  appropriate for the sensor type. The API checked 30 Dec 2026 is stale
  since 23 Feb 2024; never plot a stale/historical marker. If no current station readings exist,
  show a layer-wide "Live Malaysian data unavailable" message with JPS links.
  Maximum observation age: 60 minutes (source commonly updates every 15 min).
  Do not show cached or historical values, even if the HTTP request just succeeded. No website
  scraping, embedding or redistribution from the JPS pages; link official
  sources for on-demand review. Data.gov.my attribution CC BY 4.0.
- Use neutral distinct symbols (e.g. hollow outlined marker for foreign river
  sensors, a distinct rain symbol), not Jaga alert colours. Popup: name,
  country/state, sensor type, source, timestamp normalized to Thai time,
  freshness and valid observation; no foreign warning labels or inferred
  Thai flood extent. Do not overload the ordinary nearest Thai gauge,
  search, alert polygons, SOS, push, home safety cards, warning coverage,
  alert scoring or auto-return logic. Do not enlarge service-zone masks.
- Rantau Panjang is the verified same-river reference near Thai X.119A.
  Jenob/Kuala Jambu remain other reaches, and Perlis/Kedah remain regional
  context until direct Thai catchment and paired historical timing are
  validated. MET Malaysia weather advisories are weather context only.
- Review the exact current map entry point, source cache and API access;
  isolate failures so existing Thai map remains functional. Request only
  on demand and respect API rate limits. Verify map bounds, mobile toggle,
  marker styles, legend, popups, no current readings, missing/expired,
  invalid and future data, no mixing with Thai gauge filters, three
  locales, and regression tests without production credentials or live
  dispatch. Start with admin/dev preview and confirm explicitly before
  releasing the public layer.

This is a requested implementation handoff to Friday. If the current
Claude Code account is not signed in, Nafis can resume his original Jaga
session and ask Friday to read this file. No new repo is needed.
## Latest owner clarification: live readings only

At 12:02 Riyadh Nafis specifically said Malaysian river gauges must be live
monitoring, not historical. The current official JPS website has recent
observations, but its copying/republication terms require written permission.
The national open API is still stale. No verified, current, licensed
machine-readable alternative has been found. Do not release an empty layer
as a working live gauge integration or present a modelled river forecast
as an observed gauge. Build/testing may use synthetic fixtures ONLY; enable
production public points only when a verified licensed live feed is available.
DID's official data access procedure:
https://www.water.gov.my/index.php/pages/view/857
Do not contact the department on Nafis's behalf without authorization.
