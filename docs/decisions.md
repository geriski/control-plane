# Decisions

Decisions made where SPEC.md was ambiguous or where the build deviates from it. Newest last.

## Process and tooling

1. **Milestones M0–M4 built in one pass.** The spec says to stop after each milestone. The owner then
   asked for "a playable engine" with placeholder content, so M0–M4 were built together, plus the M5
   balance script and saves. Each milestone still has its own commit. M5's content and tuning pass is
   left for the real content.
2. **TypeScript is pinned to 6.0.x.** `typescript-eslint` doesn't support TypeScript 7 yet.
3. **Scripts run with Node's built-in type stripping** (`node scripts/x.ts`, Node ≥ 23.6) instead of
   adding `tsx`. That's why source files import each other with `.ts` extensions
   (`allowImportingTsExtensions`) and avoid non-erasable syntax (`erasableSyntaxOnly`).
4. **Tooling packages beyond the listed stack**, all standard glue for that stack:
   `@vitejs/plugin-react`, `@tailwindcss/vite`, `typescript-eslint`, `@eslint/js`,
   `eslint-plugin-react-hooks`, `globals`, `@types/react`, `@types/react-dom`, `@types/node`.
   No runtime dependencies beyond the list.
5. **No `remark-gfm`**, so markdown tables don't render. The contract's service-credit table is a
   list. Ask before adding it.
6. **The engine purity rule is lint-enforced.** ESLint bans React, the store, DOM globals,
   `Math.random` and `Date.now` in `src/engine`.

## Engine API

7. **Content is the second argument** of engine functions that need it:
   `queueChange(state, content, change)`, `endWeek(state, content)` and so on. The engine is pure,
   and content isn't part of the saved state.
8. **`respondToEvent` takes the event id.** Each event fires at most once per game. Events with no
   choices are acknowledged with the choice id `ack`.
9. **`answerAuditRequest(state, content, requestId, evidenceIds | 'none', disclosed)`.** The extra
   `disclosed` flag lets the player present an exception record honestly ("present, disclosing
   findings") rather than as a pass. That makes the spec's "an exception record presented as a
   pass" a choice the player can actually make.
10. **The audit starts automatically** when the player ends `fieldwork_week`. The period covers the
    whole of that week. `startAudit` is still exported.
11. **`applyChange(state, content, change, source, opts)` mutates the state it is given** (an Immer
    draft inside the engine). Every config change goes through it: console changes at the end of the
    week, fat fingers, and attacker `set_fields` effects. Public functions that queue changes return
    new state.

## Game model

12. **Account settings, identity and network are singleton resource types** (`kind: account`) with
    instance ids `settings`, `identity` and `network`. They share the console, costs and
    `applyChange` path with everything else.
13. **Predicate paths** resolve in this order: `$.field` (the current instance in `for_each`; fields,
    then `id`/`type`/`name`/`client`), `resources.<id>.<field>`, top-level values (`week`, `cash`,
    `flags.x`, `trust.<client>`, `clients.<id>.signed`, `processes.<id>.cadence`), and finally the
    shorthand `<resourceId>.<field>`. Missing values compare as `null`. Numeric operators on
    non-numbers are false.
14. **`for_each`** needs exactly one of `require` (every matching instance; true if there are none) or
    `require_any` (at least one). `where` filters instances first. `type` may be a list.
15. **Process timing.** A monthly process covers weeks 1–4, 5–8 and 9–12; a quarterly one covers weeks
    1–12. It runs once per period, at the end of the first week it is due. Its hours are reserved as
    toil at the start of that week, or straight away if it's switched on mid-week. If there aren't
    enough hours, it waits for a week that has them.
16. **Change approval is any process set to `per_change`.** Whether a change is ticketed is fixed when
    it is queued. Each ticket also creates an evidence record linked to the change record
    (`changeId`).
17. **Process `run_effects` aren't config changes** (for example, patching sets `patch_level`). They
    don't go through `applyChange` and don't create change records, so the auditor never samples
    them as unapproved changes.
18. **Field decay.** `decays: { value, after_weeks }` sets a field back to `value` once nothing has set
    it for that many weeks. Patch level uses this.
19. **Fat fingers.** Each console change rolls once. On a hit, it picks one of the scenario's
    `fat_fingers` entries whose value would actually change something. The result is a real change
    record (no ticket, `accidental: true`), so it shows in the change log and can be sampled by the
    auditor. The week report names it only when the scenario's `drift_detected_when` holds (config
    scanning); otherwise it says "something changed".
