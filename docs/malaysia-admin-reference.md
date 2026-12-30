# Malaysian cross-border monitoring (admin-only)

Route: `/[locale]/admin/signals/malaysia`; open explicitly via Admin > Signals.
Select Kelantan/Golok, Perlis or Kedah. The route checks admin role before
making any source request. It does not write to Supabase, change gauge
thresholds or geography, send notifications, or participate in
flood-warning/evaluation/return logic. No additional cron.

- National open flood-warning JSON (data.gov.my; one selected-state filter
  at a time): 52 Kelantan, 18 Perlis and 71 Kedah station records on 30 Dec 2026.
  Latest water observations respectively 23 Feb 2024 14:45, 14:45 and 14:30 MYT;
  latest rainfall in Perlis and Kedah 23 Feb 2024 14:45 MYT. No live values
  from these snapshots. Some thresholds were inconsistent. A reading older
  than 3 hours, future, offline, duplicate, invalid or missing is withheld;
  no source threshold or severity is displayed. Hourly rain is a separate
  observation, never inferred dry from missing or stale data. Do not compare
  absolute levels across station datums.
- Candidates: Kelantan Jenob/Rantau Panjang/Kuala Jambu; Perlis Sg Jarum,
  Timah Tasuh reservoir, Tebing Tinggi (rain Lubuk Sireh and Timah Tasuh);
  Kedah Sg Laka, Sg Badak and Sg Durian Burung (rain Bukit Kayu Hitam and
  Durian Burung). State/name/ID verified from open JSON. These are regional
  references; no verified hydrological connection to Thai warning zones.
- Official JPS state water/rainfall tables, Rantau Panjang 24-hour level and
  Jenob rainfall pages are links, not embedded or scraped. JPS website's
  copyright notice restricts copying/republication without written permission:
  https://publicinfobanjir.water.gov.my/perkhidmatan/maklum-balas/?lang=en
- MET Malaysia open weather warning JSON: only active timestamp-valid
  advisories mentioning the selected state or nearby locations. No
  absence-based safe status; the source text may cover more regions and is not
  a Thai flood warning. Attribution:
  https://developer.data.gov.my/realtime-api/weather.en (CC BY 4.0),
  https://developer.data.gov.my/faq.
- Both fixed open API URLs use a six-second timeout and five-minute
  Next fetch revalidation. Navigation does not prefetch additional states.
  No API key, user information or JPS page fetching. MYT (UTC+08:00) is
  explicit for naive source timestamps.
- Unit coverage: stale and future timestamps, invalid/duplicate/offline
  stations, selected state, rainfall zero vs missing, regional weather
  relevance, expiry, source failures, three locales, admin guard before
  external reads.

Keep regional observations separate from Jaga Thai gauges and safety logic.
Future permanent JPS telemetry integration needs written permission or an
explicitly licensed current source.
