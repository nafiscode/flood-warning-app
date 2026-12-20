# Jaga (จากา): functional specification, v0.2 (28 September 2026)

Status: MVP for the 2026 flood season. Target go-live is 25 October 2026.
Open items are listed in section 14. Claude Code must ask before resolving any of them on its own.

## 1. Purpose and scope

The app helps people in Pattani, Yala, Narathiwat and Songkhla:
- understand their flood risk before the season,
- receive timely alerts,
- evacuate early to the safest nearby place,
- report flooding,
- call for help.

It lets government and volunteer responders coordinate rescues without duplication. It lets a small admin team monitor conditions, issue alerts and escalate cases.

**Built for more hazards later.** Floods come first, but the data model and UI are hazard-agnostic from day one, so flash floods, landslides, fires and earthquakes can be added later (section 13). In the MVP, those hazards appear only as "coming soon" placeholders. SOS works for any emergency from day one.

**In the 2026 MVP:**
- hazard map
- safe-place ranking
- flood reports
- SOS
- authority coordination with hero score
- admin alert console
- signal (monitoring) dashboard
- web push and LINE notifications
- offline mode
- Thai UI, with Patani Malay on critical screens
- hazard-agnostic data model, with placeholders for non-flood hazards (section 13)
- donations for app maintenance and operation, with a public transparency tab (section 12, behind a feature flag)

**Out of scope until 2027:**
- automated alert publishing
- calibrated hydrodynamic models
- ML forecasting
- native mobile apps
- resource marketplace (boats, supplies). A request for food and water (4.10) is not one: Jaga passes a person's request to a verified team and lists, holds and trades nothing.
- collecting, holding or distributing donations for people affected by disasters. The app's donations fund only the app itself (section 12). Relief fundraising would need a registered foundation and a separate legal review.
- forecasts or alerts for hazards other than river/coastal flooding (placeholders only, section 13)
- live GPS tracking of rescue teams

## 2. Coverage and warning zones

- **Admin hierarchy:** province (changwat) → district (amphoe) → subdistrict (tambon), identified by DOPA codes.
- **Provinces:** all 77 are seeded. Pattani, Yala, Narathiwat and Songkhla are `active`; the rest are `coming_soon`. The province selector shows coming-soon provinces disabled, with "Jaga doesn't cover this province yet. In an emergency call 1784 or 1669." It never shows them as safe (same rule as placeholder hazards, section 13).
- **Alerts** are issued per tambon.
- **Warning zones** are groups of tambons along a river reach, used for the signal dashboard and thresholds. The first priority zones are:
  - Pattani River: Bang Lang Dam → Yala city → Pattani
  - Kolok River: Sungai Kolok → Tak Bai
  - U-Taphao canal: Hat Yai → Songkhla Lake
  - Sai Buri, Bang Nara and Thepha follow when data allows.
- **Areas outside the priority zones** still get the hazard map, safe places, reports, SOS and manual alerts.

## 3. Roles

| Role | How to join | Sign-in | Summary |
|---|---|---|---|
| Visitor | No account | None | View map, alerts, safe places, hotlines. Can send SOS; a phone number is asked for, with one tick for "I can't give one". |
| User | Self sign-up | LINE Login or phone OTP (equal options) | Everything a visitor can do, plus home and watched places, household profiles, reports, SOS with status, alert notifications. |
| Authority | Self-registration, then admin verification | Phone OTP (LINE Login as fallback, see below) | Case board for their coverage area, claim and rescue workflow, contact requesters, hero score. |
| Admin | Added by a super admin or a deputy, or asks from their account page and is approved | Email code or link, or phone OTP | Monitor, issue alerts, verify authorities, escalate and assign SOS, moderate, export. |
| Deputy super admin | A super admin sets the flag on an admin's row | As an admin | Everything an admin can do, plus the admin team page: add, change, approve and remove admins. Cannot appoint another deputy. |
| Super admin | The project's two accounts, set from a laptop with database access | Email code or link | Everything a deputy can do, plus system settings and the invitation record. |

**The admin sign-in email carries both a code and a link** (owner, 18 Oct 2026). On an iPhone, Jaga added to the home screen keeps its own cookies: a link always opens the browser, which is then signed in while the app is not. So the form asks for the code from the email and makes the session where it is typed, in the app itself. The link is still there for a computer, and still lands on `/api/auth/callback`. Tries at a code are counted apart from the sends (10 an hour per address, 60 per internet address) so a mistyped code can never use up the budget for asking for a new one. A send refused for being too frequent still shows the box for the code: an email sent minutes ago carries one that is good for an hour.