20. **Threats.** Every scenario threat draws from the rng each week, exposed or not, so one threat's
    exposure never shifts another's dice. `max_fires` defaults to 1. Exposure changes are logged as
    `exposure` entries, hidden from week reports, and post-mortems read them for "exposed for N
    weeks".
21. **Trust effects can target `main`**, meaning the scenario's main client. Shared threat files
    then work in any scenario.
22. **Task refs.** An inline task needs an `id`. Another choice in the same event can reuse it with
    `{ ref: <id>, deadline_week }`.
23. **Game over** happens when cash drops below £0 or the main client's trust reaches 0, checked at
    the end of each week.

## Audit

24. **Verdicts.**
    - `pass`: right control, right period, a pass record. A disclosed exception record that a
      later pass in the audit period fixed also counts as `pass`, since that is the control working.
    - `minor_exception`: a disclosed exception record that was never fixed. It costs no credibility
      and doesn't count towards the opinion.
    - `exception`: answering "we don't have this", or a failed inspection. It costs 10 credibility.
    - `misleading`: wrong control, outside the period, a ticket for a different change, or an
      exception record presented as a pass. It costs 25 credibility in total, not 10 + 25.
25. **Sample expansion** inserts the extra samples straight after the request that caused them. The
    low-credibility widening (below 50) applies once, adding one sample to each test that still has
    requests to come. Samples are never repeated; when the population runs out, no more are drawn.
26. **An empty population** (no changes in the period) gives that test no requests, so it passes.
27. **Opinion:** 0 controls with non-minor exceptions is unqualified, 1–2 is qualified, and 3 or more
    (or credibility below 25) is adverse. A test marked `minor: true` never counts towards the
    opinion.

## Content

28. **All content is placeholder.** The main scenario follows SPEC §6. The second scenario ("Tabletop
    drill") is adapted from common public tabletop-exercise themes (CIS's six tabletop exercises, and
    insider-threat and misconfigured-storage templates). Names are placeholders and haven't been
    checked against real companies. Framework references marked `# TODO verify` are unconfirmed;
    the rest also need the owner's check before publishing.
29. **Numbers aren't balanced yet.** See `npm run balance`: careful play currently ends with too
    much cash and a clean opinion more than 90% of the time.

## Run draws and new content (December 2026)

30. **Run draws.** A scenario can list `draws`: each picks `pick` options from a list using the seed,
    before week 1, sets each chosen option's flag to `true` and applies its effects. Draws use their
    own rng stream (the seed XOR a fixed salt), so adding or changing draws never shifts threat or
    audit dice. Content keys events, threats and checks to the drawn flags with ordinary predicates
    (for example "flag `pitch_skyport` and week = 5"). The drawn flags are stored in `state.draws`
    and listed on the end screen next to the seed. Older saves without `draws` still load.
