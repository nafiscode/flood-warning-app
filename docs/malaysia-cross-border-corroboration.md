# Cross-border corroboration (shadow / operator review only)

Owner request, 30 Dec 2026: when Malaysian information supports Thai data
for the relevant zone, add confidence in the local decision. Do not make a
foreign observation an independent trigger, a mandatory prerequisite, an
escalation, a Return decision, a coverage change, or a reason to delay an
existing Thai warning, bank crossing or authority instruction.

## Verified candidate and limits

RID's 2024 field report §4.2 describes X.119A on the railway bridge across
the Golok border reach, with different elevations/protection on the two
banks. DID's Rantau Panjang station (0740121WL, national API _DPMS0003,
DPMS0003) is near the same reach. Both are independent measurements of a
shared river, not independent proof of flooding on the Thai bank. Use
their own thresholds, not numerical stage differences.

- RID reference:
  https://water.rid.go.th/hyd/Report/2567/รายงานออกสนาม_สงขลา-ใต้ออกล่าง_2567.pdf#page=56
- DID reference:
  https://infobanjirjpskelantan.water.gov.my/WaterLevel/District/7
- Official JPS table:
  https://publicinfobanjir.water.gov.my/index.php/aras-air/data-paras-air/aras-air-data/?state=KEL&district=ALL&station=ALL
- Kedah official 2020 DID report describes the Sungai Kedah river draining
  toward the Strait of Malacca. Border geography alone does not establish
  a link to Khlong U-Taphao, Satun or other Thai alert areas.
  https://www.water.gov.my/jps/modules_resources/bookshelf/Laporan_Tahunan_JPS_2020_-241220/Laporan_Tahunan_JPS_2020_-241220.pdf#page=112

At the 30 Dec 2026 check, X.119A was 8.20 m at 15:00 ICT with a 3-hour
change of -0.07 m (provisional Watch 7.80, Warning 8.80, bank 9.30).
On-demand official JPS Rantau Panjang was 8.42 m at 16:45 MYT (=15:45
ICT), above its published 8.00 m Warning, falling from the earlier
observation. This is an example of mutually elevated conditions, not a
new rise or proof of Thai inundation. The licensed national JSON remained
dated 23 Feb 2024 with internally inconsistent warning threshold
5.00 below alert threshold 7.00. Do NOT automatically use it; the new
review says stale/unavailable. Official JPS pages are manual external
links only; no scraping/redistribution.

## Proposed guard (admin-only, no dispatch)

- Exact X.119A in the unique current `kolok` zone and Rantau Panjang station
  only. Jenob and Kuala Jambu are other reach context. Perlis and Kedah,
  neighboring weather/rainfall remain regional context until drainage
  connectivity, station-specific timing and calibration are verified.
- Existing admin-only read RPCs for local gauge observations and limits.
  Reject missing, duplicated, malformed, future, suspicious or over-one-hour-old observations, invalid/inconsistent thresholds and uncertain
  local bank. Provisional Thai levels display as provisional, not positive
  trigger evidence.
- The open JSON must contain the exact current reference identity and station
  alert/warning/danger levels (7, 8, 9 m verified in the source table on 30
  Dec); otherwise do not count it. Review source metadata if station levels
  change. The existing 1-hour freshness rule plus a conservative pairing
  window of one hour yields review-only same-reach evidence, not a calibrated
  lead time. Thai >= its own Watch and Malaysian >= its own Alert supports
  Watch review; Thai >= its own Warning requires Malaysian >= its own
  Warning. Local critical crossing is never dependent on foreign support.
- Missing or nonmatching evidence is neutral (not safe, no veto). No
  database writes, alerts, dispatch, notification paths, cron, thresholds
  or zone definitions changed. No auto reliance on weather forecasts or
  isolated rain gauges. Before any production decision logic change,
  obtain a current licensed station series, replay floods AND uneventful
  wet periods with synchronized time windows, confirm station-specific
  alert lines and local extent, assess false positives/negative risk,
  then explicitly approve the actual rule and rollout.
