/**
 * Zod schemas for every content type. The YAML in /content is validated
 * against these at build time (scripts/validate-content.ts) and when the
 * app loads. Engine code imports only the inferred types.
 */
import { z } from 'zod';

// ---------------------------------------------------------------------------
// Shared
// ---------------------------------------------------------------------------

const id = z
  .string()
  .regex(/^[a-z0-9][a-z0-9_-]*$/, 'ids use lower case letters, digits, "-" and "_"');

export const Scalar = z.union([z.string(), z.number(), z.boolean(), z.null()]);
export type Scalar = z.infer<typeof Scalar>;

/** Framework references. Leave a list empty (and add `# TODO verify`) when unsure. */
export const Refs = z
  .object({
    iso27001_2022: z.array(z.string()).optional(),
    soc2: z.array(z.string()).optional(),
    cis: z.array(z.string()).optional(),
  })
  .strict();
export type Refs = z.infer<typeof Refs>;

// ---------------------------------------------------------------------------
// Predicates (section 5.1)
// ---------------------------------------------------------------------------

export type Predicate =
  | LeafPredicate
  | { all: Predicate[] }
  | { any: Predicate[] }
  | { not: Predicate }
  | { for_each: ForEach }
  | { evidence_within: EvidenceWithin }
  | { always: boolean };

export type LeafPredicate = {
  path: string;
  eq?: Scalar;
  ne?: Scalar;
  in?: Scalar[];
  not_in?: Scalar[];
  gt?: number;
  gte?: number;
  lt?: number;
  lte?: number;
};

export type ForEach = {
  type: string | string[];
  /**
   * Which environment's instances to look at. Defaults to production, so rules
   * written before test environments existed ignore test resources.
   */
  environment?: 'production' | 'test' | 'any';
  where?: Predicate;
  /** Every matching instance must satisfy this (true when there are none). */
  require?: Predicate;
  /** At least one matching instance must satisfy this. */
  require_any?: Predicate;
};

export type EvidenceWithin = {
  process: string;
  weeks: number;
  outcome?: 'pass' | 'exception';
};

const OPERATORS = ['eq', 'ne', 'in', 'not_in', 'gt', 'gte', 'lt', 'lte'] as const;

const LeafPredicateSchema = z
  .object({
    path: z.string().min(1),
    eq: Scalar.optional(),
    ne: Scalar.optional(),
    in: z.array(Scalar).optional(),
    not_in: z.array(Scalar).optional(),
    gt: z.number().optional(),
    gte: z.number().optional(),
    lt: z.number().optional(),
    lte: z.number().optional(),
  })
  .strict()
  .refine((p) => OPERATORS.filter((op) => op in p).length === 1, {
    message: `a leaf predicate needs exactly one operator (${OPERATORS.join(', ')})`,
  });

export const PredicateSchema: z.ZodType<Predicate> = z.lazy(() =>
  z.union([
    LeafPredicateSchema,
    z.object({ all: z.array(PredicateSchema) }).strict(),
    z.object({ any: z.array(PredicateSchema) }).strict(),
    z.object({ not: PredicateSchema }).strict(),
    z
      .object({
        for_each: z
          .object({
            type: z.union([id, z.array(id).min(1)]),
            environment: z.enum(['production', 'test', 'any']).optional(),
            where: PredicateSchema.optional(),
            require: PredicateSchema.optional(),
            require_any: PredicateSchema.optional(),
          })
          .strict()
          .refine((f) => (f.require ? 1 : 0) + (f.require_any ? 1 : 0) === 1, {
            message: 'for_each needs exactly one of require / require_any',
          }),
      })
      .strict(),
    z
      .object({
        evidence_within: z
          .object({
            process: id,
            weeks: z.number().int().positive(),
            outcome: z.enum(['pass', 'exception']).optional(),
          })
          .strict(),
      })
      .strict(),
    z.object({ always: z.boolean() }).strict(),
  ]),
) as z.ZodType<Predicate>;

// ---------------------------------------------------------------------------
// Effects: shared by events, tasks, threats, checks and audit outcomes
// ---------------------------------------------------------------------------

