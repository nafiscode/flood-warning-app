# Downstream alarm corroboration: admin-only shadow review

This branch is intentionally non-dispatching. The authenticated existing alert card shows a
new read-only review alongside original warning reason, level, action and timestamp. It
uses current public gauge status already retrieved by the admin page; no additional private
data, notification, engine, threshold, alert SQL, expiry, or area changes are made.

The present research mapping records the documented direct X.274 -> X.119A reach (RID),
while X.119 remains a candidate, and X.184, X.199 and X.273 remain candidate downstream
stations for SKN003. No operational link is marked reviewed. Current gauge observations,
3-hour change and freshness are displayed; missing data is not zero. The automatically
published existing alert does not by itself establish conditions are noncritical. A fresh
measured crossing of the bank/evacuation line or Evacuate preserves the critical pathway;
all other cases show urgent review pending critical assessment and calibration. A lack of
immediate rise downstream does not establish safety. The corroboration engine is pure,
with false dispatch flags, and only fictional fixtures provide calibrated thresholds or
reviewed scopes.

The 14-day exploratory review identified three SKN003 warning peaks on Dec 12, 16 and 23,
and one X.274 Watch on Dec 23; government RID material establishes X.274 to X.119A as an
approximately 42 km reach with historical delay varying 10-42 hours. This is insufficient to
decide false alarms. Independent source observations and longer event/non-event hindcast
are needed to calibrate useful rate, lead time and escalation windows. The upstream gauge
may approach its bank before downstream stations respond. Do not hold critical, manual,
official, imminent or independent protective warnings.

Before considering dispatch: verify gauge anchors and river flow topology (including
X.184 -> X.199 and further direction), obtain matching D8, DEM, hazard raster and
tambon geographic coverage; account for local floodplain, backwater, confluences,
reservoirs and tides, and retain unresolved areas. Establish independently validated
noncritical classification, history sufficient for a calibrated rate, time-aligned
source measurements and quality; compare known flood and non-flood events, measured lag,
false positives, false negatives and actionable lead times; design explicit admin escalation
and review deadline, test missing data and drills in staging, and obtain owner review.
No area may be removed based on the historical path-only inventory.

This branch is not a release of the alarm policy. Do not merge it as routing logic; only
the observational shadow panel is available for owner review. No live synthetic alerts.
