# Automatic gauge alert review: follow-up engineering handoff

This review worktree only changes web presentation and read-only console evidence. It does not
change the stored alert, protective action, publication, severity, expiry, recipient, threshold,
or channel. No production data or credentials are needed for its unit tests.

The current gauge alarm uses two confirming readings. The formatted published reason includes
the last observation and threshold, not a separate forecast. Its generic manual template reason
may imply forecast information not provided by the gauge. Display factual evidence, retain
original audit reason, and keep protective instructions. A crossing alone does not establish
inundation in each notified tambon.

Next, use the existing 2026-12-20 per-gauge warning areas design: review each gauge and
associated tambon with hydrology/geography and locally reviewed historical events. Hindcast
known flood and non-flood periods, including normal high-water/tidal/release variations,
missing/out-of-order readings, and independently verified impacts. Record issue lead time,
missed events, false positives, stale coverage and geographic overreach. Review individual
events from the audit log against timestamped source readings and station-specific thresholds,
including provisional flags and bank margins; do not change live coverage or suppress
alerts based on an unreviewed hindcast.

Before any publication/template migration, obtain the currently deployed function definition
and schema from an authorised read-only inspection; review changes separately. Create distinct
auto-only reviewed messages in Thai/Malay/English for future LINE and web publication; never
reuse the misleading manual forecast text or rewrite historic audit records. Validate on
fictional fixtures and an isolated non-production database; require operator sign-off for
any production migration or alert-routing changes.