export const EffectsSchema = z
  .object({
    cash: z.number().optional(),
    trust: z.record(id, z.number()).optional(),
    flags: z.record(z.string(), Scalar).optional(),
    /** Change to weekly engineer capacity (hours). */
    capacity: z.number().optional(),
    revenue_monthly: z.number().optional(),
    salaries_monthly: z.number().optional(),
    /** Multiplies the cloud price multiplier, e.g. 1.1 for a 10% price rise. */
    price_multiplier: z.number().positive().optional(),
    /** Sign or drop a client (adds or removes their monthly revenue). */
    sign_client: id.optional(),
    drop_client: id.optional(),
    /** Set a resource field directly (e.g. an attacker changes something). */
    set_fields: z
      .array(z.object({ resource: id, field: id, value: Scalar }).strict())
      .optional(),
    /**
     * Set a field on every instance of a type (optionally filtered by `where`).
     * By default this is a fact about the world, like a process run effect: no
     * change record (a disclosed flaw makes patch level "behind"). With
     * `as_change: true` it is the player's own unticketed console change, so it
     * lands in the change log and can be sampled by the auditor.
     */
    update_fields: z
      .array(
        z
          .object({
            type: z.union([id, z.array(id).min(1)]),
            where: PredicateSchema.optional(),
            field: id,
            value: Scalar,
            as_change: z.boolean().optional(),
          })
          .strict(),
      )
      .optional(),
  })
  .strict();
export type Effects = z.infer<typeof EffectsSchema>;

// ---------------------------------------------------------------------------
// Resource types (5.2)
// ---------------------------------------------------------------------------

const OptionSchema = z
  .object({
    value: z.union([z.string(), z.boolean()]),
    label: z.string(),
    cost_add: z.number().optional(),
    adds_process: id.optional(),
    description: z.string().optional(),
    /** Only offered for resources in this environment. */
    only_in: z.enum(['production', 'test']).optional(),
  })
  .strict();
export type FieldOption = z.infer<typeof OptionSchema>;

const DecayRule = z
  .object({
    value: Scalar,
    after_weeks: z.number().int().positive(),
    when: PredicateSchema.optional(),
  })
  .strict();
export type DecayRule = z.infer<typeof DecayRule>;

const FieldSchema = z
  .object({
    id,
    label: z.string(),
    /** `link` fields hold the id of another resource (of type `target`), or "" when not connected. */
    type: z.enum(['enum', 'bool', 'int', 'link']),
    description: z.string().optional(),
    /** link fields: the resource type this connects to. */
    target: id.optional(),
    /** Only shown in the console for resources in this environment. */
    only_in: z.enum(['production', 'test']).optional(),
    /** Default for resources created in the test environment, when it differs. */
    test_default: z.union([z.string(), z.boolean(), z.number()]).optional(),
    change_hours: z.number().min(0),
    default: z.union([z.string(), z.boolean(), z.number()]),
    options: z.array(OptionSchema).optional(),
    /** int fields */
    min: z.number().int().optional(),
    max: z.number().int().optional(),
    cost_per_unit: z.number().optional(),
    /** Not editable in the console (e.g. patch level, driven by a process). */
    readonly: z.boolean().optional(),
    /**
     * The field drifts to `value` if nothing has set it for `after_weeks`. A list
     * of rules is checked in order and the first whose `when` holds (for this
     * instance, via `$.field`) applies; a rule without `when` always applies.
     */
    decays: z.union([DecayRule, z.array(DecayRule).min(1)]).optional(),
    refs: Refs.optional(),
  })
  .strict()
  .superRefine((f, ctx) => {
    if (f.type === 'enum') {
      if (!f.options?.length) ctx.addIssue({ code: 'custom', message: 'enum fields need options' });
      else if (!f.options.some((o) => o.value === f.default))
        ctx.addIssue({ code: 'custom', message: `default "${String(f.default)}" is not an option` });
    }
    if (f.type === 'bool' && typeof f.default !== 'boolean')
      ctx.addIssue({ code: 'custom', message: 'bool fields need a true/false default' });
    if (f.type === 'int' && typeof f.default !== 'number')
      ctx.addIssue({ code: 'custom', message: 'int fields need a numeric default' });
    if (f.type === 'link') {
      if (!f.target) ctx.addIssue({ code: 'custom', message: 'link fields need a target type' });
      if (f.default !== '') ctx.addIssue({ code: 'custom', message: 'link fields default to ""' });
    }
    if (
      f.test_default !== undefined &&
      f.type === 'enum' &&
      !f.options?.some((o) => o.value === f.test_default)
    )
      ctx.addIssue({ code: 'custom', message: `test_default "${String(f.test_default)}" is not an option` });
  });
