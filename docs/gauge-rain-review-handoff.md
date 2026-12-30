# Gauge rain display: read-only candidate handoff

The existing map rain animation is Open-Meteo current model weather, not observed rain.
The new gauge-only markers use that same animation, require real automatic flood Watch,
Warning or Evacuate in a fresh public status (5 minutes), and require complete current
model metadata: positive 0.1 mm or more, rain WMO code, interval, matching mm units,
UTC validity time not in the future and at most one hour old, and model grid point
within 15 km of the requested 1 km-rounded point. No evidence means no cloud, not a
declaration of dry conditions. Clouds do not alter or obscure an alert level. The marker
bottom is offset 40 CSS pixels, above the maximum 35.2-pixel half-height gauge sprite.
The existing reduced-motion rules still apply. Separate point batches preserve saved
locations and reservoir clouds. Clicking a cloud or its triggering gauge opens the
new evidence panel in Thai, Malay and English.

The panel distinguishes:

- Model point precipitation over its actual backward-looking interval, not observation
  or forecast. Source: https://open-meteo.com/en/docs (Current Weather).
- Measured ThaiWater 1h/24h rainfall, with Thailand observation time, named station,
  operator and distance. Public provincial rain24 feed; fixed province IDs 90, 94, 95, 96.
  The server caches sources, returns at most four sanitized nearby observations, prefers
  exact code with co-location within 1 km, and marks source availability. Only observations
  within 15 km and no more than 3 hours old are included; no inference from distance alone.
  Missing amounts remain missing, and zero is not a substitute. Provincial source checked
  independently for Narathiwat; response parser and network route unit-tested with synthetic
  data only.
- Independent TMD measured 24h rainfall at named weather stations within 25 km and 6 hours.
  No current rain inference from either accumulation. No claim that a nearby station is on
  the relevant upstream flow path or represents rainfall across the basin.

A catchment-average or rainfall attribution is intentionally marked insufficient evidence.
To assess it, first obtain verified upstream catchment polygons from current station
coordinates and matching flow rasters, then obtain spatial rainfall observations with
coverage and quality masks and time-aligned gauge records. Evaluate several lag windows
against independently observed normal and flood events, accounting for routing, antecedent
wetness, reservoirs, releases, tide, missing data, and uncertainty. Only then estimate
descriptive rainfall significance or model an event, and never present correlation as
causation. Rain volume across a zone cannot be inferred from one rain station or one model
point.

No alarm logic, SQL, stored alerts, severities, publication or routing changed.
No live database, real notification or production deployment performed.
