# Control Plane — build spec (Stage 1)

*Working title. Owner: Gary. Read this whole file before writing any code.*

## How to work on this project

- Build in the milestone order at the bottom. **Stop after each milestone** and summarise what was built, what was skipped and what needs a decision. Don't start the next milestone until I say so.
- Ask before adding any dependency that isn't listed under "Tech stack".
- Keep commits small, with clear messages.
- Use British English in all player-facing text, and £ for money.
- If this spec is ambiguous, pick the simplest option that keeps the later stages possible, and write the decision into `docs/decisions.md`.

---

## 1. What this is

A browser-based management game in which the player runs the cloud infrastructure of a small software company. The challenges are configuration choices, cost, security threats, client demands and, above all, audits.

There is no 3D or map view. The game is screens: forms, lists, documents, dashboards and dialogue.

**Purpose:** teaching. It's free and open source, not commercial. Players should come away understanding why real controls exist (access reviews, backups, change management, encryption, logging) and how audits actually test them.

**Core idea:** an audit tests whether controls *operated over a period*, not whether they're switched on today. Switching access reviews on in week 11 creates no evidence for weeks 1–10, so the player can't cram the week before. The whole game is built around that lesson.

### Stages (only Stage 1 is in scope now)

1. **ClickOps (build now).** The player changes infrastructure through console forms. Changes are slow, can go wrong, and leave no change record unless the player runs a change process.
2. **Infrastructure as code (later).** Unlocks a code editor with a simplified Terraform-style syntax. Changes become cheap and repeatable.
3. **Pipeline (later).** The player builds a CI/CD pipeline from stage blocks (plan → policy check → approval → apply). The policy check reuses the game's own rule engine. Approvals produce change evidence automatically.

**Design hook that matters now:** every infrastructure change must go through one function, `applyChange(state, change, source)`, where `source` is `'console' | 'iac' | 'pipeline'`. Stages 2 and 3 plug in there, so don't bypass it.

### Constraints

- Static site only: no backend, no accounts, no analytics.
- Desktop first. Design for a minimum width of 1280px; mobile is not supported.
- The cloud provider is fictional ("Nimbus"). Never use real vendor or service names (AWS, Azure, GCP, S3 and so on) in game text.
- Every company, client and person in the content is fictional.

---

## 2. Tech stack

- Vite + React + TypeScript, with `strict` turned on
- State: Zustand for the UI store; the game state lives inside it, but the engine never imports it
- Immer for immutable updates in the engine
- Zod for content schemas
- `yaml` package for parsing content
- `react-markdown` for requirement documents
- Tailwind CSS for styling
- Vitest for tests; ESLint + Prettier
- Random numbers: write a small seeded PRNG (mulberry32) in `src/engine/rng.ts`, no dependency

Later stages only, don't install yet: Monaco editor, Playwright.

---

## 3. Architecture

```
/content                 YAML game content (the only place game data lives)
  /resources             resource type definitions
  /processes             controls/processes that produce evidence
  /threats               threat rules
  /events                events and client requests
  /audits                audit definitions
  /auditors              auditor characters
  /scenarios             scenario definitions (starting state, timeline)
  /docs                  requirement documents (markdown)
/src
  /engine                pure TypeScript; no React, no DOM, no browser APIs
    rng.ts
    state.ts             GameState types
    predicates.ts        condition evaluator (see 5.1)
    changes.ts           applyChange
    week.ts              endWeek and the weekly tick
    costs.ts
    threats.ts
    processes.ts
    audit.ts
    index.ts             public engine API
  /content
    schemas.ts           Zod schemas
    loader.ts            loads + validates all YAML at build time
  /ui                    React screens and components
  /store                 Zustand store wrapping the engine
/scripts
  validate-content.ts    CLI: validates all content, exits 1 on error
/docs
  decisions.md
```

### Engine rules

- **Pure and deterministic.** Same seed + same player actions = same game. Every engine function takes state (and an rng where needed) and returns new state plus log entries.
- **Never `eval` content.** Conditions in YAML are structured data, interpreted by `predicates.ts`.
- **Content is validated at build time.** Bad YAML fails the build with a readable error naming the file and field.
- **Every rule gets a unit test,** especially costs, predicates, evidence generation and audit sampling.
- The engine records everything into an event log (`state.log`). Post-mortems and the audit read from the log; they don't recompute history.