export type FieldDef = z.infer<typeof FieldSchema>;

export const ResourceTypeSchema = z
  .object({
    id,
    name: z.string(),
    description: z.string(),
    /** 'resource' instances are listed per type; 'account' types have one instance. */
    kind: z.enum(['resource', 'account']).default('resource'),
    base_monthly: z.number().min(0),
    /** Engineer hours to create a new instance; omit to forbid creation. */
    create_hours: z.number().min(0).optional(),
    fields: z.array(FieldSchema).min(1),
    refs: Refs.optional(),
  })
  .strict();
export type ResourceType = z.infer<typeof ResourceTypeSchema>;

// ---------------------------------------------------------------------------
// Processes (5.3)
// ---------------------------------------------------------------------------

export const CADENCES = ['none', 'monthly', 'quarterly', 'per_change'] as const;
export const Cadence = z.enum(CADENCES);
export type Cadence = z.infer<typeof Cadence>;

export const ProcessSchema = z
  .object({
    id,
    name: z.string(),
    description: z.string(),
    cadences: z.array(Cadence).min(1),
    manual_hours: z.number().min(0),
    /** Cash paid each time the process runs (e.g. an outside firm's fee). */
    cash_per_run: z.number().min(0).optional(),
    automation: z
      .object({ unlock_hours: z.number().min(0), hours_per_run: z.number().min(0) })
      .strict()
      .optional(),
    /** Who signs off, for processes that approve things (e.g. change approval). */
    approver: z.string().optional(),
    /**
     * Checks the client obligations on the register (see engine/clients.ts):
     * an exception when one is broken or no contract has been reviewed yet. In
     * scenarios without client obligations, `outcome` applies as written.
     */
    checks_obligations: z.boolean().optional(),
    /** Only offered once a field option with `adds_process: <id>` is in use. */
    optional: z.boolean().optional(),
    outcome: z
      .object({
        exception_when: PredicateSchema.optional(),
        pass_details: z.string().optional(),
        exception_details: z.string().optional(),
      })
      .strict()
      .default({}),
    /** Field updates applied when the process runs (e.g. patching sets patch level). */
    run_effects: z
      .array(z.object({ type: id, field: id, value: Scalar }).strict())
      .optional(),
    refs: Refs.optional(),
  })
  .strict();
export type Process = z.infer<typeof ProcessSchema>;

// ---------------------------------------------------------------------------
// Threats (5.4)
// ---------------------------------------------------------------------------

const PostmortemText = z
  .object({ summary: z.string(), prevention: z.string() })
  .strict();

export const ThreatSchema = z
  .object({
    id,
    name: z.string(),
    exposed_when: PredicateSchema,
    weekly_chance: z.number().min(0).max(1),
    modifiers: z
      .array(
        z
          .object({ when: PredicateSchema, multiply: z.number().min(0), label: z.string().optional() })
          .strict(),
      )
      .default([]),
    /** How many times this threat can fire in one game. */
    max_fires: z.number().int().positive().default(1),
    consequences: EffectsSchema,
    /** Hours of downtime, shown in the incident (SLA credits go in consequences). */
    downtime_hours: z.number().min(0).optional(),
    headline: z.string().optional(),
    postmortem: PostmortemText,
    refs: Refs.optional(),
  })
  .strict();
export type Threat = z.infer<typeof ThreatSchema>;

// ---------------------------------------------------------------------------
// Events and tasks (5.5)
// ---------------------------------------------------------------------------

const TaskDefSchema = z
  .object({
    id,
    title: z.string(),
    description: z.string().optional(),
    /** A fixed deadline week, or `deadline_in_weeks` after the week the task is created. */
    deadline_week: z.number().int().positive().optional(),
    deadline_in_weeks: z.number().int().min(0).optional(),
    done_when: PredicateSchema,
    on_miss: EffectsSchema.default({}),
    on_done: EffectsSchema.optional(),
    refs: Refs.optional(),
    prevention: z.string().optional(),
  })
  .strict()
  .refine((t) => (t.deadline_week === undefined) !== (t.deadline_in_weeks === undefined), {
    message: 'a task needs exactly one of deadline_week / deadline_in_weeks',
  });