**User profile:**
- Required: display name.
- Optional:
  - phone number (verified if they signed in with OTP; typed and unverified if they used LINE Login)
  - home location, which sets the home tambon
  - up to 10 **watched places** (e.g. Mum's house, in-laws, a shop or farm), each with a label and, optionally, the name and phone of the person there (see 4.9)
  - preferred language

**Authority registration fields:**
- Organization type: government, private, non-profit, or volunteer team.
- Organization or department name.
- Unit or office name.
- Official phone.
- Point-of-contact name and phone. The POC phone is OTP-verified.
- **Coverage:** multi-select at any level. Selecting a province means all its districts and tambons; selecting a district means all its tambons. Store both what was selected and the expanded tambon list.
- **Capabilities** (multi-select): coordination, rescue, supplies (food and water distribution, 4.10), planning, support, and dam or reservoir operator (15).
- **An office is not a team in the field** (10 November 2026, A19; the dam operator's half of this was settled on 9 November). A unit whose capabilities are **only** `planning`, only `dam`, or only the two together is an organisation that works at a desk or at a structure, not a crew that goes to a house. Its coverage area therefore grants it **none** of a team's reads, whatever it covers: no SOS row, no exact location, no requester's phone, no resident's report, no vulnerable household, no case board, no safe-place round, no other unit's point-of-contact phone, and it is never offered a case. It is enforced in Postgres by `unit_is_office_only()` inside `covers_tambon()`, `my_unit_for_sos()`, `reveal_poc_phone()` and `is_verified_authority()` (safety rule 5: the fewest people who can do the work). Each such unit gets instead the one screen its work needs - the release notice for a dam operator (15), the highway-paths page for a planning office (5.7) - and an admin must tie a dam operator to its named dam before even that works. A unit that holds one of those **and** a field capability (an irrigation project office that also runs boats) keeps everything a team has: the test is "an office and nothing else", never "planning at all" or "dam at all". A drill addressed to every unit still reaches, and is still readable by, an office.
- **Same team, different areas:** register separately under the same organization name with a different POC phone.
- **Status:** `pending` → `verified` → `suspended`, or `pending` → `rejected`. Unverified authorities cannot see personal data.
- **Turning a registration down (16 Oct 2026):** an admin can reject a registration that is still waiting — a test registration, or somebody trying the app out — and must write a reason. The reason is shown to the account that registered, in the bell and in LINE, inside a polite message from Jaga; it is written to `audit_log` like every other decision, and read back only through `my_unit_reviews()`. Nothing is deleted: the registration stays, and an admin can still verify it after all. A verified team is suspended, never rejected.
- **Correcting a registered team (26 Nov 2026):** an admin can edit any team, whatever its status, at `/admin/authorities/<unit>/edit`, in three parts that save on their own: the unit and its organization (names, type, office phone, public opt-in); the point of contact (name and phone); and capabilities and coverage. Until then a team could be corrected only by registering again. The team itself still cannot change its coverage, capabilities or contact once verified. Every edit is one database function that checks the caller is an admin and writes `audit_log` under the admin's own account with the old and new value; the contact's name and phone and the office phone are the exception, because they are personal data (safety rule 5): the log says they changed, never what they were. The contact is shown for editing only after the same logged reveal as in the verification queue. A new contact phone is never left looking confirmed: its OTP and call flags are cleared, and on a **verified** team the admin can only save it by saying they called it; on a team not yet verified it is saved unconfirmed and verification still asks for the call. Coverage and capabilities decide which SOS points and phone numbers a team reads, so a change takes effect at once and the screen says so. Coverage is replaced whole or not at all, and an area that expands to no tambon is refused. Taking away the `dam` capability also unties the unit from its dams, so a link can never come back to life by ticking `dam` again without an admin confirming with the dam. The organization is shared by all units registered under its name, so renaming it renames it for all of them, and the screen says how many. Editing never changes the status; verifying, rejecting and suspending stay as they are. **Telling the team:** each form has a "tell the team" box, ticked by default; while it is ticked the account that registered the unit hears of the edit in the bell and in LINE, the way it hears of a verification. The message says which part changed and never what it was changed to. **Open cases:** a team reads a case through its coverage and capabilities, also one it has already accepted, so a change that moves a tambon out of the area, or leaves the unit with only planning and dam work, would hide a rescue in progress from the people on their way to it. The edit page names those cases' tambons as the admin changes the form and asks for a tick before saving; the database refuses the change without that tick, so nothing else can skip the question.
- **Sign-in fallback:** if the SMS provider is not ready by launch, authorities can also sign in with LINE Login. The admin then verifies the POC phone by calling it during verification.
- **Public contact:** the organization's official phone is shown publicly only if the organization opts in (`public_contact_opt_in`, default off).

## 4. User features

### 4.1 Home screen (villager view)
The home screen is the most important screen. It must be fully usable without loading the map.

**Hero area:**
- The alert level for the home tambon.
- An action checklist for that level (section 7).
- Issue time and next-update time, with a stale warning if overdue.

**Also on the home screen:**
- **Most severe first:** when a watched place has a more severe alert than the user's home, a banner above the hero shows it first, e.g. red "Mum's house (Taluboh): EVACUATE" with [Call Mum] and [SOS for Mum's house]. The home hero stays directly below.
- **Places you watch:** each watched place with its level badge (icon + label + color), the stale marker when late, and [Call] when a phone is stored (4.9).
- Top-3 safe places (4.3).
- Large SOS button and "Report flooding" button.
- Hotlines: 1784 (DDPM), 1669 (medical), 191 (police), 199 (fire), plus the project SOS line (see open items).
- **Live monitoring** (the owner, 17 Oct 2026): one card with the status in a single line — a small moving mark and, on a quiet day, that all the readings are within their normal range, with how many stations are reporting and when the newest reading was taken. The mark moves identically in every state, so it can never be read as a green light, and the line speaks about the **readings** and never about safety: a plain “the situation is normal” would be an all-clear worked out by code from feeds that lag by hours (the owner chose this reading, 17 Oct). Tapping it opens the detail: every measurement with its own time, scope and named source (river gauges, the figures the dam publishes itself, residents' standing reports, the forecast model's rain), then the charts. It carries **no alert colour, no badge, no pill and none of the level icons**: the hero above it stays the one place that says what level is in force, because only a person issues one (safety rule 2). Under the hero on an ordinary day; **after the action checklist at Warning and Evacuate**, so nothing ever sits between a person and what to do. Each feed answers in one of three states, never two: a feed that could not be read says so, and a feed with nothing in it says what was measured, where and when, rather than that all is well (safety rule 10). Rivers are scoped by distance from the person's own area, because the public gauge feed carries a point and not a province. The reservoir appears **only where it is one of this reader's concerns** (the owner, 18 Oct): their own area or a watched place is on its river, or the reservoir is actually releasing, or they have saved no place at all and are being shown all four provinces anyway. For everybody else it is left out entirely, chart and all, rather than reported as something Jaga could not read. And where the station itself has published nothing for the moment, the line says there is **no live reading from it at this moment**, which is the station being quiet; only a request that did not answer is reported as something Jaga could not read. The detail leaves out the person's own level, which the hero already carries. Opening it brings the reader to it, and it **ends with its own way out**, which shuts it and takes the reader back to the card that opened it (the owner, 17 Oct): once the charts have drawn, the way in is a screenful or two above.
- Language switch (th / ms / en).

### 4.2 Map dashboard (main public page)
This is the main page, served on MapLibre with the OpenFreeMap basemap.

**Tabs:**
- **Map** (default, always opens first).
- **Transparency** (ความโปร่งใส): donations and running costs (section 12). Shown only when the donation feature flag is on. Always a secondary tab: never the default, never auto-opened, no badges or notifications.

**Hazard switcher (on the Map tab):**
- Flood (river and coastal): active.
- Flash flood, landslide, fire, earthquake: "coming soon" placeholders (section 13).
- A placeholder never looks like "no risk". It states that forecasts for this hazard aren't available yet and that this does not mean there is no risk, then points to SOS and the right hotline.

**Province selector:** the four active provinces are selectable; the other 73 are listed disabled as "coming soon" (section 2).

**Layers:**
- tambon alert status
- hazard (pre-season risk)
- live flood extent (when available)
- safe places with status
- aggregated reports (hex bins) plus moderated photos
- river gauges with status (normal / above watch / above warning), last reading time, and a small chart
- **the week each river has had** (the owner, 10 Nov 2026; science plan Module 11): on how many of the last seven whole days the river's daily low rose, and the metres it has moved over eight days. The laptop console's rivers readout counts the rivers that rose on five of the seven - the same rule, and the same `rose_days_min` setting, as the admins' own season notice - and a press on it opens those rivers first, their own before a distant one, with a bank reached still coming before all of them. Only the stations Module 11 keeps are judged (a tidal gauge's daily low follows the moon), and a station with a gap, with the tide in it, or silent for 36 hours shows **no figure and says why**: it is never counted as a steady week (safety rule 10). A measurement, never a level and never a forecast (safety rules 2 and 8).
- the sea off the coast (added 15 Oct 2026, see "Sea and coast" below)
- **the warning zone's own outline** (the owner, 22 Nov 2026: "in the map should highlight the warning zone, for all users to see, not just the affected users"; `?focus=zone`, on by default). A warning zone is the river basin Jaga issues for - the unit an admin ticks a gauge into and the unit the automated alarm publishes for - and until now a reader saw only the result, their own tambon's colour, never the basin the warning was about. It is a **line with the basin's name on it, never a filled area**: the tambon colours underneath are what tell a reader about their own home and must stay readable. At rest the line is dashed and wears a brand colour, which by rule shows no status. Where an alert is in force anywhere inside it the line goes solid and thicker and takes that level's colour from the alert palette, and the label gains the level in words, so the colour is never the only sign of it. Which zone is in force is worked out in the browser from the live alert status by the same function that colours each tambon, so the outline and the tambons inside it cannot disagree about what is in force; the outline itself is static geometry read through `warning_zone_map()`, public to every visitor signed in or not, and it never computes or implies a level of its own (safety rules 2, 3 and 10).

**Sea and coast** (the owner, 15 Oct 2026; one of the map's six features, `?focus=sea`):
- Seven points a few kilometres offshore from Songkhla to Tak Bai, read from Open-Meteo's marine model (waves, swell, sea level) and weather model (wind, gusts, thunder) through `/api/public/sea` (edge-cached 30 min). On by default, with a switch.
- On the map, each point is an animated patch of sea: wave crests roll in the direction the waves travel, more and faster the rougher the sea, still under reduced motion. The colour is the map's water colour, never an alert colour; the grade is written beside every point that is not calm.
- A **note for fishermen** per point, graded on the next 24 hours: "small boats should stay in port" (waves ≥ 2 m, wind ≥ 40 km/h or gusts ≥ 60 km/h; TMD's own wording), "rough for small boats: think twice" (waves ≥ 1 m, wind ≥ 30 km/h, gusts ≥ 45 km/h, or thunderstorms), "low waves in the model", or "no sea forecast" when data is missing. It never says the sea is safe, gives the range and the time of the highest waves, says it is a model and not an official warning, and points to TMD (1182, tmd.go.th) and the Marine Department (1199). Advisory only: no push, no alert (safety rules 2 and 8).
- A wave chart for 48 hours with the two cut-offs drawn, and an animated tide curve that says when the sea rises, falls and turns, **without heights** (the model's sea level sits about 0.7 m off the tide gauges, A8 14 Oct). Storm surge is not forecast and the section says so.

**The gauge that set off an alert opens by itself** (the owner, 20 Dec 2026). While a Watch, Warning or Evacuate with a recorded river gauge is in force in the province on screen, the map opens with that gauge's panel showing, its mark lit and the reader's own place in the frame; on a phone the page moves once to the map. The panel says this gauge set off an alert, with the level as icon, text and colour, and marks a drill. Several such gauges: the most severe first, then the reader's own area, then the newest, with previous and next between them. Each alert opens once per visit, and nothing moves for a reader who has already tapped, scrolled or followed a link to something else; a later alert opens the panel and scrolls only if they are still at the top. A stale alert status opens nothing. Admin-written, dam and reservoir alerts record no river gauge and open nothing.

**Modes:**
- Pre-season: the risk view (hazard + safe places) is the default.
- During an event: the live view (alerts, reports, flood extent, gauges) is the default.

**Live monitoring above the map** (the owner, 17 Oct 2026), on every screen size — until then a phone saw no overall status on this page at all until it tapped a subdistrict, and the laptop console's readouts are drawn only there:
- **On a laptop** it is the console's **fifth readout**, across the top with the other four: the status in one line with a small moving mark. Tapping it opens a **band under the dashboard**, spanning all three columns, so the detail never takes its height off the map (the map row has only 18rem to give) and never sits in the left rail. The closed console keeps the exact shape approved on 16 Oct.
- **On a phone and a tablet** the same status is a card **under the map legend**, with the way into each reservoir's own figures moved beneath it.
- **The detail, in the order a person asks in:** their own subdistrict's published level, with everything safety rule 3 requires — drawn by the same component as the home screen's hero, so there is no second piece of level markup in the app; then the province's levels in force, in the same scope wording the readouts use; then every measurement with its time and source; then the charts. A visitor who has saved no area is told so and shown no level of their own. A status that could not be loaded says so and draws no counts, because a figure of nought and a figure nobody could read are different things.
- **The charts** are the rivers as a count of their latest states (the public feed carries no history, and the chart says so rather than drawing a line it cannot know), the model's rain hour by hour, and the reservoir's own fortnight. One hue with length carrying the magnitude, as the dam's charts already are, and each one is also a sentence for a screen reader.
- **Opening it goes to it, and it ends with its own way out** (the owner, 17 Oct): the band opens below the whole dashboard and the card's detail below the fold on a phone, so both are brought into the frame and held there while the charts settle; the button at the foot of the detail shuts it and takes the reader back to the top of the dashboard, with the keyboard handed back to the readout or card that opened it. Closing never scrolls on its own from the control at the top, which is already in view.
- The card and the console's readouts are counted from the same pure functions, so they cannot disagree. One open/shut state drives both places the detail can be drawn.

### 4.3 Safe places
- Show the top 3 ranked from the user's location or a chosen point. The ranking comes from the science pipeline (science-plan Module 2); a PostGIS function combines the stored score with distance.
- **Each place shows:**
  - name and type: official shelter, school, mosque, temple, government building, or high ground for parking cars
  - distance and rough travel time
  - elevation margin above the highest recent flood
  - whether it flooded in 2024 or 2025
  - verification status
  - live status (open / full / closed) and capacity
  - facilities and current needs
  - **when it was last checked, and by what kind of person** (see "Place checks" below)
- **Place checks (decision 20 Oct 2026).** Two different facts were being flattened into the one word "verified", and they are kept apart. Whether the **record** is true - it exists, the capacity is about right, the ground floor went under in 2024 - is `verification_status`: structural, good for a season, written by an admin. Whether the place is **good right now** - open, full, water inside, road passable - is a *check*, and it perishes in hours.
  - A check is never a verdict. The card shows a fact with a time and a speaker ("a local team checked this at 14:20"), never the bare word "verified", which on a resident's screen reads as *safe to go*.
  - Checks are kept in an append-only table (`place_checks`) and are never updated: three teams saying "full" through one afternoon is itself the record, and it is the audit trail. A safe place carries only the latest check's time and standing.
  - **How long a check stays good tightens with the level in force at the place's tambon:** 7 days at `normal`, 24 h at `watch`, 6 h at `warning`, 2 h at `evacuate`. Past the window the card keeps its status and gains a grey "not checked since [time]" marker - stale is a marker, never a downgrade and never hidden, exactly as safety rule 3 treats an alert.
  - **The crowd never flips the badge, in either direction.** The card carries the latest official line (an admin, or a verified unit covering that tambon) and, separately and attributed, what residents have said - never merged, never the word verified. A false "closed" turns people away from a dry shelter and a false "open" sends somebody into a flooded one, so neither applies itself. Residents' checks instead show as their own line, in the page's own ink with no alert colour, and raise a flag for admins and teams.
  - A check never computes or publishes an alert and never notifies a resident (safety rule 2). The point it was sent from and its author are personal data, read under RLS like a report (rule 5); the public answer says when and by what kind of person, never who. Unlike an SOS, a check may be rate-limited and refused: refusing one costs nobody their life.
  - **Where a resident is asked: the pin only** (the owner, 20 Oct: "from each safe place point on map also can be the good place where the normal users can verify the places", then "pin only"). The pin is where people already look, and the person who knows first that the hall is full is standing in it. So the map's pop-up asks, and so does the card behind that pin (`SafePlaceCard` with `canCheck`); the home screen's top-three list does **not** - three folded buttons on a screen already measured as too long on a phone. What residents have said is shown on every card either way: that is a reading, not an ask. Signed in only - a check is not a cry for help, so the reason an SOS has no door at all does not apply - and the visitor is offered the way in rather than a form. Three answers (open / full / closed), with the water, the road and a note optional and left out of the map's pop-up, which has no room for them. Rate-limited per person per hour and once per place per half hour (`system_settings.place_check_limit`), because refusing a check costs nobody their life.
  - **What a resident's check reaches.** Its own line under the status ("3 people here said closed"), counts of *distinct people* so one person repeating themselves counts once; and the covering team's round list, where a place two or more residents dispute sits above even one nobody has ever visited - that is the queue, read by the people who can act today. Never an alert and never a notification.
  - **Where no team covers the tambon, a resident's check writes the status itself** (the owner, 20 Oct: "keep it to go to the team that covers the area, if no team then should directly update, no check"). This supersedes, for unteamed tambons only, the rule that a resident's check never moves the status: a dispute that reaches nobody is wasted, and the card would stay wrong for the whole season. Two things keep it honest. The status is written with `checked_source = 'resident'`, so the card reads "reported by someone there at 14:20" and never implies a team or Jaga said it; and **a place a resident closed stays in the top three**, because `rank_safe_places` drops closed places and otherwise one person could take the only shelter in an unteamed tambon off the list with nobody to put it back - a place closed by an admin or a team is still dropped. Both the check and the status write go to `audit_log` (`place_checked` with `wrote_status`, and `place_status_by_resident`). The screen states the rule but never says which case a given place is in, because **coverage is readable only by teams and admins** (section 9): the words say what happens where there is no team, and the card shows the result.
  - **Built 20 Oct 2026:** the "last checked / not checked since" line on every card and in the map pop-up; the teams' round list at `/authority/places` - longest unchecked first, two taps to answer, disputed places first; and the resident's own check from the pin and the card, with the attributed residents' line. Off-season the round list is the pre-season sweep: a unit walks the shelters in its tambon once before November and confirms what the app says. **Still to come:** the flag-and-correction queue on `/admin/safe-places` (today a dispute reaches the teams, not a separate admin page), suggested corrections to the record itself, and a printable QR for the shelter door that opens that place's check screen with the place already chosen - which costs the reader a one-time sign-in, the accepted consequence of the signed-in-only choice.
- **Navigation:** a "Navigate" button opens the device's maps app with the coordinates. Free, no routing API.
- **Car parking:** high-ground parking spots are listed separately with the same fields.

### 4.4 Evacuation timing and return
- Timing guidance comes from the alert level plus the optional windows admins attach to an alert:
  - expected flooding window, for example "likely from tomorrow evening to Friday morning"
  - expected return window
- These are always shown as ranges with an "estimate" label.
- "Safe to return" is its own alert level (section 7).

### 4.5 Flood report (stored as a generic report with `hazard_type = flood`)
- **Location:** GPS, or a pin placed by the user.
- **Water depth by body reference:**
  - dry
  - ankle
  - knee
  - waist
  - chest
  - above head
  - roof
- **Trend:** rising / steady / falling.
- **Road access:** passable by car / motorbike only / not passable.
- **Media and notes:** up to 3 photos (compressed on the client), an optional voice note (60 s or less), optional text.
- **Offline:** reports queue offline and upload when back online.
- **Visibility:** reports appear publicly only as counts: per hexagon on the map, and per tambon in "Flood has been reported near your area". Photos appear publicly only after admin moderation, without the reporter's identity and with the location snapped to the hex.
- **Accepted reports are marks on the map (owner, 4 Dec 2026):** a report an admin has approved on the moderation page appears on the public map for everyone, phone, tablet and laptop alike, as a mark with a slowly spreading ring and the words "Flood report". It is drawn at the **centre of its hexagon** (600 m sides), never at the point the reporter sent, and carries no name, text or photo. This is the moderated path of safety rule 6: the two-people rule below still governs the unchecked hexagons, because a person has now looked at this one. Under "Your reports" the reporter's card says whether an admin has checked it and has a "See it on the map" link that opens the map close on that hexagon's centre, marked "Your report" even before it is approved. An admin sees on the home screen how many reports wait for a check, a link to the moderation page, and where reports stand. Hiding an approved report takes its mark down. It is still a resident's voice, never an alert (safety rule 2).
- **Counted at once (decision 13 Oct 2026):** a report counts as soon as it is sent, marked as a resident's report that Jaga has not checked. An admin can hide one, and a hidden report counts nowhere. It is never an alert: no level, no alert colour, and the screen says who is speaking.
- **Near your area:** anyone whose home or watched place is in the same tambon, or the same district, as a standing report sees a banner under the alert status on the home screen with the tambon, how many reports from how many people, the deepest depth reported, and a link to the map on that tambon. Three different people reporting the same tambon is shown as "several residents report the same" (`system_settings.flood_reports.confirm_people`).
- **A report stands** until its reporter says the water has gone ("The water has gone, it is safe to travel"), or two other people report dry ground in the same tambon after it, and for no more than 72 hours (`stand_hours`, `clear_people`). One person alone cannot take a neighbour's report down. The reporter sees their own reports and their state on the report page and on the home screen.

### 4.6 SOS
**Sending:**
- SOS button → one confirmation screen → sent. That is two taps at most from home.
- Location is sent immediately, and is required: GPS, or a pin or a typed place when GPS fails.
- **Outside the four provinces there is no send button** (owner, 29 Nov 2026), here and on the food-and-water request and the flood report: the screen says Jaga cannot take it from that place, shows 1784 and 1669, and offers "I'm in one of the four provinces: choose my place". The place must be more than 10 km past the provinces' outline plus the fix's own accuracy; no fix is never outside, and a place the person picks wins over the phone's fix. The server still accepts everything it is sent.
- **The phone number is asked for before sending** (owner, 27 Nov 2026: nine requests in five days arrived with none, so no team could call back). The confirmation screen shows the phone field with the hint "Without a number, rescuers can't call you." and, under it, a tick "I can't give a number (no phone, or I can't be called back)". Send is held back, with the reason in words, until there is a number or the tick. The tick is the one way out, so no request is ever refused for want of a number (safety rule 1). The server accepts a request without a number exactly as before: only this screen asks.

**Optional details** (after sending, not before):
- what's happening: flood, flash flood, landslide, fire, earthquake/building damage, other, or not sure. Never pre-selected and never required. Defaults to "not sure".
- number of people
- vulnerable people: elderly, bedridden, infant/child, pregnant, disability, needs medicine, oxygen or dialysis
- water depth (body reference)
- injuries
- voice note, photo, free text

**Automatic data:**
- Battery level, where the browser supports it.
- Location updates every 5 minutes while the SOS is open and the app is open.

**Requester view:**
- **Where help is needed.** The request is sent with the phone's position and nothing is asked first (safety rule 1). The status screen then shows "Help is needed at: [place]", with one tap to change it to a place the sender watches or to a pin on the map. An SOS started from a watched place already carries that place and asks nothing.
- Status timeline: received → looking for a team → [unit] accepted → on the way → on site → rescued.
- **Once a unit accepts:** the unit and organisation name, the arrival estimate as a band with the time it was given, and a call button (5.3).
- **While no unit has accepted:** "still looking for a team" with the time waited, and the 1784 and 1669 call buttons repeated. Never a promise that someone is coming.
- Buttons: "I'm safe now" (cancel) and "Confirm I was rescued".

**Offline fallback:**
- Queue the SOS and retry automatically.
- Show an "SMS instead" button that pre-fills a message with coordinates to the project SOS line.
- Show one-tap calls to 1784 and 1669.

**System handling:**
- **Never rejected.** Rate limits never block or delay an SOS.
- **Repeat SOS:** while a case is open, a new SOS from the same device or phone is merged into that case as an update (new location, details, timeline entry), not a new case.
- **Duplicates:** same phone, or within 300 m and 2 hours, gets flagged as a possible duplicate. Admins merge. Never auto-drop.
- **Suspected spam:** above a threshold (per device and per phone, configurable), new cases are still created and delivered but flagged `suspected_spam`. Authorities see the flag; admins review and can bulk-dismiss.
- **Priority score:** computed from vulnerable flags, water depth, number of people, and time waiting.

### 4.7 Household and vulnerability pre-registration (optional)
- **Explicit PDPA consent** for sensitive (health) data, including the purpose: helping authorities plan early evacuation.
- **Fields:**
  - household size
  - counts per vulnerable category
  - mobility notes
  - home location, or one of the user's watched places (4.9)
  - contact phone
- **For someone else:** a user may register a household at a watched place (e.g. a bedridden mother without a phone). They confirm that the person agreed. One household for the user's home and one per watched place.
- **User control:** the user can view, edit and delete it at any time.
- **Access:** visible only to verified authorities with rescue or coordination capability covering that tambon, and to admins. Every view is logged.

### 4.8 Notifications
- **Web push:** opt-in. On iOS, first show a guide to "Add to Home Screen", which iOS 16.4 or later requires for web push.
- **LINE:** "Add the LINE Official Account" link. LINE Login prompts the user to add the account as a friend.
- **Users receive:**
  - alerts for their home tambon and every watched place with notifications on. One notification per alert, listing all affected places, e.g. "Warning: your home (Bana) and Mum's house (Taluboh)". LINE is billed per recipient, so watching more places costs nothing extra.
  - status updates on their own SOS
  - rescue-confirmation requests
- **Sounds and vibration.** Every notification shown while the app is open carries a short sound and a vibration pattern, generated in the app itself (no audio files to download, so they work offline). Six sounds only:
  - an urgent repeating two-tone alarm for an authority being offered a case, looping until it is answered or passed on
  - three low, unhurried notes, played once, for a team being offered a request for food and water (4.10). It never loops and can never be taken for the alarm.
  - a single rising chime for the requester when a team accepts their case
  - a soft three-note resolve for "rescued" and "I'm safe now"
  - one low double-tone for a new alert at Warning or Evacuate
  - a **dam release** sound of its own: a rising figure repeated, unmistakably different from the alert double-tone, for everyone in the release zone of section 15. It is the one public alert that repeats, because the water is already on its way.

  Watch and Normal are silent. A browser plays nothing until the person has tapped once, so the authority console asks once to arm the alarm and stays armed; a web push arriving with the app closed plays the system notification sound, which no web app can replace. Sound is never the only channel: each one also has its vibration pattern and its own icon and words on screen (accessibility rule).

### 4.11 My requests (the journey of a request)
Built 13 Oct 2026. Everything a person sends that somebody else acts on - an SOS, a request for food and water, a team's registration, a flood report - shows a line of steps: done, now (with what is being waited for), next. `/requests` lists them all; each request's own page carries the same line. Requests for help are read with the key kept on the phone, so no account is needed. The bell gets an item as each step is completed by a team or an admin.

### 4.9 Watching places for others
Many people at risk are elderly and have no smartphone. Their children or relatives, often living elsewhere, watch their place for them and call them when there is a warning.
- **Watched places:** up to 10 per user, each a pin or the user's GPS position, a label ("Mum's house") and a notifications on/off switch. The tambon is derived from the pin.
- **Person there (optional):** name and phone of the person at the place, so alerts and home show a one-tap [Call Mum]. The user confirms the person agreed (PDPA). Private to the user: never visible to authorities or admins, and deleted with the place.
- **SOS for them:** from a watched place, [SOS for Mum's house] sends an SOS at that place's location, marked as sent by a relative, with the person's phone (if stored) and the user's own phone as callbacks. Still two taps; never blocked (safety rule 1). The user's own location is not sent.
- **Household for them:** see 4.7.
- **Alerts:** as 4.8. The alert text names the place with the user's own label; the label never leaves the user's account.

### 4.10 Requests for food, water and essentials
Some people are not in danger and cannot leave: the house stands above the water, the road is gone, and food and drinking water run out. They need things brought to them, not a rescue.

- **Its own button.** "Request food and water" sits under SOS and Report on the home screen, quieter than SOS and never in its way. The SOS button and its two taps are unchanged, and nothing about supplies is ever asked before an SOS (safety rule 1).
- **The same record as an SOS**, with `kind = supplies`. So it is never refused, needs no account, merges with the sender's open case, is kept and retried offline, and is followed on the same case page with the same token.
- **The form** asks, before sending: what is needed (drinking water, food, baby items, medicine, clothes and blankets, hygiene items, torch/candles/power bank, something else), how many people, how long what they have will last (nothing left / enough for today / enough for a few days), a free-text detail, and the optional phone. Only the location is required. Medicine carries the line "if someone needs medicine urgently, call 1669 or send an SOS".
- **The way back to SOS is on every screen of it.** The form opens with "In danger, or is someone ill or hurt? Don't use this page" and a red SOS button. The case page carries one large button, **"It got worse: I need rescue"**, which turns the same case into a rescue case at once: the delivering team's claim is set aside (it may accept again), the rescue relay of 5.2 starts, and the change is written to `audit_log`. A plain SOS from the same phone does the same. A supply request sent while a rescue case is open stays a rescue case and gains the needs.
- **Who is offered it:** verified units covering the tambon with the `supplies` capability first (same ordering as 5.2), then `coordination` units, then the admins' monitor. **Rescue units see it on their board and may accept it, and their alarm never rings for it**, so a boat is not called off a rescue to carry rice. A distributor is never in the queue of a rescue SOS.
- **The window** is its own setting (`dispatch_windows.supplies_seconds`, default 10 minutes a team). The sound is the soft one of 4.8, played once.
- **On the boards** it is marked in words and an icon ("Food and water request (not a rescue)"), never in the SOS red, and it sorts below every rescue case nobody holds. The admins' counters of open, waiting and overdue cases count rescue cases only; a supply request counts as overdue after four times the rescue setting, never less than an hour.
- **Finishing** is as 5.4 in a delivery's words: the team reports "delivered" with a photo, the sender confirms or says nothing arrived, and the 12-hour fallback applies.
- **Points:** 5 per confirmed delivery plus 1 per person (settings `hero_points.supplies_per_case` and `supplies_per_person`), so delivering never pays better than rescuing.
- **Access:** as for an SOS. A covering verified unit sees the exact point and may reveal the phone (logged). The `supplies` capability does **not** open vulnerable-household data (safety rule 5 is unchanged).
- **What Jaga is not:** it holds no goods, collects no donations and promises no delivery. The form says so. Delivery depends on the teams that registered.
- **Before launch** the page is the same call-first page as SOS.

## 5. Authority features

### 5.1 Case board
- Shows the SOS cases in the authority's coverage area, as a list and a map. Sorted by priority, then waiting time.
- Filters: status, tambon, vulnerable flags, suspected spam.
- Cases flagged as suspected spam show the flag; they are never hidden from authorities.
- Shows which unit has claimed each case.
- Updates in real time.

### 5.2 Dispatch, offers and claim
A case does not wait to be noticed. It is offered to the teams covering its tambon, one after another, until one accepts.

- **Order of offers:** verified units covering the tambon with the `rescue` capability first (on duty before off duty, then nearest, then fewest open cases), then units with `coordination`, then the admins' SOS monitor (6.4).
- **One offer at a time, but nothing is hidden.** The unit currently offered the case gets the alarm (4.8) and a countdown. The case sits on the board of **every** covering unit the whole time, marked "being offered to [unit]", and any of them can accept at any second. A unit the relay has passed is never locked out.
- **The window is a setting** (`system_settings`), one per tier: default 60 s for a rescue unit, 90 s for a coordination unit. Admins change it, for instance to tighten it during the flood peak. The time left is shown as a countdown; running out is not a refusal.
- **Declining** takes one tap plus a reason (too far, no boat, already out, cannot) and moves the case on immediately.
- **A case nobody takes opens to every rescue team** (27 Nov 2026). Once a rescue case has gone unanswered for 30 minutes (`sos_escalate_minutes`) with no unit holding it, every verified team with the rescue capability - owner and active dispatchers - sees it on its console under "Requests no team has taken, outside your area": the exact point, the tambon, people, vulnerable flags and the sender's words, and the sender's number through a logged reveal. Jaga does not assign it: the team reaches the person and arranges help outside the app. It closes when a team accepts, the sender closes it, an admin clears it, or 72 hours pass without a word from the sender; a supplies request and a suspected nuisance send never open. Field members, dam-only and planning units never see it.
- **When the rescue units are exhausted**, the same relay runs through the coordination units. A coordinator who accepts gets the case as a task to find a team, not as a rescue of their own. If that round also ends empty, the case is assigned to the admins' monitor and stays open, with every covering unit still able to accept.
- **No unit covers the tambon:** the case goes straight to the admins' monitor. The responsibility map (5.6) already shows that gap.
- **Accepting is the claim.** Accepting takes the atomic claim: one active claim per case, enforced by a database constraint, so the second tap is told the case is already taken. The claim is visible to all authorities and admins.
- **Estimated arrival.** Immediately after accepting, the unit is asked for an estimate in bands: under 15 min, 15–30, 30–60, over 60, or "cannot say yet". It is never asked before accepting and never holds the acceptance up; the case card keeps asking until it is given, and it can be changed at any time. The requester sees the band and when it was last given, always as an estimate, never as a clock time (safety rule 8).
- **Releasing a claim** requires a reason and puts the case back into the relay at the next tier.
- **On duty.** Each unit has an on-duty switch, so an alarm is not spent on a phone nobody is holding. An off-duty unit still sees the board and can still accept; it is only offered last.
- **Statuses:**
  - Main path: `new` → `claimed` → `en_route` → `on_site` → `rescued_pending_confirmation` → `closed`.
  - Side exits: `cancelled_by_requester`, `duplicate`, `unable_to_reach`, `transferred`.
  - While a case is `new`, a separate dispatch state records how far the relay has got: `searching_rescue`, `searching_coordination`, `with_admins`.

### 5.3 Contacting the requester, and reaching the team
- A "Show phone" button reveals the number and writes to the audit log. A tap-to-call link follows.
- **Navigation.** The case shows the exact point, a copy-coordinates button, and a "Navigate" button that opens Google Maps on the responder's phone with that destination. The card says plainly that road directions do not know which roads are flooded or closed; Jaga's own map with the flood layer is one tap away.
- Authorities can also reveal other units' POC phones within shared coverage, for coordination. Each reveal is logged.
- **The requester can call the team that is coming.** Once a unit accepts a case, the sender of that case sees that unit's POC phone, so they reach the person actually on the way. This is the one exception to "personal phone numbers are never public" (safety rule 5), and it is fenced in: only the sender of that case, only while the case is open and claimed by that unit, every reveal written to `audit_log`, and masked with the other personal fields when the case closes.
  - **Locked on** (owner, 27 Nov 2026; before that a unit could untick it, and two of twelve had). A unit's settings show it as a fact, not a switch, and the database forces `poc_phone_to_requester` to true on every write, so a unit cannot turn it off; the "official phone instead" branch of the reveal remains in the function but nothing can reach it.
- LINE users can also be messaged through the Official Account.

### 5.4 Completion and confirmation
- The authority marks the case "rescued" and must attach at least 1 photo.
- The requester confirms in the app, or through a LINE button, and the case closes.
- **The requester can say no.** The confirmation screen asks "the team says you have been rescued, is that right?" with two answers. "No, I still need help" sets the team's report aside and puts the case straight back into the relay of 5.2, the same team included, and is written to `audit_log`. A mistaken or false "rescued" must never be able to end someone's request.
- A reported rescue that nobody has confirmed stays on every covering unit's board, marked as waiting for confirmation, however old it is. In the data it is `status = rescued` with `closed_at` empty; `closed_at` is set only by a confirmation, and every confirmation is a row in `rescue_confirmations`.
- **Fallback:** if there is no confirmation within 12 hours (configurable), a second verified authority or an admin can confirm, with photo evidence and a note.

### 5.5 Hero score
- Points are awarded only when a case closes with confirmation. There are no points for claiming alone.
- **Default rule:** 10 points per case, plus 2 per person rescued, plus 3 if vulnerable people were involved. All values are configurable. A confirmed delivery of food and water (4.10) earns 5 plus 1 per person.
- Points are stored as a ledger, so admins can revoke them.
- The leaderboard per province is visible to authorities and admins. Public visibility is an open item.

### 5.5a Rescues a team found by itself
Built 14 Oct 2026 (`/authority/field-rescue`, `/admin/field-rescues`). For people a team helps who never sent an SOS. Recorded at the place and at the moment: the phone's own position, a phone number for the rescued person and a photo are all required. Worth half the points of an SOS rescue, never as much. Counted at once where a flood is known or expected and nothing looks repeated; otherwise held for an admin to approve or refuse. The rescued person's number is never listed: an admin asks for it, and each look is logged. Tables `field_rescues`, `field_rescue_contacts`; `hero_points.field_rescue_id`. With no signal the phone keeps the record and sends it later; a late arrival always waits for an admin. A held record is pushed to the admins once and shows in their bell.

### 5.6 Responsibility map
- Coverage per unit and capability, shown to authorities and admins.
- Highlights gaps: tambons with no verified rescue-capable unit.
- Also says how many tambons have a food and water team (4.10).

### 5.7 Other views
- Reports feed for the coverage area.
- Vulnerable-household list (with the restrictions in 4.7).
- **Where a road may be holding water back** (`/authority/highway-paths`, A19, built 10 November 2026). For a unit with the `planning` capability only, and for its own provinces only. The flagged stretches of main highway in that province, "look here first" before "worth a look", each with its reasons in plain words, its district and tambon, a map link and the figures behind it; a map layer of the sections over the flood-hazard layer, coloured by class in violet (never the alert palette, and measured clear of it); CSV and GeoJSON of that province alone for the office's own GIS; and one note per stretch that the office owns (free text plus a status: not looked at, checked on imagery, checked on the ground, an opening exists, work planned, done), which survives a reload of the pipeline's rows. Province scope, not tambon: an office works on a whole road. The page view and each download are written to `audit_log`. It feeds no alert level, no suggestion and no notification, and no part of it appears in the public app. The wording never says a road blocks the flood: it says what the radar record looks like, that the radar sees extent and not depth, that a wetter side can be a paddy or a natural low, and that "no mapped opening" usually means "not mapped" (safety rule 8). The rows come from `pipeline/highway_paths` via `python -m highway_paths load`.

- **Situation report** (`/authority/sitrep`, built 18 November 2026). The figures for the unit's own area over a period, to read on screen, print, save as PDF from the browser's own print dialogue, or download as Word (.docx) or CSV. For the registrant and the active dispatchers of a verified field unit; an office-only unit (dam or planning) has none, because it holds no cases. The period defaults to the 24 hours ending at the last 06:00 or 18:00 Bangkok cut-off that has passed, so that two units reporting the same flood report the same hours and a district office can add their numbers up; a period chosen by hand is allowed up to seven days and is marked as such. Contents: the alerts in force with their level, area, issuer time, reason, next update and the stale marker where overdue (safety rule 3); the period's counts (new requests, people in them, open and waiting at the cut-off, closed as reached, people the team found itself, resident reports, reports of an impassable road); a table by tambon, listing only tambons where something was recorded; safe places by status; and the river gauges in those provinces, each reading with the time it was read. **Counts only** - no point, phone, name, requester's words, photo or team position, because a SITREP is forwarded by design (safety rules 5 and 6). The four limits print with the report in every format. It can raise no level and notify nobody. Every generation is written to `audit_log` as `read_sitrep` with the unit and the period.

### 5.8 Team members and field crews
Built in steps from 24 Oct 2026. A team (a verified unit) can have several people.
- **Roles:** `owner` (the registrant: everything, including the people and the POC phone tick), `dispatcher` (the board, accept, decline, assign, on-duty; rung with the owner) and `field` (only the cases assigned to them).
- **Joining:** the owner makes a code (24 hours, single use, stored as a hash). Whoever redeems it waits as `pending` until the owner says yes. Ten wrong codes an hour lock an account out. Admins do not verify individual members; the owner vouches.
- **Removing** a member, or suspending the team, closes access at once (it is read from the database on every call).
- **Field members** read the exact point and the requester's phone of a case assigned to them only, until it closes (safety rule 5); they report en route, on site and rescued, and attach the photos. The owner or a dispatcher assigns a claimed case to one or more members; a field member may also take an unassigned claimed case. A team with no field members works as before.
- **Team war room** (laptop and landscape tablet, from 1280 px): offers and queue, the live map on the main map's basemaps (`BASEMAPS` in `lib/map.ts`), the selected case with its crew, and the team's record. Phones keep the tabbed console.
- **The way back** (24 Oct 2026): an approved team's people see a highlighted "Your team" card on the home screen (in place of the invitation to register) and a small "Your team's board" pill beside the map page's title; the owner and dispatchers go to the board, crew to their own cases. Drawn for nobody else.

## 6. Admin features

### 6.1 Accounts
- **The admin team (`/admin/members`):** the one place every admin is kept — name, the address they sign in with, a phone number (mandatory) and a **duty** the super admin writes when adding. Seen only by a super admin and a deputy super admin; an ordinary admin gets "not found". A duty is a label and restricts nothing: every admin keeps every admin power.
  - **Two ways onto it.** A super admin or deputy adds somebody, and that row is bound to their account the first time they sign in with that address; or a signed-in person asks from their account page ("Help run Jaga"), which grants nothing until the duty is set and the request approved.
  - **Phone numbers** live in `admin_member_contacts`, which has no select policy: the list shows the last four digits and the number itself comes from `reveal_admin_phone()`, which writes the look to `audit_log` (safety rule 5).
  - **Deputy super admin** is a flag on the roster row, not a role in `user_role`. Only a super admin sets it, and a deputy cannot appoint another or touch a super admin.
  - **Removing access** puts the role back (to `authority` when they lead a verified unit, otherwise `user`) and leaves the row on the list, marked, with the reason in the log.
  - **An address with no account** cannot sign in, whatever the list says: the Auth admin API is the only thing that opens one and its key is deliberately not on the live site, while the email link refuses to create accounts. The page says so on the row, counts them at the top and says it again when the person is added, naming `npm run admin:invite <address>`.
  - **The way in sent over LINE** once somebody is approved is the console's plain address. It carries no token: their role is what lets them in, and it lasts until a super admin takes it away. It reaches only an admin whose Jaga account is their LINE account; everyone else signs in with the email link, and the page says which of the two each person is.
- **Invitations (`/admin/invitations`):** the plain record of invitations by address, and the super admin's alone.
- **Authority verification queue:** check the details, call the official phone, then verify, reject or suspend.

### 6.2 Alert console
**Choosing the area:** tambons on the map, from a list, by district or province, or by warning zone.

**Alert content:**
- Level (section 7).
- Reason, from a template plus free text.
- Messages in `th` (required) and `ms`, built from pre-approved templates with placeholders.
- `next_update_at` (required).
- Optional expected flooding window and expected return window.

**Before publishing:**
- Preview the number of recipients per channel and the estimated LINE quota use.
- Evacuate alerts need a second confirmation step.

**After publishing:**
- The alert goes out by web push and LINE, and the map updates within 1 minute.
- Admins can supersede, extend or cancel it. Full history is kept.

**Built (13 Oct 2026):** `/admin/alerts`. The words come only from `alert_templates` (the publish function takes a template id, never text); the admin's note follows the template's reason, untranslated. The next update is chosen as a wait in hours. Until the launch switch is on the admin chooses at the review step between a **drill**, hidden from the public by row-level security, and a real alert; it starts on drill. **Since 21 Oct 2026 there is a third choice: a drill that is sent.** The admin ticks who receives it - the admins, the verified rescue teams, every verified unit, everyone in the chosen area, one or several - and it goes down the real road, with the real sound, so the system can be shown to work before the season. Its words are not the template's: the database replaces them with a reviewed drill message saying that it is a drill, that there is no hazard, that nothing need be done, and what the real one would have said. The level badge stays (safety rule 3) but the level's "what to do" line is not shown. A sent drill is readable only by its audience; a drill of any kind still never moves `tambon_level`, never suppresses the automated alarm and is never counted in the usage figures. The area chooser gains **"everywhere people use Jaga"** - every tambon that is somebody's home or watched place, worked out on the server. **Since 21 Oct 2026 every alert, real or a sent drill, also reaches every signed-in account with no home and no watched place** (`users_without_a_place()`): they are told the alert's real area rather than "your area", they leave the set as soon as they choose a place, and a drill sent to the admins or the teams does not reach them. Somebody who saved a place and muted it is **not** in that set: a muted place is a choice. **The admin also ticks which roads an alert travels** (`alerts.channels`, default push and LINE): LINE is metered, so it can be left out - above all for a drill - and the target functions refuse the road that was not ticked. An alert with no road still stands in the app, on the map and in the bell. Push and LINE delivery, and with them real recipient and quota figures, arrive with A7.

### 6.3 Signal dashboard (advisory only)
For each warning zone:
- gauges against thresholds, with rate of rise
  Since 24 Nov 2026 a gauge's Watch and Warning must also buy the lead time they promise: each sits at least the rise that river makes, in its own record, over the hours it stands for. Before that, the rule keeping a level the river sits above for weeks out of use had pushed nineteen gauges' Watch to within 1 m of the bank and four gauges' Warning to within 5 cm of it, so crossing the line said nothing anyone at the bridge could not see. Where no fixed level at a gauge can be both early and rare, none is invented: the gauge is marked as needing a level from someone who knows the river, and the gauges the tide reaches are left to the tide-aware levels (2026-11-22). Levels stay provisional and an admin's own is never overwritten.
- observed and forecast basin rainfall
- GloFAS discharge
- tide and sea level
- a *suggested* level with the reasons behind it
- **what ThaiWater itself says about each gauge** (24 Nov 2026): its own `situation_level` 1-5, how full it reckons the channel is, and its distance to the bank, set beside Jaga's own grade with a plain statement of whether the two disagree. The figures were already arriving in the feed every 15 minutes and being dropped, so the owner could see 15 stations graded 4 on the agency's map while Jaga's said normal, with nothing in the app to explain the gap. The agency's channel-fullness figure is **not** a flood level and is never read as one: it is `(level - bed) / (bank - bed)`, and a river running comfortably in a deep channel reads 80-90 % (PAT001 was 85.8 % while 2.63 m below its bank). Admins only, advisory, and no path from it reaches an alert or the alarm. A station the agency does not grade - the 17 RID gauges carry no grade - shows as unknown, never as calm (safety rule 10).
- how wet the catchment already is (science plan Module 11, 10 Nov 2026): the key gauge's daily-minimum floor and how many of the last seven days it rose, the rain already fallen over 15 and 30 days and since 1 October, each as a position in that gauge's or that basin's own record for the month, and the same record month by month. It is advisory and written in words, never in an alert colour. When both legs of its rule hold - the floor up on five of seven days and the fortnight's rain in the top third - one row per episode is raised for the admins (`season_notices`), the bell carries a silent count of them, and every admin gets one quiet push with no level. Nothing is published: an admin reads the figures and, if they agree, sends a Watch from the reviewed template, which the notice offers as a prefilled draft ("admins now, residents by one tap", the owner, 9 Nov 2026). Whether the floor is above or below normal for the date is shown as context and is deliberately not a condition of the rule, because in November 2025 the floor at Yala sat in the bottom third of its own record until two days before the river left its bank.

Admins decide. The system never auto-publishes, with one exception (owner, 14 Oct 2026, narrowed again 9 Nov 2026): the automated alarm. An admin may tick a river gauge (or all of them at once) or a reservoir; when its two latest readings reach the gauge's own Warning or Evacuate level, **Jaga publishes the alert at once** from the reviewed template, marked as not reviewed and logged, and every admin is then told that it has gone out - by the bell and by a notification that shakes with that level's pattern. Nobody is waited for (owner, 9 Nov 2026: "I want the alert goes live no need to wait for admin, only notify admin via notification bell when the alarm sent already"). The same holds for the automatic all-clear. The 20-minute grace survives for one case: a reading that moved faster than `system_settings.auto_alarm.sanity` believes a river or a reservoir can move. That draft is **held** rather than published, every admin's device rings with the deadline, the gauge is marked suspect until an admin clears it, and it publishes by itself at the end of the grace time unless somebody acts - so a faulty sensor can delay an alert, never suppress one. A reading that has dropped back below by then publishes nothing. Before launch it publishes drills only; an admin switches it to real alerts. Every data source shows its last-update time and a stale flag.

### 6.4 SOS monitor
- Shows all cases. A case unclaimed for more than 15 minutes (configurable) is highlighted.
- Admins can assign or escalate a case to a unit, which notifies that unit by push and LINE.
- Admins can merge duplicates and see the full case history.
- Admins review cases flagged as suspected spam and can bulk-dismiss them (logged, reversible).

### 6.5 Other admin tools
- **Moderation:** approve or hide report photos for public view.
- **Safe places:** create, edit and verify them; update status (open / full / closed) and needs. Since 20 Oct 2026 a verified unit covering the place can also say what it is like now, and an admin can check any place; see 4.3, "Place checks".
- **Exports:** CSV/GeoJSON of reports, SOS (with an anonymized option) and alerts.
- **Audit log viewer.**
- **Handover notes:** a short shift log for volunteers across time zones.

**Built (13 Oct 2026):** `/admin/moderation`, `/admin/safe-places`, `/admin/duplicates`, `/admin/announcements`, `/admin/handover`, `/admin/exports`, `/admin/log`. A merged SOS is never closed: it leaves the boards, its sender sees the main request's team, and it returns by itself if the main request ends first. Exports carry no phone, name or free text; the SOS export is anonymized by default.

## 7. Alert levels

| Code | Thai | English | Color / icon | What the user should do |
|---|---|---|---|---|
| `normal` | ปกติ | Normal | green / check | Nothing now. Know your safe places. |
| `watch` | เฝ้าระวัง | Watch | yellow / backpack | Charge phones, pack documents and medicine, plan your route, and check on vulnerable neighbours. |
| `warning` | เตือนภัย | Warning | orange / triangle | Flooding is likely here within about 24–48 h. Move vulnerable people and cars to safe places now. |
| `evacuate` | อพยพ | Evacuate | red / running person | Flooding is imminent or has started. Go to your safe place now. Use SOS if you are trapped. |
| `return` | กลับบ้านได้ | Safe to return | blue / house | Water has receded in this area. Return carefully and watch for damaged roads and electrical hazards. |

- The Malay (`ms`) labels and actions come from the owner (open item). The action checklists live in `messages/*.json`.
- The five levels are shared across hazards. Every alert carries a `hazard_type`, and action checklists are written per hazard and level. In the MVP only flood checklists exist and only flood alerts can be issued.
- A tambon with no active alert shows `normal`.
- An alert past `next_update_at` keeps its level badge and gets a grey "not updated since [time]" marker. Stale is a marker, not a level: five levels + stale marker. The alert is not hidden and not auto-downgraded.
- No eye icons anywhere in the UI, and no umbrella icons except the logo.

## 8. Data model (initial)

### Hazards (multi-hazard readiness)
- `hazard_type` enum: `flood` (river/coastal), `flash_flood`, `landslide`, `fire`, `earthquake`, `other`, `unknown`.
- `hazards` config table:
  - `code`, `name` and `description` per locale
  - `status`: `active` / `coming_soon` / `disabled`
  - `capability`: `forecast` / `nowcast` / `detect` / `sos_only`
  - `hotline`, placeholder text per locale, display order
  - In the MVP only `flood` is `active`.

### Geography
- `provinces`, `districts`, `tambons`: DOPA code, Thai name, English name, geometry (with a simplified web version).
  - `provinces.status`: `active` / `coming_soon` (all 77 seeded; 4 active). Districts and tambons are seeded for the active provinces.
- `warning_zones`: name, basin, `hazard_type`, geometry.
- `warning_zone_tambons`: links zones to tambons.

### People
- `profiles`:
  - `user_id`, `role`, `display_name`
  - `phone`, `phone_verified`, `line_user_id`
  - `preferred_locale`
  - `home_point`, `home_tambon`
  - consent flags, timestamps
- `saved_places` (watched places, up to 10 per user): `user_id`, `label`, `point`, `tambon`, `notify`, optional `contact_name`, `contact_phone` and `contact_consent_at`. Owner-only; nobody else reads it.
- `households`:
  - `owner_id`, `saved_place_id` (null for the user's own home), `on_behalf_of_other`, `point`, `tambon`, `size`
  - `vulnerable` (jsonb counts by category)
  - `mobility_notes`, `contact_phone`
  - `consent_at`, `updated_at`

### Authorities
- `organizations`: `name`, `type`, `official_phone`, `public_contact_opt_in` (default false).
- `authority_units`:
  - `org_id`, `unit_name`, `poc_name`, `poc_phone`, `user_id`
  - `capabilities` (enum array)
  - `status`, `verified_by`, `verified_at`
- `authority_coverage`: `unit_id`, `tambon`, `selected_level`, `selected_code`.

### Places and reports
- `safe_places`:
  - `name`, `type`, `point`, `tambon`
  - `elevation_m`, `freeboard_m`, `flood_freq`
  - `flooded_2024`, `flooded_2025`
  - `score`, `score_components` (jsonb)
  - `capacity`, `facilities`, `parking`
  - `verification_status`, `verified_by`, `status`, `needs`, `updated_at`
  - `suitable_for` (`hazard_type[]`, default `{flood}`). A flood shelter on high ground may be unsafe in an earthquake or fire.
- `reports` (generic; the flood form is the first report type):
  - `reporter_id` (nullable), `hazard_type`, `point`, `tambon`
  - flood fields: `depth_ref`, `trend`, `road_access`
  - `details` (jsonb, for future hazard-specific fields)
  - `photos[]`, `voice_url`, `text`
  - `moderation_status`, `created_at`

### SOS
- `sos_requests`:
  - `requester_id` (nullable), `on_behalf` and `on_behalf_note` (sent by a relative for a watched place), `point`, `tambon`
  - phones in `sos_contacts`: `contact_phone` (whoever to call back) and `on_site_phone` (the person at the location, when sent on their behalf)
  - `hazard_type` (default `unknown`)
  - `people_count`, `vulnerable_flags`, `depth_ref`, `injuries`
  - `voice_url`, `photos[]`, `text`, `battery_pct`
  - `status`, `priority_score`, `duplicate_of`
  - `device_id`, `suspected_spam` (default false), `spam_dismissed_by`, `spam_dismissed_at`
  - `created_at`, `last_location_at`
- `sos_locations`: location history.
- `sos_claims`: `sos_id`, `unit_id`, `claimed_at`, `released_at`, `release_reason`, `eta_band`, `eta_given_at`. Unique active claim per SOS.
- On `sos_requests` since 13 Oct: `kind` (`rescue` / `supplies`), `needs` (text array from a fixed list), `needs_note`, `supplies_left` (`none` / `today` / `days`) (4.10).
- `sos_offers`: `sos_id`, `unit_id`, `tier` (`rescue` / `coordination` / `supplies`), `round`, `offered_at`, `expires_at`, `responded_at`, `response` (`accepted` / `declined` / `timed_out`), `decline_reason`. Who was asked, when, and what they answered.
- `sos_events`: every status change, actor, note, photos.
- `rescue_confirmations`: `sos_id`, `method` (`requester` / `second_authority` / `admin`), `confirmed_by`, `photos[]`, `note`.
- `hero_points`: ledger with `unit_id`, `sos_id`, `points`, `reason`, `revoked_at`.

### Alerts and notifications
- `alerts`:
  - `hazard_type`, `level`, `reason`, `messages` (jsonb per locale)
  - `issued_by`, `issued_at`, `next_update_at`
  - `expected_onset_window`, `expected_return_window`
  - `superseded_by`, `cancelled_at`
  - `signals_snapshot` (jsonb)
  - `is_drill` (default false; a silent drill is readable by admins only), `template_id`
  - `drill_audience text[]` (empty on a real alert and on a silent drill; otherwise any of `admins`, `rescue`, `units`, `everyone`, and the drill is readable by and sent to exactly those)
- `alert_templates`: `code`, `hazard_type`, `level`, `label`, `reason` and `messages` per language (`{area}` is filled with the tambons named), `active`. Admins read; only the super admin writes.
- `alert_tambons`: links alerts to tambons.
- `alert_deliveries`: `alert_id`, `channel`, `recipients`, `line_messages_used`, `status`, `sent_at`.
- `push_subscriptions`: `user_id`, `endpoint`, `keys`, `created_at`.
- `line_quota_usage`: month, messages used, limit.

### Monitoring and admin
- `stations`: `source`, `code`, `name`, `point`, `basin`, `zone_id`, `bankfull_m`, `watch_m`, `warning_m`, `critical_m`.
- `observations`: `station_id`, `ts`, `variable`, `value`.
- `forecasts`: `source`, `target` (zone or point), `issued_at`, `valid_at`, `variable`, `value`, `member`.
- `thresholds`: per zone and signal, the values for each level, with a `provisional` flag and `set_by`.
- `admin_invitations`: `email_or_phone`, `role`, `invited_by`, `status`.
- `admin_members`: the admin team (6.1). `user_id` (null until their first sign-in), `email`, `full_name`, `duty` (a label), `deputy`, `status` (`invited` / `requested` / `active` / `revoked`), `added_by`, `note`, `line_sent_at`. Read by a super admin and a deputy; every write is a security-definer function.
- `admin_member_contacts`: `member_id`, `phone` (stored international, `+66…`, like every other phone in Jaga: an admin's number is read by people who may not be in Thailand). **No select policy**: the number comes only from `reveal_admin_phone()`, which logs the look (safety rule 5).
- `audit_log`: `actor`, `action`, `entity`, `entity_id`, `ts`, `details`.
- `handover_notes`: shift log entries.
- `impact_daily` (A13): one row per province per day — app openings, alerts delivered, SOS sent and their outcomes, reports, safe-place lookups, waiting-time medians and spreads. Written by a nightly job; the raw rows it counts are dropped.
- `impact_unit_totals` (A13): per verified unit — cases accepted, confirmed rescues, people reached, seasons active. Volume of help only; no score and no per-unit times.
- `usage_events` (A13): the short-lived raw counter rows, with a device hash that is salted per day so a phone cannot be followed across days. Deleted once the day is aggregated.
- `feedback` (A15, section 17): `kind` (rating, problem, idea, other), `rating` (1–5, optional), `liked` (text[], the chosen “what I love” items) and `liked_note`, `improve` (text[], multi-select) and `improve_note` — these four replace the single `topic` of the first draft — `screen`, `locale`, `app_version`, `device_kind`, `district_code` (optional, never finer), `role_at_time` (visitor, resident, authority, admin), `user_id` (optional), `message` (optional), `contact_ok` and `contact` (only with consent; cleared when the item is closed), `moment` (where it was asked: menu, after a closed request, after an ended report, after a finished case), `status` (new, read, planned, done, wont_do, hidden), `admin_note`, `handled_by`, `handled_at`, `change_ref` (the decision entry or commit it led to). For the public page (16 Oct 2026): `public_ok` (the sender's separate consent to show it), `display_name` (optional, anonymous by default), `public_status` (`not_requested`, `pending`, `approved`, `refused`), `approved_by`, `approved_at`, and `withdraw_key` (kept on the sender's phone so an anonymous comment can be taken back).

### Dam release (section 15)
All public to read and written only by the hourly job and the seed; the one exception is the
review queue, which is admins only.
- `dams`: `code`, `name`, `river`, `operator`, `province_code`, the ThaiWater ids, `point`,
  `spillway_point`, `outlet_point`, `reservoir`, `storage_max_mcm`, `storage_normal_mcm`,
  `geometry_source`, `geometry_note` (what the lines do and do not say, shown with them).
- `dam_reaches`: `dam_code`, `kind` (`outlet` / `main` / `tributary`), `source`, `seq`, `name`,
  `km_from_dam`, `length_km`, `line`. `source` is part of the key, so OpenStreetMap's geometry and
  S7's can sit here at once and be compared before one replaces the other.
- `dam_tambons`: which tambons each source's reaches run through, and whether by the river itself
  or only by a tributary. A geometric list, **not** a flood zone and not an arrival estimate.
- `dam_readings`: one row per dam per hour as the operator published it — storage, level, inflow,
  release, spill — plus when it was fetched.
- `dam_notices`: a confirmed release waiting for an admin to judge it, with the figures frozen as
  they were. `status` is `open`, `sent`, `dismissed` or `ended`; a dismissal is kept.
- `dam_feed_log`: how each hourly fetch went, so a silent feed is visible rather than looking calm.

### Donations, transparency and admin stipends
These tables are created in phase A11 only, not with the initial schema.
- `donation_settings`: single row.
  - `enabled` (feature flag)
  - `receiving_entity_type` (`personal` for now; `foundation` later)
  - `account_holder_display` (the name donors will see in their banking app), `promptpay_id`
  - `tax_receipt_available` (false for now) and text
  - relief links for flood victims
  - stipend policy fields (see section 12)
  - Switching to a foundation later is a settings change, not a code change.
- `donations`:
  - `donor_user_id` (nullable), `display_name`, `anonymous`
  - `amount_thb`, `method` (`promptpay` only for now; keep the column so more methods can be added later)
  - `received_at`, `message`, `show_on_wall`
  - `slip_url` (private), `status` (`submitted` / `verified` / `rejected`)
  - `verified_by`, `verified_at`
- `expenses`:
  - `category`, `amount_thb`, `spent_at`, `description`, `receipt_url`
  - `payee_admin_id` (nullable, stipends only, private)
  - `entered_by`, `approved_by`, `approved_at`
- `expense_categories`: hosting, messaging (LINE/SMS), domain, admin stipends, field verification, improvements. Editable by super admin.
- `admin_shifts`: `admin_id`, `started_at`, `ended_at`, `note`. Check-in/check-out from the admin console, used for stipend eligibility.
- `monthly_finance` (view): donations in, expenses by category, running balance. Only verified donations and approved expenses count.

## 9. Privacy and access matrix (enforced by RLS)

| Data | Visitor | User (own) | Verified authority (coverage area) | Admin |
|---|---|---|---|---|
| Alerts, safe places, hazard layer, gauges | read | read | read | read/write |
| Report counts (hex) and moderated photos | read | read | read | read |
| Place checks on a safe place (4.3) | the latest one's time and standing, and counts of what residents said, never who | same, and may send a check of their own (signed in, rate-limited); it writes the status only where no team covers the tambon | read the checks on the places the unit covers; write one for a place it covers | read all; write one for any place (every check logged) |
| Exact report location and reporter | none | own | read | read |
| SOS exact location, details, phone | none | own | read (phone reveal logged); a case unanswered for 30 minutes is also read by every rescue team, outside its own coverage (27 Nov) | read (logged) |
| SOS waiting with no team on it (27 Nov) | per tambon only: a count and the oldest wait to ten minutes, as a pulsing outline and a line above the map; never a point, phone or sender | own | read | read |
| SOS suspected-spam flag | none | none | read | read/write (bulk dismiss, logged) |
| Watched places and the stored person's name and phone | none | own (read/write/delete) | none | none |
| Households and vulnerable data | none | own (read/write/delete) | read only with rescue or coordination capability (logged) | read (logged) |
| Authority POC phones | none | the POC of the unit that accepted their own open SOS (logged, 5.3) | read within shared coverage (each reveal logged) | read (logged) |
| Authority org name and official phone | read only if `public_contact_opt_in` | same | read | read |
| Any personal phone number | never | own | as above, logged | as above, logged |
| Coverage / responsibility map | covered or not per tambon only (27 Nov) | covered or not per tambon only | read, with team counts and own tambons | read |
| Which tambons Jaga's users are in (`tambons_with_people()`, 21 Oct) | none | none | none | read, admin only - it is the area tick for a drill, and it says where people are |
| A drill that is sent | only one sent to everyone | only one sent to everyone | only one sent to their own kind of unit, within coverage | read, all |
| Audit log | none | none | none | read |
| App usage counts (install code, chosen tambon, rough city, device; 14 Oct) | none | none | none | counts only, via `admin_usage()`; never one phone's row |
| Ratings and feedback (section 17) | send; read the approved comments and the published figures | send; read and delete own, published or not; read the approved comments | same as a user | read all, triage, approve or refuse for the public page; the contact given for a reply is shown on a logged tap |
| Monthly finance summary, opted-in donor wall | read | read | read | read |
| Donation records (amount, name, message) | none | own | none | read/write if finance permission |
| Transfer slips | none | own (upload) | none | read if finance permission; deleted 30 days after verification |
| Expenses | summary only | summary only | summary only | write if finance permission; super admin approves |
| Stipend payees (which admin, how much) | total and number of admins paid only | same | same | finance admins and super admin only |
| Admin shifts | none | none | none | own shifts; finance admins and super admin read all |

**PDPA:**
- Record consent with its purpose and timestamp.
- Let users delete their account and data.

**Proposed retention (open item, owner to confirm):**
- Personal fields of closed SOS cases (phone, exact location history) are masked 180 days after closure. Aggregates are kept for research.
- Reports are anonymized after 12 months.

## 10. Non-functional requirements

- **Performance:** the home screen loads in under 3 s on throttled 3G. The map is lazy-loaded.
- **Load:** survive a burst of about 5,000 users opening the app within 10 minutes of an alert push. Cache public alert status at the edge for 60 s.
- **Availability:** each data source can fail without breaking pages. Show last-update times.
- **Security:**
  - RLS on every table.
  - Rate limits on OTP, reports and SOS.
  - Audit logging.
  - No secrets in the client.
- **Browsers:**
  - Android Chrome, recent versions.
  - iOS Safari 16.4 or later for push.
  - The core functions work without push.
- **Attribution:** show Open-Meteo attribution wherever its data appears.
- **Offline:** app shell, the last-known alert status of home and saved tambons, top-3 safe places, hotlines, the SOS and report queue, and basemap tiles around home (small, bounded area).

## 11. Design direction

- **Audience:**
  - villagers of all ages, including elderly people and people with low literacy
  - low-end Android phones
  - bright outdoor light
  - high stress
- **Primary job:** "What is my risk, what should I do right now, and how do I get help?"
- **Principles:**
  - One primary action per screen.
  - The alert status is the hero of the home screen.
  - Every primary action has an icon plus a short label.
  - Large type, high contrast.
  - The map is secondary for villagers and primary for authorities and admins.
- **Brand:** the app is Jaga. `docs/brand.md` is the source of truth for the logo, color tokens, the alert palette, typography (IBM Plex Sans Thai) and voice.
- **Colors:** the brand slate and teal stay calm and never signal status. The alert palette (green / yellow / orange / red, plus blue for return and grey for stale) follows common Thai disaster conventions and carries all of the meaning.
- **Tone:** care, not surveillance. The logo, a j sheltered under a canopy, means looking out for each other; the copy never talks about watching people.
- **Process:** before building screens, show component-level details and ASCII wireframes (home, SOS flow, alert console, Transparency tab) built on the brand tokens, for owner approval.

## 12. Donations, transparency and admin stipends (support the app)

**Purpose.** Let people fund the maintenance and operation of the app itself: running costs, improvements and small stipends for active admins. Show them clearly where the money goes.

**Scope, stated on every donation screen:** "Donations support the maintenance and operation of this app only. We do not collect or distribute money or goods for people affected by floods or other disasters. To help affected people, please use these official channels: [relief links]." The relief links are configurable in `donation_settings`. Organizing relief donations may be considered in the future, only after a foundation is registered and a separate legal review.

**Feature flag.** The whole feature is off by default. The super admin turns it on only after the legal check (open item 9) and the account setup are done.

**Receiving account (for now).**
- A dedicated Thai bank account in the founder's name, used only for this app and never mixed with other money, with its own PromptPay ID.
- When scanned, Thai banking apps show the account holder's name. The page therefore states it plainly, for example: "Account name: [owner's name], founder of this app. An account used only for this project until a foundation is registered."
- No tax receipts are issued, and the page says so.
- Moving to a foundation later changes only the settings and the page text.

**Where it appears:**
- A "Support the app" (สนับสนุนแอป) page, reached from the menu or About page.
- Never on the home screen while the user's tambon is at `warning` or `evacuate`.
- Never in SOS, report or alert flows. Never in push or LINE notifications.
- One optional, dismissible thank-you card after a user's SOS case closes, shown no earlier than 7 days later. Owner to confirm.

**Giving method: Thai PromptPay QR only.**
- The QR is generated on the device from the configured PromptPay ID (standard EMVCo payload), with an optional amount field.
- No payment gateway and no fees. Any Thai banking app can scan it.
- A "Save QR image" button lets users pay from the same phone.
- Bank-transfer text and international links are not in the MVP. The data model allows adding them later.

**"I donated" form (optional):**
- Fields: amount, date, display name (or anonymous), short message, "show on donor wall" opt-in, optional transfer slip photo.
- Finance admins verify submissions against the bank statement. Only verified donations count in the totals.
- Slips are private and deleted 30 days after verification.

**Transparency tab on the main dashboard (public):**
- The second tab on the main dashboard (section 4.2), also linked from the "Support the app" page.
- **This month:**
  - verified donations and number of donors
  - expenses by category
  - running balance
- **Since launch:** cumulative donations in and money spent.
- **History:** a monthly bar chart with a table beneath it.
- "Last updated" date, and a note that only verified donations and approved expenses are counted.
- A plain "How to support the app" link to the QR page. No pop-ups, banners or pressure.

**Also on the Transparency tab:**
- Plain-language notes on what was funded, for example "LINE Pro plan for November" or "stipends for 5 active admins during the November event".
- Stipends are shown as a monthly total plus the number of admins paid. No names, unless an admin consents.
- Opted-in donor wall: names or "Anonymous", amount bands rather than exact amounts (owner to confirm), messages after moderation.
- The receiving-account disclosure and the "no tax receipt" line.

**Admin stipends policy (defaults; owner sets the numbers):**
- **Funding order each month:** running costs first (hosting, LINE, SMS, domain). Stipends come only from the surplus, capped at a set share of that month's verified donations.
- **Eligibility:** active admins with logged shifts (`admin_shifts`). The rate is per shift of a minimum length, with a monthly cap per admin.
- **Approval:** the super admin approves every stipend payment. Each one is recorded as an expense in the "admin stipends" category, with the payee kept private.
- **No debt:** stipends are never paid in advance, and never promised when donations don't cover them.
- **Conflict of interest:** because the receiving account belongs to the owner, the owner's own stipend (if any) is decided in open item 10 and disclosed publicly.

**Admin tools:**
- A `finance` permission flag for selected admins. The super admin approves expenses and stipends before they appear publicly.
- Shift check-in/check-out in the admin console, and a monthly stipend worksheet: eligible shifts per admin, amounts, cap applied, surplus available.
- CSV export for bookkeeping.
- Every action is audit-logged.

**Budget:** zero fees for PromptPay. Stipends are paid only from donations, never from the $30–150/month running budget.

## 13. Multi-hazard readiness

**Principle:** design for several hazards now, because it is cheap in the schema and UI and expensive to retrofit. Build only flood for 2026.

| Hazard | Forecastable? | Likely approach later | MVP |
|---|---|---|---|
| Flood (river/coastal) | Yes, hours to days | Current science plan | Active |
| Flash flood | Partly, minutes to hours | Rainfall-threshold nowcasts for steep catchments; existing Thai agency flash-flood risk products if accessible | Placeholder |
| Landslide | Partly | Rainfall intensity–duration thresholds plus slope and susceptibility maps | Placeholder |
| Fire (forest/peat) | Partly | Satellite hotspot detection (NASA FIRMS) plus fire-danger weather; the peat swamp forest in Narathiwat is a known dry-season risk | Placeholder |
| Fire (house/urban) | No | SOS and reports only | SOS works |
| Earthquake | No | Post-event only: official quake reports, SOS, damage reports, safe open spaces | Placeholder |

**Placeholder behaviour:**
- Hazard switcher chip labeled "Coming soon" (เร็วๆ นี้).
- Tapping it shows a short card: what the feature will do, "Forecasts for this hazard aren't available yet. This does not mean there is no risk.", then the SOS button and the right hotline (for example 199 for fire).
- No fake data, no empty map layers, no "all clear" colors.

**What works for every hazard from day one:**
- SOS (with the optional "what's happening" field), the case workflow for authorities, admin escalation and hotlines.

**Adding a hazard later:**
- Set its row in `hazards` to `active`.
- Add its report fields, alert checklists (th/ms), safe-place suitability, and data sources or models.
- Any automated signals remain advisory; admins issue alerts.

## 14. Open items (owner to decide)

1. Decided 14 Oct 2026: the Malay screens use Rumi (Latin letters). Jawi stays possible later, so layouts stay RTL-safe.
2. The project SOS phone line for SMS and call fallback, and who staffs it.
3. SMS provider (a Thai local provider is preferred for cost). Deferred until after launch (30 Sep); phone sign-in goes live once it is chosen. Decided fallback: LINE Login for authorities, with the POC phone verified by an admin call.
4. Hero score weights. Decided 9 Oct 2026: the hero score and its leaderboard stay inside the authority and admin consoles; the public impact page of section 16 shows every unit's volume of help without any ranking.
5. Retention periods (section 9).
6. Decided: the app is named Jaga (จากา). Still open: confirm the Thai spelling, the trademark and app-store search, and the domain (see docs/brand.md).
7. Whether to require a second admin for Evacuate alerts, beyond the confirmation step.
8. Decided: donations go to a dedicated account in the founder's name for now, moving to a foundation once registered. Still open: set up a separate account and PromptPay ID used only for the app.
9. Legal check. Public fundraising in Thailand falls under the Fundraising Control Act B.E. 2487 (1944). Confirm with a Thai lawyer or the district office whether a permit is needed for this setup, or whether a partner foundation covers it.
10. Stipend numbers: rate per shift, minimum shift length, monthly cap per admin, cap as a share of monthly donations, and whether the owner takes a stipend (recommended: no, while the account is in the founder's name). Also: amount bands vs exact amounts on the donor wall, and whether to show the post-rescue thank-you card.
11. Test the Jaga mark (the j sheltered under a canopy) with residents from both communities, including elderly people. If it reads as surveillance, apply the softening in docs/brand.md.
12. Which hazard to add after flood, and when (a 2027 decision).
13. Whether the Transparency tab should appear before donations are switched on, showing only running costs paid by the founder.

Decided on 28 September 2026 (details in docs/decisions.md): SOS phone optional; SOS never rejected (merge + suspected-spam flag); phone privacy and org opt-in; household access by capability; stale marker; no eye icons; 77 provinces seeded; tide source chosen in A8; budget about $45/month off-season.

## 15. Dam and reservoir release warnings

Added 9 Oct 2026 (decision of that date). Releases from Bang Lang dam flood land along the Pattani River, often with little warning. Jaga gives the dam's operator a direct way to warn the people downstream.

**Six reservoirs, not one** (added 14 Oct 2026, the owner's request). Bang Lang is the largest by
a factor of thirty, but it is not the only reservoir upstream of a town in the four provinces.
ThaiWater serves five more, all the Royal Irrigation Department's, and Jaga treats them the same
way as far as their data allows:

| Reservoir | Province | Capacity | Below it |
| --- | --- | --- | --- |
| Bang Lang (EGAT) | Yala | 1,590 Mm³ | the Pattani River, 134 km, 55 tambons |
| Khlong Sadao | Songkhla | 57 Mm³ | Khlong U-Taphao through **Hat Yai**, 123 km, 17 tambons |
| Khlong La | Songkhla | 21 Mm³ | 8 km of stream, then OpenStreetMap stops |
| Khlong Chamrai | Songkhla | 6 Mm³ | no channel mapped |
| Klai Ban | Narathiwat | 3.7 Mm³ | no channel mapped |
| Ban Baik | Yala | 1.2 Mm³ | no channel mapped |

Three things follow from the differences, and each is visible on the screens:

- **The RID reservoirs publish once a day**, in ThaiWater's `dam_medium` list, and there is no
  history endpoint for them at all (checked 14 Oct 2026). A reading therefore carries the window
  it covers (`dam_readings.window_h`), every flow divides by that window, and the screens say "this
  reservoir is reported once a day" rather than showing a day's mean as if it were the latest hour.
- **Each dam is graded by its own rules** (`dams.grades`, merged over the shared defaults). Bang
  Lang's thresholds are measured against fifteen years of its own archive; the RID reservoirs have
  no archive at all, so theirs are stated as plain proportions of their own capacity - a release of
  a tenth of the reservoir in a day, a fifth arriving in a day, a twentieth of rise - and are
  **provisional** until a season of readings exists. A reservoir with no power station says "the
  release is high for the size of this reservoir", never "above the turbines".
- **A reservoir with no mapped channel below it keeps its figures and gets no path**: no release
  zone, nobody to warn, no release notice to send, and the screens say that OpenStreetMap has no
  channel there rather than drawing a guess (safety rule 8).

**Whose home screen a reservoir reaches** (narrowed by the owner on 14 Oct 2026): only someone
whose own area, or one of the places they watch, is on that reservoir's own path. Being in the same
province is not being in the water's way. Where two reservoirs can reach the same place, the home
screen carries the larger one, and every reservoir is one tap away in the map's legend.

- **Role.** A dam operator is an authority unit of its own kind, verified by an admin like any other unit. It has one power the other units lack: it can send a dam release notice. Registering as one grants nothing by itself - the power exists only once an admin has tied the verified unit to a named dam, after confirming with the dam that these are its people. An admin unties it in one tap. And it is only that one power: a unit that *only* operates a dam is not a team in the field, so its coverage area opens none of the sensitive reads a rescue team has - no request for help, no requester's phone, no vulnerable household, no case board (safety rule 5, data minimisation). A unit that runs boats as well as a dam keeps everything a team has.
- **The notice.** The operator enters when the gates open (or opened), the release in cubic metres per second, and optionally when it is expected to end. Nothing else is free text: the message comes from a reviewed template in Thai, Malay and English.
- **Where it goes.** To a fixed zone (from S7): the tambons along the river below the dam, **and the lower reaches of the streams that join it**, where a rising main stem backs water up into the tributary instead of letting it drain. The operator cannot widen it. Everyone whose home or watched place is in the zone is notified at once, each with the arrival range for their own tambon; reminders follow as that time comes closer.
- **Sound.** The notice carries the dam release sound of 4.8, its own and used for nothing else, with its own vibration pattern. It repeats, unlike every other alert sound: this is water released upstream minutes or hours before it arrives, and the first notification is the warning.
- **What people see.** The alert names the dam, the release, the issuer, the time, and for their place "water is expected between [earliest] and [latest]", with the note that this is an estimate from past releases. The earliest time already has the safety margin taken off. Then the same actions as any alert: the nearest safe places, high ground for cars, SOS, hotlines.
- **Admins.** Told at the same moment. They can extend, supersede or cancel the notice, and they see the dam's state (storage, level, release, spill) on the signal dashboard at all times.
- **Until an operator has joined**, admins send the same notice from the same template.
- **Safety rules.** A person publishes every notice (rule 2). The estimate is always a range with its source and time (rule 8). The notice never replaces an alert level; the level for the zone is set by the template and can be raised by an admin.

### Built so far (9 Nov 2026)

All of it: the map, the figures, the two tiers, the admins' screen (part 1, 13 Oct) and the dam
operator's own screen (part 2, 9 Nov). What is left is not code - it is the contact at the dam.

- **On the public map, always.** The dam, its main spillway and its outlet are marked and
  labelled, the reservoir is drawn faintly enough to read the tambon alert colours through, the
  river below the dam is drawn wider than any other line of ours, and the lower reach of each
  mapped tributary is drawn dashed. The water colour never changes with the dam's state: only the
  alert palette shows a level. Light and dark both.
- **The figures.** `pg_cron` reads ThaiWater's hourly series into `dam_readings` once an hour, and
  `dam_signal()` grades the newest reading by named criteria in `system_settings.dam_grades`.
  Tapping the dam opens a card with storage, level, outflow, spill and the rate of rise, each with
  the hour it is for and how old it is.
- **The day behind that hour** (added 11 Oct 2026, the owner's request). Beside the hourly figures,
  `dam_daily()` sums the last 24 hours of readings into the mean outflow and the mean inflow in
  m³/s and the volume each amounts to in million m³, with the spillway's share named when there
  was one. The window ends at the newest reading, not at the clock, because the feed lags; each
  mean says how many hourly readings it rests on, since the feed has gaps. The hourly figure on its
  own can say the opposite of what the day did: on 11 Oct the newest hour had the dam releasing
  nothing while the day behind it had passed 3.98 million m³ downstream. The card carries both
  flows; the quiet notice carries only the day's release, because it is read on the home screen.
- **The fortnight, as two charts** (added 12 Oct 2026, the owner's request). `dam_days()` gives one
  row per Bangkok day - the mean release, the mean spill, the volumes and where the reservoir
  ended - and the dam's card draws the last fourteen: the daily mean outflow, and the daily mean
  discharge over the spillway when there was any, **on the same scale** so their heights can be
  compared. The run of rising or falling days is also said in a sentence, counted over whole days
  only, because the feed publishes part of today. A day with no readings is drawn as a gap and a
  published day of nothing keeps its mark: "released nothing" and "published nothing" are
  different facts. The charts are the record, never a forecast, and they say so.
- **The reservoir behind those releases** (added 12 Oct 2026): a third chart, the storage at the
  end of each day as a line, on an axis that runs **from empty to the dam's maximum capacity**,
  with the capacity at normal high water marked across it. The axis is never fitted to the days
  drawn: an ordinary fortnight moves a fraction of a per cent, and a zoomed axis would turn
  rounding into a mountain range. A gap in the feed breaks the line rather than being drawn
  through.
- **The state in colour** (added 12 Oct 2026, the owner's request): green for the normal range,
  yellow for watchful, red for a confirmed release, grey when there are no figures - Jaga's own
  alert hues, as a pill rather than the badge a level wears, with an icon and a word, on the card,
  the notice, the war room and the dam's marks on the map. The water keeps its own colour. See
  docs/brand.md; the screen always says these are the dam's figures, not an alert from Jaga.
- **The instrument panel at the head of the report** (added 14 Oct 2026, the owner's request for a
  report with some awe in it for a reader who knows water): a slate panel with a dial of how full
  the reservoir is, normal high water marked on the dial, and the readings as cells with their
  units and their datum - storage, reservoir level in m MSL, inflow, total outflow with the
  spillway's share, and the measured change in storage in million m³ an hour. Three rules inside
  it: the fullness is named against **both** denominators, the maximum and the capacity at normal
  high water the bulletins quote; where the newest hour carries no storage - which is how Bang
  Lang's feed arrives on some hours - the panel falls back to the newest figure of the day and
  says which day it is, rather than showing nothing; and an hourly dam's flows carry the day's mean
  beside the hour. The panel is brand slate and teal, which never carry a status: the state stays
  in the chip beneath it, and the card still says these are the dam's own figures. The home screen
  does not carry the panel - it must stay light on slow 3G.
- **The drawing in the report** (added 13 Oct 2026, the owner's request): the dam's card on the map
  opens with the same animated cross-section the home screen carries, above the state chip and
  without its own caption, because the chip, the grade line and the figures below already say it.
  The home-screen card carries a button into that whole report (`/map?dam=<code>`), so the report
  is one tap from the home screen rather than a tap on a mark a few pixels wide.
- **The drawing of the dam's state on the home screen** (added 13 Oct 2026, the owner's choice of
  three): a cross-section of the dam, animated, where everything that moves is a published figure -
  the reservoir against the capacity at normal high water, and the water leaving at the speed it is
  really leaving, with the spillway drawn only when a gate is open. A dam that has published
  nothing stands still, in grey. Motion is never the only channel: the state's colour, an icon, the
  word and the figures sit beside it, and nothing moves under `prefers-reduced-motion`. **Who sees
  it:** inside the quiet notice for anyone on the river below the dam, and as a card of its own for
  everyone whose area or watched place is in Yala, Pattani or Narathiwat - including the people on
  the river on an ordinary day, when the notice has nothing to say and draws nothing. The card
  names their own river in that case and otherwise says the water runs into a river that is not
  theirs; it never says water is coming. **Songkhla is excluded on the evidence**: the tambons the
  released water runs through are in Yala and Pattani only and the river ends in Pattani Bay, so
  the dam's water does not cross the divide into the Songkhla Lake or U-Taphao basins.
- **The readings on that drawing** (added 18 Oct 2026, the owner's request): the cross-section is
  drawn as a real embankment dam - crest road, clay core, intake tower, the gated spillway chute,
  the powerhouse on the bank and the tailwater below - and carries four readings written on it:
  how full the reservoir is as a share of its capacity, the stored volume in million m³, the
  reservoir level in m MSL, and both flows, what is arriving and what is leaving, with the
  spillway's share named only while a gate is open. The readings are HTML over the drawing rather
  than text inside it, each on a plate of the box's own background, so they stay legible at any
  width and in both themes; the box is capped so the figure never fills the dam's full report. The
  storage comes from the same helper the report's instrument panel uses, including its fallback to
  the newest figure of the day, so the drawing and the panel can never show different figures for
  the same hour. A dam that has published no storage is drawn with no water at all and says so.
- **The quiet tier** (`watchful`, or a release the app has not confirmed yet): a notice on the home
  screen and the map for anyone whose area or watched place is on the river below the dam. No
  alert level, no alert colour, no sound, no notification. It says it is not an alert from Jaga
  and that nobody can yet say when the water arrives.
- **The loud tier** (`releasing`, confirmed over two readings): one row in `dam_notices` for the
  admins, on the war room below the unanswered-SOS gate. They record whether they sent the notice.
  Sending it is still a person's act and is the rest of this section.
- **The arrival ranges** (added 13 Oct 2026; measured by S7 on the river gauges, 12 Oct). Every
  tambon on the path has one range for the first rise and one for the highest water, in **hours
  after the gates open**, with a safety margin already taken off the early end (`dam_arrivals`).
  They are shown on the dam notice, on the dam's card and on the home-screen card, always with the
  sentence saying they come from gauge records and not from a forecast or a hydraulic model. A
  **clock time** appears only where a person has said when the gates opened, which happens when the
  release notice is sent - never from the hourly feed, which lags by hours. Someone watching several
  places is given the nearest one to the dam, because that is when their water comes; a place on a
  side stream is told its time belongs to the junction.
- **Sending the notice** (added 13 Oct 2026, phase A12 part 1 complete). `/admin/dam-release`: the
  admin enters when the gates opened, the release in m3/s, optionally when it is expected to end,
  the level and the next update, and reads the exact notice before sending it. They write no words:
  the three languages are built from the template in `messages/*.json` (`dam.release.*`), and the
  zone is the dam's own tambons with no control to change it. `admin_send_dam_release` stores the
  alert with the measured onset window and writes the send to `audit_log`; `admin_cancel_alert`
  withdraws one, also logged. The level is the sender's choice of watch, warning or evacuate - the
  form starts at **warning**, which settles the open item of 9 Oct, and the figures never choose it.
  Until an operator at the dam has a screen of their own (part 2), admins send it.
- **A rule must hold for two readings** before it grades: the archive holds impossible single
  hours, and one of them must not wake an admin. The lone reading is shown, waiting for the next.
- **The feed lags by hours.** It is a record that trails reality, not a real-time warning, which
  is why the operator's own screen below matters.

- **The operator's own screen** (added 9 Nov 2026, phase A12 part 2 complete). `/authority/dam`:
  the same form as the admins' with their own dam filled in, the same reviewed template, the same
  fixed zone, and the same three levels starting at warning (the owner, 9 Nov). The last line of
  the notice names the dam rather than a Jaga admin, because safety rule 3 puts the issuer on
  every alert. `operator_send_dam_release` checks that the caller holds that dam through the
  admin's tie and is the unit's owner or an active dispatcher - a field member sends nothing - and
  writes the send to `audit_log` under their own account. Jaga's admins are told at the same
  moment: a queue in the bell and one push per notice.
  - **"The release has ended"** (the owner's choice, 9 Nov). The dam is the only one who knows the
    gates are shut, so it may say so - but closing them is **not** an all-clear. The water already
    released is still travelling, and the furthest tambon is most of a day away, so the end
    message supersedes the notice **at the same level**, keeps its zone and its arrival window,
    and says in its own words that the level stands. Standing a level down remains an admin's act.
    The operator may end a notice an admin sent for their dam; only an admin may withdraw one.
  - **Withdrawing.** The operator can withdraw a notice it sent itself, while it is in force,
    logged like the sending. It cannot withdraw one of Jaga's own.
  - **A drill switch**, on this screen and (new) on the admins'. `is_drill` with the audience
    `admins`: the real function, the real zone, the real template, and nobody outside Jaga's
    admins sees or hears it. It is how the screen is demonstrated in a control room, and how the
    admins' own path can finally be rehearsed. A sent drill never carries the template's words.

Open: who at the dam will use it (the owner makes the contact); which geometry to keep once S7 steps 2–3 can be compared with OpenStreetMap's (the owner decided on 10 Oct that OSM's stays until then, and that both are to be shown side by side before anything is replaced).

## 16. Impact record and public transparency

Added 9 Oct 2026 (decision of that date), built after launch (A13) on the first season's real data. Jaga keeps a record of what it carried and what the teams did with it, and publishes it so that anyone — the people in the four provinces, the teams themselves, funders, press — can see what the app achieved and who did the work.

**The honesty rules come first.** This page is a transparency page, not marketing.
- **Jaga never rescued anyone.** It carried a request to a team; people on the ground did the rescue. The wording is "requests Jaga carried to a team" and "rescues the teams confirmed", never "lives saved by Jaga".
- **The failures are published beside the successes:** cases no team accepted, cases that reached the admins, median and longest wait before a team accepted, cases closed without the requester confirming, alerts issued late. A page with only good numbers is not transparency.
- **Jaga does not know what happened outside the app.** The page says so: most people in a flood are helped by neighbours, and none of that is in these figures.
- Every figure carries its period, the moment it was computed, and a plain note on how it was counted.

**What is recorded** (a nightly job aggregates and then drops the raw rows):
- **Requests and outcomes:** cases by status and outcome; people reached; cases involving vulnerable people (counts only); cases no team accepted; cases closed without confirmation. Waiting times — sent to first offer, to accepted, to on site, to confirmed — as the median and the spread **per province**, never per case and never per unit in public.
- **Who helped:** per verified unit, the volume of its help: cases accepted, confirmed rescues, people reached, seasons active. **No ranking, no league table, no per-unit response times in public** (those stay in the authority and admin consoles, where they are management information, not a scoreboard). Units are listed by province and name. A unit with few cases is not last in a table; it is simply listed with what it did.
- **No individual is ever named.** Credit goes to the unit and its organisation. A volunteer did not sign up to be a public figure, and a name beside rescue places and times is a safety matter in these provinces.
- **Alerts:** how many were issued per level, the tambons covered, how many people were notified, how much was delivered, and the lead time before the water where that can be measured.
- **Usage, per province per day:** devices that opened the app, alerts delivered, SOS sent, reports filed, safe-place lookups. Counted by Jaga's own code, never by a third-party analytics service: no cost, no visitor's address leaving us. A device is counted through a **salted hash that changes every day**, so the same phone cannot be followed from one day to the next; the raw rows are dropped once the day is counted.

**The admins' usage dashboard (added 14 Oct 2026, owner's request; decision of that date).** Before A13, an admin page `/admin/usage` shows who has Jaga open now, on what, from where and how engaged people are. It is fed by Jaga's own counter: a random install code made on the phone (never joined to an account, name or number), the tambon chosen in the app, the rough city of the internet connection (0.1 degree; the address itself is never stored), the kind of phone and browser, and the screens opened. Raw rows are kept 90 days, then only day totals (`usage_daily`). A browser that sends Global Privacy Control is not counted. This replaces, for the admin console only, the "device hash salted per day" above; the public `/impact` page stays at province and day.

**Privacy (on top of section 9):**
- Aggregates only. Never a point, a name, a phone number or an exact time.
- Province and day are the finest grain published. Anything finer is only for the admin console, and a figure that could point at one household is not published at all.
- The published aggregates survive the 180-day masking of personal fields in section 9; they contain nothing personal to mask.

**Where it lives:** its own public page, `/impact`, open without an account, linked from About and the footer. It is **not** on the home screen, **not** a tab on the map dashboard, and it never sends a notification or shows a badge. Nothing links to it from an SOS, report or alert screen. The same discipline as the donation rules (safety rule 9): nothing competes with a request for help.

**Export:** the published aggregates can be downloaded as CSV and JSON, so anyone can check the arithmetic and a funder can reuse it without asking.

## 17. Ratings, feedback and the public comments page (built 27 October 2026)

Added 15 Oct 2026 (owner's request), built on 27 Oct 2026 as A15: `/feedback` for everyone, `/admin/feedback` for the admins, `feedback` and `feedback_outcomes` in the database. People who use Jaga rate it and say what worked and what did not, and every answer is kept in the database with what the team did about it, so the app improves season by season on evidence rather than guesses.

**Never in the way of help.** The same discipline as the donation rules (safety rule 9):
- No rating prompt, star bar or feedback link inside the SOS, food-and-water, report or alert screens, in a notification, or on the home screen while the person's area or a watched place is at Warning or Evacuate.
- Never while a request is open. A request is asked about only after it has closed, and the ask is one line that can be ignored.
- Nothing is ever required: no rating before a feature works, no sign-in to send one, no "rate us" pop-up over a page.

**Where people can give it:**
- **A page of its own, `/feedback`** (owner, 16 Oct 2026): the rating, the topic and the comment at the top; Jaga's own figures and the approved comments below them. Open without an account, in all three languages. Its words, like every other screen's, come from `messages/*.json`, with the Thai approved by the Thai reviewer.
- Always: "Rate Jaga / tell us something" on the Account page, in About and in the footer, for visitors and signed-in people alike, each going to that page.
- At a few quiet moments, asked once and never repeated within 30 days on that phone (the phone remembers): after the person's own request has closed and been confirmed; after their flood report has ended; for a team, after it has finished a case. Admins see an ask after their first week and then once a season.
- In LINE: a reply to a short question in the rich menu ("How is Jaga for you?") lands in the same table.

**What is asked (owner, 16 Oct 2026):** three questions, none of them required, in this order. **1. How is Jaga for you** — a rating from 1 to 5 shown as faces with a word under each (never colour alone, never stars only, readable by people who read little). **2. What you love about Jaga** — a list of what Jaga is for (warns in time, asking for help is easy, the flood-risk map, safe places and routes, live river levels, works on a bad signal, the hotlines are easy to find, easy language, no sign-up needed), **as many as they like**, ending in “other”, plus a box for their own words. **3. What should be better** — the same again, **as many as they like**, from a list that names Jaga's real weak points rather than a flattering one: warned too late, warned too often, does not cover my area, no team picked it up, the app is slow to open, the map is hard to read, the Malay is incomplete, the safe-place details are wrong, the notifications do not arrive, hard for older people, other — plus its own box. Both lists are multi-select and both keep their own free text, so the chips stay countable while nothing caps what a person can say. The two lists replace the single topic of the first draft: they sort better, and “what should be better” becomes a ranked list of work rather than a pile of free text. **Warned too late and warned too often are deliberately both offered** — a warning system fails in both directions, and only the people living there can say which way it is failing (safety rule 8). Thai, Patani Malay and English. A short voice note (60 s or less) may be added later for people who would rather speak than type.

**What is stored with it, automatically:** the screen, language, app version, kind of phone (as the usage counter reads it), the role at the time, and the district the person chose, never the tambon, never GPS. A rating sent after a request carries the link to that case for admins only, so a bad experience can be looked into; the public never sees it.

**Privacy (on top of section 9):**
- Anonymous is allowed. A signed-in person's feedback carries their account so they can read and delete it.
- A contact (phone, LINE or email) is stored only if they tick "you may contact me about this" (consent recorded with its purpose), shown to an admin only on a logged tap, and cleared when the item is closed.
- Comments are free text and may contain personal details: admins only. Comments are anonymised after 12 months; ratings and topics are kept as figures.
- Rate-limited per phone and per account. Abusive or spam items are hidden by an admin, never deleted silently.

**The public page (owner, 16 Oct 2026).** `/feedback` both collects and publishes.

- **A comment is public only after an admin approves it**, the same discipline as report photos (6.5). Sending is not publishing: the sender ticks "you may show this on Jaga's feedback page" as a consent separate from sending at all, and may give a display name or stay anonymous (anonymous is the default). Without that tick the comment is admins-only, exactly as before.
- **What an admin may approve:** a comment about the app — what worked, what did not, what is missing. **Never** one that asserts anything about flooding, water levels or whether an area is safe, even if it is true; and never one carrying a phone number, an address, a vehicle plate, a named person, or anything about a particular SOS case. Those stay admins-only. A page of Jaga's own must not carry an unchecked claim about the water (safety rules 3, 6 and 8).
- Above the published list, in words: these are people's opinions of the app, not flood information. The list carries no alert colour, no level and no hazard icon, and no comment is ever quoted on an alert, map or home screen.
- **Taking it back.** A signed-in person deletes their own comment, published or not, and it leaves the page at once. An anonymous sender has the same power through a key kept on their phone, the way a request for help is read back without an account — otherwise a published anonymous comment could never be withdrawn.
- An approved comment that later proves wrong or abusive is hidden by an admin, never silently edited. The 12-month anonymisation keeps only what was consented to and already shown (the display name and the words); everything stored around it is anonymised on the same clock.
- **Jaga's own figures, published with the unflattering ones** (the discipline of section 16): the average rating and the number of answers for the period, the trend by month, **what people most often say they love**, and **what they most often say should be better — named, counted, and beside what was done about each**. The improvement counts are the page's honest half: a work list with numbers against it, not a star rating. A figure is published only once a period has at least 20 answers; below that the page says so instead of showing a number (my call, overrulable).
- The finest grain published is the whole service area, by month, by screen and by language. District, role, device kind, the moment of the ask and any link to a case never leave the admin console.
- No donation prompt on the page (safety rule 9); no link to it from the SOS, food-and-water, report or alert screens, from a notification, or from home while the person's area or a watched place is at Warning or Evacuate. The page stays reachable at its address throughout: it is the invitation that stops, not the door.

**The record for continuous improvement:**
- An admin page lists every item with filters (rating, topic, screen, language, role, status) and a trend view: average rating per month, per screen and per language, and the share of each topic. Charts follow the dataviz skill.
- Each item is triaged: new → read → planned / done / won't do, with a short note. "Planned" and "done" items name the decision entry or commit that came from them, so a change can be traced back to the people who asked for it.
- After each season (and before the next one starts) the admins review the record: the lowest-rated screens, the most frequent problems, what was changed and whether the rating moved. The summary goes into `docs/decisions.md`.
- A person who left a contact and whose item is done gets one short message saying what changed.
- Optional, owner to decide when built: a public "You said, we did" list on About, written by admins, with no one's words quoted without their consent.

