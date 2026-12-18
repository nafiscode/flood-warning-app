/*
 * A drill in force stops the alarm's own drill (the owner, 14 Dec 2026).
 *
 * `auto_alarm_check()` skips a zone or dam when "something of this level or worse is already in
 * force" over it. Until now that test looked at real alerts only (`not al.is_drill`), so while the
 * alarm runs in drill mode a person's Evacuate drill did not stop it: the alarm published its own
 * Warning drill beside it, two drills in force over the same ground
 * (tests/rls/alert-chain.test.ts, "is not raised at all while something equal or higher is in
 * force").
 *
 * The rule is now:
 *   - a real alert in force stops the alarm, in either mode (unchanged);
 *   - a drill in force stops the alarm only while the alarm itself is in drill mode.
 * A drill never stops a real alarm, and the alarm's drill never goes out beside a real alert of
 * this level or worse. This is the never-across rule `auto_alarm_chain()` already keeps for which
 * alert a step up carries on from, except that a real alert still outranks a drill.
 *
 * Nothing else moves. The all-clear's own test of "a person has since issued something at this
 * level or worse" still looks at real alerts only.
 *
 * The function is patched where it stands rather than rebuilt from a copy: the two lines are
 * replaced in the live definition, and the migration refuses to run if they are not found exactly
 * twice, so a definition changed since 20261205160000_a8_alarm_watch is never silently reverted.
 */
do $$
declare
  def text := pg_get_functiondef('public.auto_alarm_check()'::regprocedure);
  old_text constant text := E'and not al.is_drill\n'
    || E'         and public.alert_rank(al.level) >= public.alert_rank(r.level)\n'
    || E'         and al.issued_at > now() - interval ''48 hours''';
  new_text constant text := E'and (not al.is_drill or v_drill)\n'
    || E'         and public.alert_rank(al.level) >= public.alert_rank(r.level)\n'
    || E'         and al.issued_at > now() - interval ''48 hours''';
  found integer;
begin
  found := (length(def) - length(replace(def, old_text, ''))) / length(old_text);
  if found <> 2 then
    raise exception 'auto_alarm_check(): expected the in-force guard twice (gauges and dams), found %',
      found;
  end if;
  execute replace(def, old_text, new_text);
end $$;

comment on function public.auto_alarm_check() is
  'The automated alarm (safety rule 2). A zone or dam is skipped while an alert of the level it '
  'would raise, or worse, is in force over it: a real alert in either mode, a drill only while '
  'the alarm is in drill mode (14 Dec 2026).';