export type TaskDef = z.infer<typeof TaskDefSchema>;

const TaskRefSchema = z
  .object({ ref: id, deadline_week: z.number().int().positive().optional() })
  .strict();

const ChoiceSchema = z
  .object({
    id,
    label: z.string(),
    hours: z.number().min(0).default(0),
    effects: EffectsSchema.optional(),
    result: z.string().optional(),
    creates_task: z.union([TaskDefSchema, TaskRefSchema]).optional(),
  })
  .strict();
export type Choice = z.infer<typeof ChoiceSchema>;

/** A hidden-requirement check run when the event arrives (e.g. a client security review). */
const CheckSchema = z
  .object({
    id,
    label: z.string(),
    /** Only run (and show) the check when this holds, e.g. a drawn run flag. */
    applies_when: PredicateSchema.optional(),
    /**
     * Information only: tells the player where they stand. No effects and no
     * post-mortem; the pass or fail text is shown in the message instead.
     */
    info: z.boolean().optional(),
    passes_when: PredicateSchema,
    on_fail: EffectsSchema.default({}),
    pass_text: z.string().optional(),
    fail_text: z.string(),
    prevention: z.string().optional(),
    refs: Refs.optional(),
  })
  .strict()
  .refine((c) => c.info || c.prevention, { message: 'a check that has effects needs prevention text' });
export type Check = z.infer<typeof CheckSchema>;

export const EventSchema = z
  .object({
    id,
    /** Scheduled week; omit and use `when` for a conditional event. */
    week: z.number().int().positive().optional(),
    when: PredicateSchema.optional(),
    from: z.string(),
    title: z.string(),
    body: z.string(),
    on_arrive: EffectsSchema.optional(),
    checks: z.array(CheckSchema).optional(),
    choices: z.array(ChoiceSchema).default([]),
  })
  .strict()
  .refine((e) => e.week !== undefined || e.when !== undefined, {
    message: 'an event needs a `week` or a `when` condition',
  })
  .superRefine((e, ctx) => {
    const inline = new Set(
      e.choices.flatMap((c) => (c.creates_task && 'title' in c.creates_task ? [c.creates_task.id] : [])),
    );
    for (const c of e.choices) {
      if (c.creates_task && 'ref' in c.creates_task && !inline.has(c.creates_task.ref))
        ctx.addIssue({
          code: 'custom',
          path: ['choices', c.id, 'creates_task', 'ref'],
          message: `task ref "${c.creates_task.ref}" is not defined inline in another choice of this event`,
        });
    }
  });
export type GameEvent = z.infer<typeof EventSchema>;

// ---------------------------------------------------------------------------
// Audits (5.6) and auditors (5.7)
// ---------------------------------------------------------------------------

const AuditTestBase = {
  control: id,
  name: z.string().optional(),
  /** Exceptions on a minor test don't count towards a qualified opinion. */
  minor: z.boolean().optional(),
  /** Only part of this audit when this holds at fieldwork (e.g. a drawn run flag). */
  include_when: PredicateSchema.optional(),
  refs: Refs.optional(),
  prevention: z.string().optional(),
  /** Why the control matters, in plain words, for the auditor's feedback. Defaults to the process description. */
  why: z.string().optional(),
  /**
   * ISO-style audits only. `optional` tests appear in the statement of
   * applicability: the player can exclude them early in the run, and an
   * excluded test is not audited. An exclusion is justified when
   * `exclusion_ok_when` holds (or is absent); otherwise the auditor raises a
   * minor nonconformity, explained by `exclusion_problem`.
   */
  applicability: z.enum(['required', 'optional']).default('required'),
  exclusion_ok_when: PredicateSchema.optional(),
  exclusion_problem: z.string().optional(),
};

