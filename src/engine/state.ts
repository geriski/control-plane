/**
 * GameState and related types. Everything here must be plain JSON so it can
 * be saved to localStorage and exported to a file.
 */
import type { Cadence, Effects, Predicate, Refs, Scalar } from '../content/schemas.ts';
import type { Difficulty } from './difficulty.ts';

export type FieldValue = string | number | boolean;
export type ChangeSource = 'console' | 'iac' | 'pipeline';
export type Phase = 'playing' | 'audit' | 'ended';

/** Which environment a resource belongs to. Missing means production (older saves). */
export type Environment = 'production' | 'test';

export interface ResourceInstance {
  id: string;
  type: string;
  name: string;
  client: string | null;
  /** Set when the resource is created and never changes. Missing means production. */
  environment?: Environment;
  fields: Record<string, FieldValue>;
  /** Week each field was last set (by a change or a process), for decay rules. */
  setWeek: Record<string, number>;
}

/** A change the player (or later, code or a pipeline) asks for. */
export type ConfigChange =
  | { kind: 'set'; resourceId: string; field: string; value: FieldValue }
  | {
      kind: 'create';
      type: string;
      resourceId: string;
      name: string;
      client?: string | null;
      environment?: Environment;
      fields?: Record<string, FieldValue>;
    };

export interface QueuedChange {
  id: string;
  change: ConfigChange;
  /** Hours reserved for the change itself (excluding any approval hours). */
  hours: number;
  /** Hours reserved for change approval, if the process was on when queued. */
  approvalHours: number;
  /** The approval process that will ticket this change, if one was on when queued. */
  approvalProcessId: string | null;
}

export interface ProcessState {
  cadence: Cadence;
  automated: boolean;
  /** Week of each month (1 to 4) a monthly process runs in. Missing means week 1. */
  week?: number;
  /** A one-off run is booked for the end of this week. */
  runOnce?: boolean;
}

export interface ClientState {
  id: string;
  name: string;
  trust: number;
  main: boolean;
  signed: boolean;
  revenueMonthly: number;
}

export interface EvidenceRecord {
  id: string;
  processId: string;
  week: number;
  outcome: 'pass' | 'exception';
  details: string;
  /** For change-approval evidence: the change record it supports. */
  changeId?: string;
}

export interface ChangeRecord {
  id: string;
  week: number;
  resourceId: string;
  resourceName: string;
  field: string;
  from: FieldValue | null;
  to: FieldValue;
  source: ChangeSource;
  ticketId: string | null;
  approvedBy: string | null;
  accidental: boolean;
}

export interface InboxItem {
  eventId: string;
  arrivedWeek: number;
  status: 'pending' | 'resolved';
  choiceId: string | null;
  checkResults: { checkId: string; label: string; passed: boolean; text?: string }[];
}

export interface Task {
  id: string;
  eventId: string;
  title: string;
  description: string | null;
  createdWeek: number;
  deadlineWeek: number;
  doneWhen: Predicate;
  onMiss: Effects;
  onDone: Effects | null;
  status: 'open' | 'done' | 'missed';
  closedWeek: number | null;
  prevention: string | null;
  refs: Refs | null;
}

export interface TimelineEntry {
  week: number;
  text: string;
}

export interface Postmortem {
  id: string;
  kind: 'incident' | 'audit_exception' | 'review_failure' | 'missed_deadline';
  week: number;
  title: string;
  summary: string;
  timeline: TimelineEntry[];
  odds: string | null;
  prevention: string;
  refs: Refs;
}

export interface Incident {
  id: string;
  threatId: string;
  week: number;
  name: string;
  chance: number;
  postmortemId: string;
}

export interface ThreatState {
  fires: number;
  exposed: boolean;
}

export type LogKind =
  | 'start'
  | 'change'
  | 'change_failed'
  | 'fat_finger'
  | 'process_run'
  | 'process_skipped'
  | 'process_set'
  | 'process_automated'
  | 'field_decay'
  | 'money'
  | 'exposure'
  | 'incident'
  | 'event'
  | 'event_response'
  | 'check'
  | 'task_created'
  | 'task_done'
  | 'task_missed'
  | 'effects'
  | 'audit'
  | 'obligation'
  | 'client_left'
  | 'exercise'
  | 'game_over';

export interface LogEntry {
  seq: number;
  week: number;
  kind: LogKind;
  text: string;
  /** Machine-readable details: ids, values, odds. */
  data?: Record<string, Scalar | Scalar[]>;
  /** Shown as a warning in the week report. */
  warn?: boolean;
}

// ---------------------------------------------------------------------------
// Audit
// ---------------------------------------------------------------------------

export type AuditRequest =
  | {
      id: string;
      testIndex: number;
      kind: 'periodic';
      control: string;
      period: { from: number; to: number };
      expansion: boolean;
    }
  | {
      id: string;
      testIndex: number;
      kind: 'sample';
      control: string;
      changeId: string;
      expansion: boolean;
    }
  | { id: string; testIndex: number; kind: 'inspection'; control: string; expansion: false };

export type AuditVerdict = 'pass' | 'exception' | 'minor_exception' | 'misleading';

/** How good the evidence behind an answer was, in the auditor's eyes. */
export type EvidenceGrade = 'strong' | 'weak' | 'missing';

