# The map opens the gauge that set off an alert: design

## Intent
When a rising river sets off an alert, someone on the map sees that gauge's details on a laptop or a
phone without finding and tapping it.

## Approaches
1. The gauge drawing inside the alert card (home screen and map). No tap and no page jump, but it
   adds a second copy of the gauge details and makes the alert card longer.
2. The map opens its own gauge panel. One copy of the details; on a phone the panel is below the
   map, and the home screen is unchanged.

**Chosen: 2** (owner, 20 Dec 2026). Claude had recommended 1.

## What happens
- On the map page, while a Watch, Warning or Evacuate with a recorded river gauge is in force, the
  gauge panel is open on that gauge when the page arrives. The map frames the gauge together with
  the reader's own place, and lights the gauge.
- On a laptop the panel is in the right-hand rail (the rail opens and scrolls to it). On a phone the
  page scrolls once to the panel.
- The panel says, above the drawing, that this gauge set off the alert, with the level as
  icon + text + colour. The full alert stays in the list of alerts.
- Several triggering gauges: the most severe opens first (then the reader's own area, then the
  newest), and previous / next walks through them.

## When it stays out of the way
- The reader has already tapped something or scrolled, or arrived by a link that asks for something
  else (a dam, a feature, a flood report).
- Each alert opens its gauge once per visit. Closing it or choosing something else is final; a new
  alert (a step up is a new alert) opens again.
- Only alerts in the province the map is showing. Others keep the existing "also in force in other
  provinces" line.
- All-clear, admin-written alerts, dam and reservoir alerts: nothing opens (no river gauge recorded).
- The alert status or the gauges cannot load: the map behaves as it does today.
- A drill opens its gauge too, and is marked as a drill.

## Not doing
The home screen. A copy of the gauge inside the alert card. Any change to when alerts are issued.

## Data
`public_alert_status()` adds the station code to `details` for `auto_alarm` alerts
(`signals_snapshot ->> 'gauge'`). Gauges and their readings are already public. Alerts already in
force carry the code, so they work once the migration is applied. Diff the live function definition
before replacing it.

## Testing
Unit tests for which gauge opens (and when none does); an RLS test for the new field; e2e at phone
and laptop widths.