31. **`update_fields` effect.** Sets a field on every instance of a type, optionally filtered by
    `where`. By default it is a fact about the world, like a process run effect, with no change
    record (a disclosed flaw makes patch level "behind"; Nimbus's storage bug makes buckets public).
    With `as_change: true` it is the player's own console change made straight from a message, so it
    is logged and the auditor can sample it. It carries no ticket, because it bypassed change
    approval.
32. **Smaller engine additions for the drafts:** tasks can use `deadline_in_weeks` (relative to the
    week the task is created) instead of `deadline_week`; the predicate path
    `events.<id>.weeks_since` (and `events.<id>.arrived`); `decays` can be a list of rules, each
    with an optional `when` evaluated against the instance, and the first match applies (no match
    means no decay); checks can have `applies_when` (only run and shown when it holds) and `info:
true` (pass or fail text shown in the message, no effects, no post-mortem); audit tests can have
    `include_when`; processes can have `cash_per_run`; scenarios can limit the console with a
    `catalogue` of creatable types.
33. **Not built (open question):** recording a process run as _missed_ when the team runs out of
    hours. Today a due run waits for a week with enough hours. The processes draft argues the
    low-value processes only bite with that rule; it is left for a decision.
34. **Names and people.** The drafts were written without the code, so their characters were mapped
    onto the existing cast: sales is Tom Achebe, marketing is Lena Kowalski, Priya Shah stays CTO.
    Two new people: Helen Ashdown (CEO) and Nadia Whitlow (the engineer who stays after Sam Okafor
    resigns). Hive and Skyport are kept as Nimbus service names for now but are close to real UK
    brands; rename before publishing.
35. **Resource "state".** Every new resource type has a running/stopped setting instead of deletion.
    Stopped takes about 90% off the base price but keeps the resource, its data and its audit scope.
    Decoy threats and task checks only count running instances.
36. **Hardening has no periodic audit test.** The three hardening methods are three optional
    processes (each switched on by the cluster's server build), and a periodic test can name only one
    control. The platform audit inspects the baseline on the day instead.
37. **The platform layer has its own placeholder scenario** ("Growing pains"), as the resources draft
    recommended, rather than raising Scenario 1's starting bill. Percentage pricing and a weekly load
    model are approximated: node counts and test-environment schedules are fixed option lists, and
    load is a peak-season flag plus the Capacity outage threat.

## Levels and difficulty

38. **Levels are a shared ladder in `content/levels/`.** Each level lists the resource types,
    processes, threats, events and outside-world slots it unlocks. A scenario sets `level: N` and
    gets everything from levels 1 to N; its own `catalogue`, `processes`, `events`, `threats` and
    `draws` now only add scenario-specific extras, and `exclude` leaves shared items out. The loader
    expands each scenario once, so the engine still reads plain lists. A scenario's length must sit
    inside its level's week range.
39. **Outside-world slots are shared** (`content/outside_world/`). An option can carry `min_level`
    (Kettlecrack needs the level 4 application stack). Shared events give trust to the `main` client
    instead of naming Kestrel. Their text still mentions Kestrel, which is safe because every
    event that does so arrives from level 3, and every level 3+ scenario has Kestrel. A test
    (`src/engine/placeholders.test.ts`) fails if an event names a client its scenario doesn't have.
40. **Existing scenarios:** Tabletop drill is level 1 and First enterprise client level 3, both with
    exactly the same items as before. Growing pains (level 4) now also gets the level 3 extras it
    used to leave out (13 more processes, 7 more threats, 3 more outside events) apart from the
    space and media decoys, which it excludes. It was a placeholder balance anyway.
41. **Difficulty is the player's, not the scenario's.** Four knobs (incidents, auditor, cash,
    client), four tiers each, with Relaxed/Standard/Tough/Brutal presets and Custom. Standard is
    tier 1 everywhere and plays exactly as the content is written; older saves load as Standard.
    Numbers live in `src/engine/difficulty.ts`. Difficulty is in the save and on the end screen,
    and replays keep it.
42. **Relaxed incidents drops the last outside-world slot** rather than adding a separate knob. The
    proposal had Brutal draw an extra slot, but outside events are tied to their slot's week flags,
    so an extra slot needs its own events; left for later. The skipped slot's dice are still rolled,
    so every other draw matches Standard for the same seed.

## Learning aids

43. **Colleague hints fade by level.** Hints live in `content/hints/`, one per file, each with a
    `when` condition and a colleague role (`lead`, `engineer`, `finance`, `sales`) that the
    scenario's `cast` turns into a name. Each level sets a `hints` policy: levels 1–2 give up to
    two reasoned hints a week, level 3 one a week, level 4 one every other week with no reasoning
    and a 35% chance that the hint is plausible but wrong. Wrong hints (`wrong: true`, with
    `why_wrong`) are only offered at levels with a `wrong_chance`, and are revealed on the results
    screen. Hints use their own rng stream, so they never change threat or audit dice. Future levels
    5–10 can set `per_week: 0` to go quiet.
44. **Auditor feedback grades evidence.** Each audit answer is graded strong (passed cleanly), weak
    (passed only with a disclosed or later-fixed finding, or a disclosed unfixed finding) or
    missing (nothing usable, misleading, or a failed inspection). The auditor's plain-words lines
    are in `auditors/<id>.yaml` under `feedback`; audit tests can add a `why`. Findings map to Annex
    A through the test's refs, else its process's, with titles from
    `content/reference/annex_a.yaml` (short titles, to verify). Shown in the audit room as notes and
    on the results screen as the auditor's report. Older saves get a grade from the verdict.
45. **Concept cards unlock on first sight.** `content/concepts/` holds short explainers with
    triggers (a message arrives, an incident fires, a resource type is in the account, the first
    change, the first accidental change, audit fieldwork, or any condition). At most two new cards a
    week, lowest `order` first, so week 1 isn't a wall of reading; the audit cards all arrive when
    fieldwork begins. Seen cards collect in the Glossary screen.

## Scenario ladder

46. **Ten scenarios, one per level** (approved by Gary, Dec 2026; plan in the "10-scenario
    ladder" doc). Assessments scale with level: customer review sessions at levels 1–2, ISO-style
    point-in-time audits at 3–6, SOC 2 Type 2-style audits over a period at 7–10. Levels 3–10
    follow Brightloop as it grows from one client to five.
47. **Review sessions are an audit `kind`.** `kind: review_session` on an audit reuses the audit
    room with a client contact as the "auditor" (`auditors/rhona.yaml`, `auditors/joel.yaml`). It
    asks once per control whether it ran at any point in the period, never expands a sample or
    widens on low credibility, and treats an honest "none" as a follow-up (a minor finding, graded
    missing). The opinion keeps the same three values but scores findings: a real gap counts 2, a
    follow-up 1; any finding is "Follow-ups agreed", and 4 points at Standard (2 × the auditor
    knob's qualified limit) is "Concerned client". The default `kind: type2` plays as before.
48. **New level 1, Tabletop drill moves to level 2.** Level 1 now runs 3–5 weeks with two
    threats (public bucket, credential stuffing); the leaver and database threats move to level 2,
    which now runs 6–10 weeks. Kick-off call (4 weeks, Wrenfield Bookings and Stillwater Leisure)
    is the new level 1, and its worst outcome costs trust but never the client. Tabletop drill is
    now 6 weeks with Orchard's vendor review instead of Margaret's audit.
49. **ISO-style audits are an audit `kind`.** `kind: iso` is point in time. For each periodic
    process in scope the auditor asks once for the most recent run, in the last cadence window
    before fieldwork (4 weeks for monthly, 13 for quarterly). No run at all in the audit period is
    a major nonconformity (exception); a run that exists but is outside its window, shown or
    admitted, is minor. Samples never expand. One unapproved change among approved ones is minor;
    major only if none was approved. Any major (more than one at Relaxed) or five minors means no
    certificate; any minor means certificate with corrective actions.
50. **Statement of applicability.** Tests marked `applicability: optional` in an ISO audit are in
    scope unless the player excludes them on the Processes screen by the audit's `soa_lock_week`
    (stored as run flags `soa_excluded_<control>`). An exclusion is justified when
    `exclusion_ok_when` holds or is absent; otherwise the auditor raises a minor nonconformity with
    `exclusion_problem`. First enterprise client's optional controls are four decoys (office access,
    clear desk, server room, media disposal: fine to exclude) and supplier review (not fine). The
    Annex A checklist email now arrives in week 1 and its 6-hour option writes a sensible statement.
51. **Existing Brightloop scenarios move to ISO.** First enterprise client is a certification audit
    (`kestrel_certification`), Growing pains a surveillance audit that also checks last year's log
    review corrective action. The Type II-style `kestrel_type2` audit stays for levels 7–10 and for
    the engine tests. Concept cards can now target audit kinds (`triggers.audit: [type2]`); new cards
    explain certification audits and the statement of applicability. Hints that only hold for
    audits over a period (`wrong_access_reviews_late`, `wrong_nearest_record`) start at level 7.
52. **Several clients at once (level 5 up).** Scenario clients can list contract `obligations`
    (a predicate, a start week and a weekly trust cost, default −3), checked at the end of every
    week while the client is signed and shown on the Documents screen. In a scenario with more than
    one client, an incident whose threat costs `main` trust hits the signed clients whose resources
    were involved, and every other signed client loses a third as much; a client at or below 15
    trust gives notice (revenue stops, `flags.left_<id>`), and the run ends early only when every
    client has left or cash runs out. Single-client scenarios keep the old rules. A client's
    mid-run review is a `checks` event (Hollin's governance review), not a second audit.
53. **Level 5: Second client.** Brightloop with Kestrel Freight and Hollin Health (12 weeks).
    Hollin's contract wants UK-only patient data from week 3, 35-day backups from week 4 and no
    other customer able to see its data; Kestrel's sales ask in week 3 for access to the shared
    reporting database is the conflict. The audit is a second ISO-style surveillance audit that
    adds the contract obligations review and a client-separation inspection.
54. **Level 6: Two regions.** New `standby_site` resource (off / cold / warm, and a standby
    region that counts as storing the client's data there), a `failover_drill` process, and two
    threats that only matter once a region failure is in the news (`flags.region_risk`): a region
    outage for clients with no standby, and a failover that fails when no drill has run in 13 weeks.
    Three clients with conflicting residency (Hollin UK only, Marrowby EU only, Kestrel a 4-hour
    recovery target) and a full ISO-style recertification audit with continuity in scope.
55. **Level 7: The observation window.** The first SOC 2 Type 2-style audit (`kind: type2`, new
    service auditor Dev Raman) over a 12-week window aligned to whole months (weeks 5–16; a window
    that starts mid-month would ask for evidence from a part-month nobody could have run it in).
    Ostrander Logistics signs only without an adverse report. People: a hire choice, a resignation,
    and `on_call_hours` on the scenario, so each incident costs the next week 8 engineer hours.
56. **Interim audits (level 8 up).** A scenario can name an `interim_audit` with its own outcomes.
    At that audit's fieldwork week the run goes to the audit room; `finishAssessment` applies the
    interim outcome, records it in `interimResults` (shown on the results screen) and resumes play
    the next week. The final audit still ends the run. The statement of applicability works for an
    interim ISO-style audit too.
57. **Levels 8–10.** Two audits (18 weeks): an ISO-style surveillance audit in week 10 and a Type
    2-style audit over weeks 5–16, with Hollin's and Ostrander's questionnaires in between. Live
    incident (20 weeks): a scripted breach of Hollin's data in a drawn week (8, 11 or 14), a choice
    of how fully to contain it, who to tell (Hollin's contract now has a 24-hour breach-notice
    obligation), and whether to write it up; the Type 2-style audit then inspects how the incident
    was handled. Due diligence (26 weeks): five clients (Calder Pay arrives with a public bucket its
    contract forbids), a buyer, Ashgrove Software, whose three reviews move its trust, an interim
    recertification in week 12, the incident, Marrowby's change-of-control worry, and a Type
    2-style audit over weeks 1–24 that decides whether and at what price the deal closes. Level 10
    gives no hints.
58. **Automating a process that isn't running switches it on.** Automation still only makes each
    run cheaper, but if the cadence is "Not running" when the player automates, it is set to the
    process's first cadence (usually monthly) and this week's run is reserved if hours allow. A
    cadence the player already chose is kept. An automated process set back to "Not running" shows
    a warning on the processes screen.
59. **Run once, week of the month, dearer automation.** Any process with a monthly or quarterly
    cadence can be run once at the end of the current week, whatever its cadence, for its usual run
    hours; the run is evidence like any other and counts for its period. It can be cancelled before
    the week ends. A monthly process can be set to run in week 1, 2, 3 or 4 of each 4-week month
    (week 1 by default); it is reserved in that week, or the first week after it that has the hours.
    Automation unlock costs are 2.5 times what they were (now 10h to 50h), so automating is a real
    investment of most of a week rather than a quick win.
60. **Client obligations are found, then checked.** In scenarios with client obligations (level 5
    up), they start off the obligations register under Documents. A one-time Contract review
    exercise (3h, once per signed client) puts that client's obligations on the register with
    whether each is met today, and lists clauses that need no work (`review_notes`). The register
    only shows what the last check found: the contract obligations review process
    (`checks_obligations`), the delivery status check and a contract review refresh it. Broken
    obligations cost trust every week whether or not they are on the register; after
    `NOTICE_WEEKS` (2) in a row the client writes in, which adds an unknown one to the register.
    The review process records an exception while any signed client's contract is unreviewed.
    Ostrander now has a contract (monthly access review, approved changes). Processes-first plays
    run the reviews in week 1; its clean rate moved 86% to 83% (L5) and 86% to 79% (L6), and is
    unchanged elsewhere.
