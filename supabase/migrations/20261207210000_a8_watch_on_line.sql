/*
 * Watches go out by LINE too (the owner, 7 Dec 2026).
 *
 * `20261205160000_a8_alarm_watch` gave the alarm its Watch rung and sent it by push alone, with
 * `watch_line` off, on my reasoning that LINE's 500 messages a month should be kept for the
 * levels that ask people to move. The owner has said to turn it on, and the measurement says
 * they are right and my caution was built on the wrong number.
 *
 * What a send actually costs, measured today with `line_reach()` - the same figure the console
 * shows an admin before they publish:
 *
 *     bang_nara      16 tambons ->  3 recipients
 *     kolok          26 tambons ->  0 recipients
 *     pattani_river  76 tambons -> 17 recipients
 *     sai_buri       60 tambons -> 11 recipients
 *     u_taphao       30 tambons ->  2 recipients
 *
 * So a Watch costs between nothing and seventeen messages, not the 134 I quoted from the follower
 * count: a follower only receives an alert if a place of theirs is in its area (or they have no
 * place at all, in which case the wording names the area). 13 messages of 500 are spent this
 * month. Even a busy season of Watches cannot get near the limit, and `line_quota_usage` warns at
 * 70% and 90% regardless.
 *
 * One consequence worth naming: since 5 December an all-clear travels the roads of the alert it
 * answers, so a Watch sent by LINE now has its all-clear sent by LINE as well - roughly double
 * the figures above per episode. Still small. If that is ever not wanted, the all-clear's channels
 * are the one line to change, not this setting.
 *
 * Nothing else moves: the Watch is still graded on two fresh readings, still held when a reading
 * jumps faster than a river can, still only from a gauge an admin ticked, and `auto_alarm.line`
 * still switches LINE off for every level at once.
 */
update public.system_settings
   set value = value || jsonb_build_object('watch_line', true),
       note = note || ' `watch_line` turned on 7 Dec 2026 (owner): a Watch goes out by LINE as '
                   || 'well as push. Measured reach is 0-17 recipients a zone, against 500 '
                   || 'messages a month.'
 where key = 'auto_alarm';