### Public engine API (starting point; adjust if needed and note it in decisions.md)

```ts
newGame(content: ContentPack, scenarioId: string, seed: number): GameState
queueChange(state, change: ConfigChange): Result<GameState>   // validates, reserves engineer hours
cancelChange(state, changeId): GameState
setProcessCadence(state, processId, cadence): GameState
automateProcess(state, processId): Result<GameState>
respondToEvent(state, eventId, choiceId): Result<GameState>
endWeek(state, content): { state: GameState; report: WeekReport }
startAudit(state, auditId): GameState
answerAuditRequest(state, requestId, evidenceIds: string[] | 'none'): GameState
finishAudit(state): { state: GameState; result: AuditResult }
```

---

## 4. Game model

### 4.1 Time

- One turn = one week. Four weeks = one month for billing.
- Stage 1 scenario: 12 weeks, with the audit at week 12. The audit period covers weeks 1–12.

### 4.2 Currencies

| Currency | What it is | How it changes |
|---|---|---|
| Cash (£) | Runway | Monthly revenue in; cloud bill and salaries out |
| Engineer hours | Weekly capacity (start: 2 engineers × 30h = 60h) | Spent on config changes, process runs, automation, event responses; resets weekly; unused hours are lost |
| Cloud cost (£/month) | Run-rate, computed from resources | Charged weekly as monthly ÷ 4 |
| Ops toil (h/week) | Recurring hours eaten by manual processes | Comes off capacity before the player gets the rest |
| Client trust (0–100) | Per client | Moved by incidents, missed deadlines, audit results |

Risk is hidden. The player never sees threat odds during play; post-mortems reveal them.

Game over: cash falls below £0, or the main client's trust drops to 0.

### 4.3 Resources (Stage 1: four types)

Resource types are defined in YAML with typed fields. Every field option can carry a cost effect, change hours and tags. Instances belong to the scenario, and the player can create new instances of allowed types.

1. **Storage bucket:** region, public access, versioning, encryption (none / provider-managed key / customer-managed key), lifecycle rule (none / archive after 90 days), data classification tag.
2. **Database:** region, size (small / medium / large), multi-zone, backup retention (0 / 7 / 35 days), point-in-time recovery, encryption, patch level (driven by the patching process).
3. **Identity (account-level, one instance):** MFA enforcement (off / admins only / everyone), SSO (off / on), number of admin users, password policy (weak / standard).
4. **Network (account-level, one instance):** admin access path (open to internet / allow-listed IPs / VPN only), database exposure (public / private).

Account settings (not resources, but changed through the same `applyChange`): log retention (7 / 90 / 365 days), config scanning (off / on).

### 4.4 Config changes

- Every console change costs engineer hours (defined per field in YAML) and is applied at the end of the week.
- **Fat-finger risk:** each console change has a small chance (default 3%, set per scenario) of a side effect drawn from a list (e.g. a bucket accidentally left public). The week report shows it as "something changed"; the player has to notice. Config scanning, if on, flags it straight away.
- Every applied change writes a change record to the log: `{week, resource, field, from, to, source, ticketId | null, approvedBy | null}`.
- Change tickets: if the change-approval process is on, each change costs +1h and gets a ticket and an approval. If it's off, the change has neither. The auditor will sample this.

### 4.5 Processes (controls)

Processes are recurring activities that cost hours and produce evidence.

- The player sets a cadence (none / monthly / quarterly, or per change for change approval).
- Each run costs manual hours, which count as ops toil.
- Automation: a one-off unlock cost in engineer hours, after which each run costs far less.
- Each run creates an evidence record: `{id, processId, week, outcome: 'pass' | 'exception', details}`.
- Outcomes depend on state. For example, a backup restore test with 0-day retention produces an `exception` record. A failed test that's on record and remediated is better than no test at all. Mirror that in the audit.

Stage 1 processes: user access review, backup restore test, patching, change approval.

### 4.6 Threats

- Each threat has an `exposed_when` predicate, a base weekly chance, and modifiers from mitigations.
- At end of week, for each threat: if exposed, roll. If it fires, create an incident with consequences (cash, trust, downtime, data loss) and a post-mortem entry.
- Stage 1 threats:
  1. Public bucket scraped (public access on + customer data in bucket)
  2. Credential stuffing on an admin account (MFA off for admins)
  3. Database ransomware or exploit (patch level behind + database public)
  4. Brute force on admin access (admin path open to the internet)
  5. Leaver still has access (no access review in the last 8 weeks); triggered by a scripted "engineer leaves" event
  6. Zone outage (database not multi-zone): downtime plus SLA penalty