export const AuditTestSchema = z.discriminatedUnion('type', [
  z
    .object({
      ...AuditTestBase,
      type: z.literal('periodic_evidence'),
      required_cadence: z.enum(['monthly', 'quarterly']),
      sample_size: z.number().int().positive(),
      expand_on_exception: z.number().int().min(0).default(0),
    })
    .strict(),
  z
    .object({
      ...AuditTestBase,
      type: z.literal('population_sample'),
      population: z.literal('change_records'),
      sample_size: z.number().int().positive(),
      expand_on_exception: z.number().int().min(0).default(0),
    })
    .strict(),
  z
    .object({
      ...AuditTestBase,
      type: z.literal('config_inspection'),
      check: PredicateSchema,
      description: z.string().optional(),
    })
    .strict(),
]);
export type AuditTest = z.infer<typeof AuditTestSchema>;

export const AuditSchema = z
  .object({
    id,
    name: z.string(),
    /**
     * How the assessment is run. `type2` (the default) samples evidence across
     * the whole period. `review_session` is a client's own, forgiving check: one
     * request per control, no expanded samples, and an honest "not yet" is a
     * follow-up rather than an exception. `iso` is a point-in-time certification
     * audit: one request per control for its most recent run, a statement of
     * applicability, and major or minor nonconformities.
     */
    kind: z.enum(['type2', 'review_session', 'iso']).default('type2'),
    /** ISO-style audits: the last week in which the statement of applicability can change. */
    soa_lock_week: z.number().int().positive().default(2),
    auditor: id,
    period: z
      .object({ from_week: z.number().int().positive(), to_week: z.number().int().positive() })
      .strict(),
    announce_week: z.number().int().positive(),
    fieldwork_week: z.number().int().positive(),
    tests: z.array(AuditTestSchema).min(1),
  })
  .strict();
export type Audit = z.infer<typeof AuditSchema>;

export const AuditorSchema = z
  .object({
    id,
    name: z.string(),
    style: z.string(),
    portrait: z.string().optional(),
    colour: z.string().optional(),
    lines: z
      .object({
        intro: z.string(),
        request_periodic: z.string(),
        /** ISO-style audits: asking for the most recent run. Falls back to request_periodic. */
        request_latest: z.string().optional(),
        /** ISO-style audits: raising an unjustified exclusion. Placeholders {control}, {problem}. */
        unjustified_exclusion: z.string().optional(),
        request_sample: z.string(),
        request_inspection: z.string(),
        pass: z.string(),
        exception: z.string(),
        honest_none: z.string().optional(),
        disclosed: z.string().optional(),
        misleading: z.string(),
        expand: z.string(),
        credibility_low: z.string().optional(),
        outro: z.string(),
      })
      .strict(),
    /**
     * Plain-words feedback on each finding, by kind of request and evidence
     * grade. Placeholders: {control}, {period}, {change}, {description}.
     */
    feedback: z
      .object({
        periodic_strong: z.string(),
        periodic_weak: z.string(),
        periodic_missing: z.string(),
        sample_strong: z.string(),
        sample_missing: z.string(),
        inspection_strong: z.string(),
        inspection_missing: z.string(),
        misleading: z.string(),
      })
      .strict()
      .optional(),
  })
  .strict();
export type Auditor = z.infer<typeof AuditorSchema>;

// ---------------------------------------------------------------------------
// Scenarios
// ---------------------------------------------------------------------------

const DrawOptionSchema = z
  .object({
    flag: id,
    label: z.string().optional(),
    effects: EffectsSchema.optional(),
    /** Only offered in scenarios at this level or higher (used by shared outside-world slots). */
    min_level: z.number().int().min(1).optional(),
  })
  .strict();

const DrawSchema = z
  .object({
    id,
    label: z.string(),
    pick: z.number().int().positive().default(1),
    options: z.array(DrawOptionSchema).min(1),
    /** Set by the loader on draws that come from a shared outside-world slot. */
    outside_slot: id.optional(),
  })
  .strict()
  .refine((d) => d.pick <= d.options.length, { message: 'pick is larger than the option list' });
export type Draw = z.infer<typeof DrawSchema>;

/**
 * A shared outside-world slot: an event draw and a week draw that go together.
 * Levels unlock slots; every scenario at or above that level gets them.
 */
export const OutsideSlotSchema = z
  .object({
    id,
    draws: z.array(DrawSchema).min(1),
  })
  .strict();
export type OutsideSlot = z.infer<typeof OutsideSlotSchema>;