export interface AuditAnswer {
  requestId: string;
  evidenceIds: string[] | 'none';
  disclosed: boolean;
  verdict: AuditVerdict;
  /** Absent in older saves (see gradeOf in audit.ts). */
  grade?: EvidenceGrade;
  /** What the auditor says back. */
  reply: string;
  reason: string;
}

export interface AuditState {
  auditId: string;
  /** Requests in the order they will be asked. */
  requests: AuditRequest[];
  answers: AuditAnswer[];
  credibility: number;
  lowCredibilityApplied: boolean;
  /** Per test: the periods/changes already sampled (to expand without repeats). */
  sampled: Record<number, string[]>;
  dialogue: { speaker: 'auditor' | 'player'; text: string }[];
  /** ISO-style audits: controls excluded from the statement of applicability without good reason. */
  exclusions?: { testIndex: number; control: string; problem: string }[];
}

export type Opinion = 'unqualified' | 'qualified' | 'adverse';

export interface AuditResult {
  opinion: Opinion;
  credibility: number;
  controlsWithExceptions: string[];
  minorControls: string[];
  outcomeText: string;
}

// ---------------------------------------------------------------------------
// Learning aids
// ---------------------------------------------------------------------------

/** A colleague's hint, as given in a week of this run. */
export interface GivenHint {
  hintId: string;
  week: number;
  /** The colleague's name, from the scenario's cast. */
  from: string;
  /** Plausible but wrong advice; revealed on the results screen. */
  wrong: boolean;
  /** Whether the colleague explained the reasoning (depends on level). */
  reasoned: boolean;
}

/** One thing an exercise found. */
export interface ExerciseFinding {
  text: string;
  /** Why it matters; only at levels where colleagues explain their reasoning. */
  why?: string;
}

/** The report from a one-time exercise, as it stood in the week it ran. */
export interface ExerciseReport {
  exerciseId: string;
  week: number;
  /** The colleague's name, from the scenario's cast. */
  from: string;
  /** Delivery status checks are once per assessment: the assessment it looked at. */
  auditId?: string;
  /** Hint second opinions: the hint that was checked. */
  hintId?: string;
  /** Contract reviews: the client whose contract was read. */
  clientId?: string;
  findings: ExerciseFinding[];
}

export interface ObligationRecord {
  /** The week it went on the register. */
  identifiedWeek: number;
  /** A contract review found it, or the client complained about it. */
  how: 'review' | 'complaint';
  /** The last check: when, and whether it held then. */
  checkedWeek: number;
  held: boolean;
}

export interface SeenConcept {
  id: string;
  week: number;
  read: boolean;
}

// ---------------------------------------------------------------------------
// The game
// ---------------------------------------------------------------------------

export interface GameState {
  version: 1;
  scenarioId: string;
  seed: number;
  /** Chosen by the player at the start (absent in older saves, which played at Standard). */
  difficulty?: Difficulty;
  rngState: number;
  week: number;
  phase: Phase;
  cash: number;
  revenueMonthly: number;
  salariesMonthly: number;
  capacityHours: number;
  priceMultiplier: number;
  /** Hours already committed this week (changes, responses, automation). */
  hoursSpent: number;
  /** Hours reserved this week for process runs (ops toil). */
  toilHours: number;
  /** Processes due to run at the end of this week, with their reserved hours. */
  dueProcesses: Record<string, number>;
  resources: Record<string, ResourceInstance>;
  resourceOrder: string[];
  pending: QueuedChange[];
  processes: Record<string, ProcessState>;
  clients: Record<string, ClientState>;
  flags: Record<string, Scalar>;
  /** Run flags drawn before week 1, by draw id (absent in older saves). */
  draws?: Record<string, string[]>;
  inbox: InboxItem[];
  firedEvents: string[];
  tasks: Task[];
  evidence: EvidenceRecord[];
  changes: ChangeRecord[];
  incidents: Incident[];
  postmortems: Postmortem[];
  threats: Record<string, ThreatState>;
  log: LogEntry[];
  audit: AuditState | null;
  auditResult: AuditResult | null;
  /** Results of assessments finished part-way through the run (level 8 up). */
  interimResults?: (AuditResult & { auditId: string; week: number })[];
  /** Colleagues' hints so far (absent in older saves). */
  hints?: GivenHint[];
  /** One-time exercises run so far, with their reports (absent in older saves). */
  exercises?: ExerciseReport[];
  /**
   * The obligations register: client obligations the player has found, keyed
   * `<client>.<obligation>`, with what the last check said (absent in older saves).
   */
  obligations?: Record<string, ObligationRecord>;
  /** Weeks in a row each obligation has been broken, keyed like `obligations`. */
  breaches?: Record<string, number>;
  /** Concept cards unlocked so far (absent in older saves). */
  concepts?: SeenConcept[];
  gameOver: { reason: string } | null;
  counter: number;
}

export interface WeekReport {
  week: number;
  cashBefore: number;
  cashAfter: number;
  entries: LogEntry[];
  warnings: LogEntry[];
}

export type Result<T> = { ok: true; value: T } | { ok: false; error: string };
export const ok = <T>(value: T): Result<T> => ({ ok: true, value });
export const fail = <T>(error: string): Result<T> => ({ ok: false, error });