### 4.7 Events and tasks

- Events are scheduled (a fixed week in the scenario) or conditional (fire when a predicate becomes true).
- An event can offer choices, each with effects and an hours cost.
- An event can create a task: a deadline plus a completion predicate, checked automatically each week. A missed deadline costs client trust.
- **Hidden requirements:** some requirements live only in the requirement document and create no task. They get checked at a scripted "client security review" week. Players who skim the doc get caught.

### 4.8 Audit (the boss)

An audit definition lists the auditor, the period, the announcement week, the fieldwork week and a list of tests. Three test types:

1. **`periodic_evidence`:** the control should have run at a required cadence. The auditor picks N periods at random and asks for evidence from each.
2. **`population_sample`:** the auditor samples N items from a population (e.g. change records from the log) and asks for the supporting evidence (ticket and approval).
3. **`config_inspection`:** point-in-time check of current configuration via a predicate (e.g. all databases encrypted).

**Audit room flow:**

- The auditor asks one request at a time, as portrait plus dialogue.
- The player answers from the **evidence locker** (all evidence records, filterable), or answers "we don't have this".
- Responses:
  - Correct evidence: pass.
  - "Don't have it": exception.
  - **Wrong evidence** (wrong control, outside the period, or an exception record presented as a pass): exception **plus a credibility penalty**. Being misleading is worse than being honest.
- **Sample expansion:** each exception within a test adds `expand_on_exception` extra samples to that test, as real auditors do.
- **Credibility** (0–100, shown as the boss bar): starts at 100. Exceptions cost 10; misleading answers cost 25. Below 50, every remaining test gets one extra sample.
- **Result:**
  - Unqualified opinion (clean): 0 exceptions, or only minor ones
  - Qualified opinion: 1–2 controls with exceptions
  - Adverse opinion: 3+ controls with exceptions, or credibility below 25
- Each opinion's effect on clients is defined in the scenario. Example: clean means the client signs; qualified means the client signs with a remediation deadline; adverse means the client walks away.

### 4.9 Post-mortems

Every incident and every audit exception gets a post-mortem screen with:

- What happened, in plain words
- The timeline from the log (e.g. "bucket made public in week 3; no config scanning; scraped in week 9")
- The hidden odds that applied
- What would have prevented it
- Real-world references (framework control IDs from the content's `refs`)

This is the main teaching moment. Write it carefully.

---

## 5. Content format

All game data lives in YAML. The examples below show the intended shape; turn them into Zod schemas, and extend them where needed (noting it in decisions.md).

### 5.1 Predicates (shared by tasks, threats, audits and, later, the pipeline policy gate)

```yaml
# leaf
{ path: resources.cust-bucket.public_access, eq: true }
# operators: eq, ne, in, not_in, gt, gte, lt, lte
# combinators
all: [ ... ]
any: [ ... ]
not: { ... }
# iterate over instances of a type
for_each: { type: database, require: { path: $.encryption, ne: none } }
# history checks, read from the log
evidence_within: { process: access_review, weeks: 8, outcome: pass }
```

### 5.2 Resource type

```yaml
id: bucket
name: Storage bucket
description: Object storage for files and exports.
base_monthly: 15
fields:
  - id: region
    label: Region
    type: enum
    change_hours: 6          # moving data is real work
    default: us-east
    options:
      - { value: uk-south, label: "UK South", cost_add: 4 }
      - { value: eu-west,  label: "EU West",  cost_add: 2 }
      - { value: us-east,  label: "US East",  cost_add: 0 }
  - id: public_access
    label: Public access
    type: bool
    change_hours: 0.5
    default: false
  - id: encryption
    label: Encryption at rest
    type: enum
    change_hours: 2
    default: none
    options:
      - { value: none,     label: "None" }
      - { value: provider, label: "Provider-managed key", cost_add: 0 }
      - { value: customer, label: "Customer-managed key", cost_add: 8, adds_process: key_rotation }
refs:
  iso27001_2022: ["A.8.24", "A.5.23"]
  soc2: ["CC6.1"]
```

### 5.3 Process

```yaml
id: access_review
name: User access review
description: Check who has access to what, and remove anyone who shouldn't.
cadences: [none, monthly, quarterly]
manual_hours: 4
automation: { unlock_hours: 16, hours_per_run: 0.5 }
outcome:
  exception_when: { path: identity.admin_users, gt: 3 }   # too many admins -> exception noted
refs:
  iso27001_2022: ["A.5.18", "A.8.2"]
  soc2: ["CC6.2", "CC6.3"]
```

### 5.4 Threat

```yaml
id: public_bucket_scrape
name: Public bucket scraped
exposed_when:
  for_each: { type: bucket, require_any: { all: [
    { path: $.public_access, eq: true },
    { path: $.classification, eq: customer_data } ] } }
weekly_chance: 0.12
modifiers:
  - { when: { path: settings.config_scanning, eq: true }, multiply: 0.2 }
consequences: { cash: -15000, trust: { kestrel: -30 } }
postmortem:
  summary: Customer data sat in a bucket anyone on the internet could list and download.
  prevention: Block public access by default, and turn on config scanning to catch drift.
refs:
  iso27001_2022: ["A.8.9", "A.5.23"]
  soc2: ["CC6.1", "CC7.1"]
```

### 5.5 Event

```yaml
id: kestrel_residency
week: 3
from: Kestrel Freight — procurement
title: Data residency
body: |
  Following our legal review, all Kestrel customer data must be stored in UK regions
  by week 8. This is a contract condition.
choices:
  - id: accept
    label: Agree to the deadline
    creates_task:
      title: Move Kestrel data to UK regions
      deadline_week: 8
      done_when:
        for_each: { type: [bucket, database], where: { path: $.client, eq: kestrel },
                    require: { path: $.region, in: [uk-south] } }
      on_miss: { trust: { kestrel: -25 } }
  - id: negotiate
    label: Ask for week 11
    hours: 2
    effects: { trust: { kestrel: -5 } }
    creates_task: { ref: same_as_accept, deadline_week: 11 }
```

### 5.6 Audit

```yaml
id: soc2_lite_type2
name: Security audit (Type II style)
auditor: margaret
period: { from_week: 1, to_week: 12 }
announce_week: 2
fieldwork_week: 12
tests:
  - control: access_review
    type: periodic_evidence
    required_cadence: monthly
    sample_size: 2
    expand_on_exception: 1
  - control: change_approval
    type: population_sample
    population: change_records
    sample_size: 3
    expand_on_exception: 2
  - control: encryption_at_rest
    type: config_inspection
    check: { for_each: { type: [bucket, database], require: { path: $.encryption, ne: none } } }
  - control: backup_restore_test
    type: periodic_evidence
    required_cadence: quarterly
    sample_size: 1
```

### 5.7 Auditor

```yaml
id: margaret
name: Margaret Vance
style: Precise, polite, never lets anything go.
portrait: auditors/margaret.png      # placeholder until real art exists
lines:
  intro: "Good morning. I'll be working through a sample of your controls today. Shall we start?"
  request_periodic: "Could you show me evidence of the {control} performed in week {week}?"
  pass: "Thank you, that's fine."
  exception: "I see. I'll have to note that."
  misleading: "This document is from week {week}. That's outside the period I asked about."
  expand: "Given that, I'll need to look at a few more."
```

### 5.8 Framework references

Every resource field, process and threat can carry `refs` with keys `iso27001_2022`, `soc2` and `cis`. Gary checks every reference before content is published. **Never invent references:** if unsure, leave the field empty and add a `# TODO verify` comment.

---

## 6. Stage 1 scenario: "First enterprise client"

- **Company:** Brightloop, a 6-person B2B scheduling SaaS. The CTO built the infrastructure over a weekend, so the defaults are bad: public bucket, no MFA, admin access open to the internet, single-zone database with 0-day backups, no encryption, 7-day logs.
- **Start:** £120,000 cash. £9,000/month revenue from small customers. £24,000/month salaries. 60 engineer hours a week.
- **Opportunity:** Kestrel Freight (fictional) will sign a £14,000/month contract if Brightloop passes a security audit at week 12 and meets the contract requirements.
- **Requirement document:** `docs/kestrel-contract.md`, a realistic contract schedule of about 600 words. It contains:
  - UK data residency (also raised as an event in week 3)
  - 99.5% availability SLA, with service credits
  - Hidden: MFA for all administrative access, checked at Kestrel's security review in week 10
  - Hidden: logs retained for at least 90 days, also checked in week 10
- **Scripted events (about 15):** audit announcement (week 2), residency request (week 3), a sales request for a feature needing a new bucket (week 4), engineer resigns (week 6, which enables the leaver threat), price rise from Nimbus (week 7), Kestrel security questionnaire (week 10), plus a few low-stakes events for texture.
- **Tuning target:** a careful player ends with a thin but positive cash balance and a clean or qualified opinion. Doing everything perfectly should not be affordable; the player has to prioritise.

Placeholder names: check that none match a real company before publishing.

---

## 7. Screens (Stage 1)

Persistent top bar: week, cash, engineer hours left this week, monthly cloud cost, client trust, an **End week** button.

1. **Inbox / tasks:** events awaiting a response; open tasks with deadlines; completed tasks.
2. **Documents:** requirement documents rendered from markdown.
3. **Console:** list of resources, then an edit form per resource. Pending changes are shown with their hours cost, and can be cancelled before the week ends.
4. **Processes:** cadence selector per process, toil hours, automate button.
5. **Costs:** monthly bill by resource and by field effect; cash runway in weeks.
6. **Evidence locker:** all evidence and change records; filter by control and week.
7. **Week report:** shown after End week: changes applied, process runs, incidents, cash movement, "something changed" warnings.
8. **Audit room:** auditor portrait, dialogue box, credibility bar, request list, answer panel linked to the evidence locker.
9. **Post-mortem:** see 4.9.
10. **End screen:** audit opinion, client outcome, final cash, list of post-mortems, "replay with a new seed".

Style: clean and calm, like a real cloud console, with a bit of personality in the auditor and event writing. Placeholder portraits for now (initials in a coloured circle). Real art comes later.

Saves: autosave to `localStorage` at the end of each week, plus export/import as a JSON file.

---

## 8. Milestones

### M0: Scaffold
Vite + React + TS + Tailwind + Vitest + ESLint/Prettier. Folder structure as in section 3. Zod schemas for all content types. Loader plus `npm run validate-content`. One sample YAML file per type, all passing validation. An empty app shell with screen navigation.
**Done when:** `npm run dev`, `npm test`, `npm run lint` and `npm run validate-content` all pass.

### M1: Engine core
State types, rng, predicates (with thorough tests), `applyChange`, cost calculation, `endWeek` (costs, revenue, salaries, applying queued changes, data growth if used), change log. No UI beyond a debug panel showing JSON state.
**Done when:** a test plays 12 weeks headless with scripted actions and produces the same state from the same seed.

### M2: Console, costs, inbox, documents
Screens 1–5 and 7, wired to the engine. Events and tasks working, including deadline checks.
**Done when:** I can play 12 weeks, change configs, respond to events and watch the money.

### M3: Processes, threats, evidence, post-mortems
Process cadences, toil, automation, evidence generation, threats and incidents, fat-finger changes, config scanning, hidden requirement checks, post-mortem screen.
**Done when:** a careless playthrough produces incidents with readable post-mortems.

### M4: The audit
Audit engine (three test types, sampling, expansion, credibility, opinion) and the audit room screen. End screen.
**Done when:** a full playthrough ends in an audit, and different play styles give different opinions.

### M5: Content and balance pass
Full Stage 1 content (section 6). Autosave plus export/import. A simple balance script that runs 1,000 seeded games with scripted strategies ("do nothing", "fix everything at once", "processes first") and prints outcome distributions.
**Done when:** the tuning target in section 6 holds.

---

## 9. After Stage 1 (not now; listed so the architecture allows it)

- **Public GitHub repo:** MIT licence for code, CC BY-SA 4.0 for `/content`. GitHub Actions on every PR: lint, typecheck, test, validate-content, build. On merge to `main`: deploy to GitHub Pages. A CONTRIBUTING.md for content authors, with a PR template that asks for framework refs.
- **Stage 2, IaC:** Monaco editor, a small config language (HCL-like subset) with its own parser, `plan` showing a diff, `apply` via `applyChange(..., 'iac')`. Drift detection when console changes happen outside the code.
- **Stage 3, Pipeline:** the player assembles a pipeline from stage blocks. The policy check reuses `predicates.ts`, so rules written as content become policy-as-code. The approval stage auto-generates change evidence.
- More scenarios: regulated financial services client, third-party oversight review, resilience testing.
- Real auditor portraits and art.