const Unlocks = z
  .object({
    resources: z.array(id).default([]),
    processes: z.array(id).default([]),
    threats: z.array(id).default([]),
    events: z.array(id).default([]),
    outside_slots: z.array(id).default([]),
  })
  .strict();

/**
 * A level on the shared ladder. Each level adds to the ones below it: a
 * scenario at level N gets everything unlocked at levels 1 to N.
 */
export const LevelSchema = z
  .object({
    id,
    number: z.number().int().min(1).max(10),
    name: z.string(),
    summary: z.string(),
    weeks: z.object({ min: z.number().int().positive(), max: z.number().int().positive() }).strict(),
    /** How much colleagues help at this level (see content/hints). */
    hints: z
      .object({
        /** A colleague offers advice every N weeks. */
        every_weeks: z.number().int().min(1).default(1),
        /** Most hints in a week that has advice. 0 means colleagues stay quiet. */
        per_week: z.number().int().min(0).default(1),
        /** Whether colleagues explain their reasoning. */
        reasons: z.boolean().default(true),
        /** Chance that a hint is plausible but wrong, when a wrong hint applies. */
        wrong_chance: z.number().min(0).max(1).default(0),
      })
      .strict(),
    unlocks: Unlocks.default({
      resources: [],
      processes: [],
      threats: [],
      events: [],
      outside_slots: [],
    }),
  })
  .strict();
export type Level = z.infer<typeof LevelSchema>;

export const ScenarioSchema = z
  .object({
    id,
    name: z.string(),
    summary: z.string(),
    briefing: z.string(),
    /**
     * The scenario's level on the shared ladder (content/levels). It gets every
     * resource type, process, threat, event and outside-world slot unlocked at
     * that level or below. The lists below add scenario-only items on top.
     */
    level: z.number().int().min(1).max(10),
    /** Who plays each colleague role in this scenario's hints (content/hints). Missing roles fall back to `lead`. */
    cast: z.partialRecord(z.enum(['lead', 'engineer', 'finance', 'sales']), z.string()).default({}),
    /** Shared items this scenario leaves out, even though its level unlocks them. */
    exclude: Unlocks.partial().strict().default({}),
    weeks: z.number().int().positive(),
    start: z
      .object({
        cash: z.number(),
        revenue_monthly: z.number().min(0),
        salaries_monthly: z.number().min(0),
        engineers: z.number().int().positive(),
        hours_per_engineer: z.number().positive(),
      })
      .strict(),
    fat_finger_chance: z.number().min(0).max(1).default(0.03),
    /**
     * Level 7 up: engineer hours each incident costs the following week (on-call follow-up,
     * write-ups, the tired morning after). Absent means incidents cost no hours.
     */
    on_call_hours: z.number().min(0).optional(),
    /** When true, accidental changes are flagged by name in the week report. */
    drift_detected_when: PredicateSchema.optional(),
    fat_fingers: z
      .array(
        z
          .object({
            type: id,
            /** Which environment's instances can be hit. Defaults to production. */
            environment: z.enum(['production', 'test', 'any']).optional(),
            field: id,
            value: Scalar,
            message: z.string(),
          })
          .strict(),
      )
      .default([]),
    clients: z
      .array(
        z
          .object({
            id,
            name: z.string(),
            trust: z.number().min(0).max(100),
            main: z.boolean().default(false),
            signed: z.boolean().default(false),
            revenue_monthly: z.number().min(0).default(0),
            /**
             * Contract obligations, checked at the end of every week while the client is
             * signed. Each week one is broken costs that client `trust_per_week`.
             */
            obligations: z
              .array(
                z
                  .object({
                    id,
                    label: z.string(),
                    holds_when: PredicateSchema,
                    from_week: z.number().int().positive().default(1),
                    trust_per_week: z.number().max(0).default(-3),
                    why: z.string().optional(),
                  })
                  .strict(),
              )
              .default([]),
            /**
             * What a contract review says about clauses that need no work (decoys,
             * things that only matter later). Shown in the review's report.
             */
            review_notes: z.array(z.string()).default([]),
          })
          .strict(),
      )
      .min(1),
    /** Extra resource types the player can create, on top of those the level unlocks. */
    catalogue: z.array(id).default([]),
    resources: z.array(
      z
        .object({
          id,
          type: id,
          name: z.string(),
          client: id.optional(),
          environment: z.enum(['production', 'test']).optional(),
          fields: z.record(id, Scalar).default({}),
        })
        .strict(),
    ),
    processes: z.record(id, Cadence).default({}),
    /**
     * Run flags drawn from the seed before week 1. Each draw picks `pick`
     * options; each chosen option sets its flag to true and applies its effects.
     * Content then keys events, threats and checks to those flags.
     */
    draws: z.array(DrawSchema).default([]),
    events: z.array(id).default([]),
    threats: z.array(id).default([]),
    audit: id.optional(),
    /**
     * Level 8 up: a second assessment part-way through the run (at its own fieldwork week).
     * The player answers it in the audit room, its outcome applies, and play resumes.
     */
    interim_audit: z
      .object({
        audit: id,
        outcomes: z
          .object({
            unqualified: z.object({ text: z.string(), effects: EffectsSchema.default({}) }).strict(),
            qualified: z.object({ text: z.string(), effects: EffectsSchema.default({}) }).strict(),
            adverse: z.object({ text: z.string(), effects: EffectsSchema.default({}) }).strict(),
          })
          .strict(),
      })
      .strict()
      .optional(),
    documents: z.array(z.object({ id, title: z.string() }).strict()).default([]),
    audit_outcomes: z
      .object({
        unqualified: z.object({ text: z.string(), effects: EffectsSchema.default({}) }).strict(),
        qualified: z.object({ text: z.string(), effects: EffectsSchema.default({}) }).strict(),
        adverse: z.object({ text: z.string(), effects: EffectsSchema.default({}) }).strict(),
      })
      .strict()
      .optional(),
  })
  .strict();
export type Scenario = z.infer<typeof ScenarioSchema>;

// ---------------------------------------------------------------------------
// Hints: colleagues' advice, fading by level
// ---------------------------------------------------------------------------

export const HINT_ROLES = ['lead', 'engineer', 'finance', 'sales'] as const;
export type HintRole = (typeof HINT_ROLES)[number];

export const HintSchema = z
  .object({
    id,
    /** Which colleague says it; the scenario's `cast` names them. */
    from: z.enum(HINT_ROLES),
    /** The advice itself. */
    text: z.string(),
    /** The reasoning behind it, shown only at levels whose policy has `reasons: true`. */
    reason: z.string(),
    /** Offered while this holds (checked at the start of each week). */
    when: PredicateSchema,
    min_level: z.number().int().min(1).max(10).default(1),
    max_level: z.number().int().min(1).max(10).default(10),
    /** Higher first. */
    priority: z.number().default(0),
    /** Plausible but wrong advice. Only offered at levels with a `wrong_chance`. */
    wrong: z.boolean().default(false),
    /** Shown at the end of the run: why the advice was wrong. */
    why_wrong: z.string().optional(),
    /** Limit the hint to these scenarios. */
    scenarios: z.array(id).optional(),
  })
  .strict()
  .refine((h) => !h.wrong || !!h.why_wrong, { message: 'a wrong hint needs why_wrong' })
  .refine((h) => h.min_level <= h.max_level, { message: 'min_level is above max_level' });
export type Hint = z.infer<typeof HintSchema>;

// ---------------------------------------------------------------------------
// Exercises: one-time checks that cost engineer hours and report what they find
// ---------------------------------------------------------------------------

/**
 * What an exercise looks at. The engine works out the findings for each kind:
 * - `config_exposure`: resources whose settings leave a door open to an attack.
 * - `threat_briefing`: the most likely attacks right now, with rough odds.
 * - `delivery_status`: gaps in the evidence the next assessment will ask for,
 *   open tasks and client obligations.
 * - `hint_check`: whether one colleague's hint is sound.
 * - `contract_review`: reads one client's contract and puts its obligations on
 *   the register, with whether each is met today. Once per client.
 * - `checklist`: the content's own `checks`.
 * - `provision`: builds the resources in `creates` (queued like console
 *   creations, applied at the end of the week). Its report lists what it built.
 */
export const EXERCISE_KINDS = [
  'config_exposure',
  'threat_briefing',
  'delivery_status',
  'hint_check',
  'contract_review',
  'checklist',
  'provision',
] as const;
export type ExerciseKind = (typeof EXERCISE_KINDS)[number];

export const ExerciseSchema = z
  .object({
    id,
    name: z.string(),
    kind: z.enum(EXERCISE_KINDS),
    /** Who runs it; the scenario's `cast` names them. */
    from: z.enum(HINT_ROLES),
    /** Shown before running: what it looks at. */
    description: z.string(),
    /** Engineer hours, spent in the week it runs. */
    hours: z.number().positive(),
    min_level: z.number().int().min(1).max(10).default(1),
    /** Listed at all only while this holds (e.g. a version for one difficulty). */
    offered_when: PredicateSchema.optional(),
    /** Offered only while this holds. */
    available_when: PredicateSchema.optional(),
    /** The report's text when there is nothing to flag. */
    nothing_found: z.string(),
    /** For `checklist`: each check that fails becomes a finding. */
    checks: z
      .array(
        z
          .object({
            id,
            /** Only run the check when this holds. */
            applies_when: PredicateSchema.optional(),
            passes_when: PredicateSchema,
            /** The finding when the check fails. */
            finding: z.string(),
            /** Why it matters; shown at levels where colleagues explain their reasoning. */
            why: z.string(),
          })
          .strict(),
      )
      .default([]),
    /** For `provision`: the resources it creates. */
    creates: z
      .array(
        z
          .object({
            id,
            type: id,
            environment: z.enum(['production', 'test']).default('production'),
            fields: z.record(id, Scalar).default({}),
          })
          .strict(),
      )
      .default([]),
    refs: Refs.optional(),
  })
  .strict()
  .refine((e) => e.kind !== 'checklist' || e.checks.length > 0, {
    message: 'a checklist exercise needs checks',
  })
  .refine((e) => e.kind !== 'provision' || e.creates.length > 0, {
    message: 'a provision exercise needs creates',
  });
export type Exercise = z.infer<typeof ExerciseSchema>;

// ---------------------------------------------------------------------------
// Concept cards and the glossary
// ---------------------------------------------------------------------------

export const ConceptSchema = z
  .object({
    id,
    term: z.string(),
    /** One or two sentences, shown on the card. */
    short: z.string(),
    /** The longer explanation, in markdown. */
    body: z.string(),
    /** How it shows up in this game. */
    in_game: z.string().optional(),
    /** Lower first when several concepts appear at once. */
    order: z.number().default(50),
    /** The card appears the first time any of these happens. */
    triggers: z
      .object({
        /** A message arrives. */
        events: z.array(id).default([]),
        /** An incident fires. */
        threats: z.array(id).default([]),
        /** A resource of this type is in the account. */
        resources: z.array(id).default([]),
        /** The first change is applied (any change at all). */
        first_change: z.boolean().default(false),
        /** Something changed that nobody intended. */
        accidental_change: z.boolean().default(false),
        /** Audit fieldwork begins (any kind of assessment, or only the kinds listed). */
        audit: z
          .union([z.boolean(), z.array(z.enum(['type2', 'review_session', 'iso'])).min(1)])
          .default(false),
        /** Any other condition. */
        when: PredicateSchema.optional(),
      })
      .strict(),
    refs: Refs.optional(),
  })
  .strict();
export type Concept = z.infer<typeof ConceptSchema>;

/** Reference data, such as the titles of ISO 27001 Annex A controls. */
export const ReferenceSchema = z
  .object({
    id,
    title: z.string(),
    source: z.string().optional(),
    entries: z.record(z.string(), z.string()),
  })
  .strict();
export type Reference = z.infer<typeof ReferenceSchema>;

// ---------------------------------------------------------------------------
// The whole pack
// ---------------------------------------------------------------------------

export interface ContentPack {
  resources: Record<string, ResourceType>;
  processes: Record<string, Process>;
  threats: Record<string, Threat>;
  events: Record<string, GameEvent>;
  audits: Record<string, Audit>;
  auditors: Record<string, Auditor>;
  scenarios: Record<string, Scenario>;
  levels: Record<string, Level>;
  outside_world: Record<string, OutsideSlot>;
  hints: Record<string, Hint>;
  exercises: Record<string, Exercise>;
  concepts: Record<string, Concept>;
  reference: Record<string, Reference>;
  docs: Record<string, string>;
}
