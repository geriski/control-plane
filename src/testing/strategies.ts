/**
 * Scripted player strategies, used by the headless playthrough tests and
 * (later) the balance script. Each takes the state at the start of a week
 * and returns the state after the player's actions for that week.
 */
import type { ContentPack } from '../content/schemas.ts';
import type { Difficulty } from '../engine/difficulty.ts';
import {
  ACKNOWLEDGE,
  answerAuditRequest,
  automateProcess,
  currentRequest,
  endWeek,
  finishAssessment,
  isMultiClient,
  newGame,
  setApplicability,
  queueChange,
  respondToEvent,
  runExercise,
  setProcessCadence,
  unreviewedClients,
  type ConfigChange,
  type GameState,
  type AuditResult,
} from '../engine/index.ts';

export type Strategy = (s: GameState, content: ContentPack) => GameState;

function tryApply(
  s: GameState,
  r: { ok: true; value: GameState } | { ok: false; error: string },
): GameState {
  return r.ok ? r.value : s;
}

function answerInbox(
  s: GameState,
  content: ContentPack,
  prefer: Record<string, string> = {},
): GameState {
  for (const item of s.inbox) {
    if (item.status !== 'pending') continue;
    const ev = content.events[item.eventId]!;
    const choice = prefer[item.eventId] ?? ev.choices[0]?.id ?? ACKNOWLEDGE;
    s = tryApply(s, respondToEvent(s, content, item.eventId, choice));
  }
  return s;
}

export const doNothing: Strategy = (s, content) =>
  answerInbox(s, content, { sales_export_feature: 'decline' });

function queueAll(s: GameState, content: ContentPack, changes: ConfigChange[]): GameState {
  for (const c of changes) s = tryApply(s, queueChange(s, content, c));
  return s;
}

const set = (
  resourceId: string,
  field: string,
  value: string | number | boolean,
): ConfigChange => ({ kind: 'set', resourceId, field, value });

/** Close every public bucket that holds customer data, whatever the scenario calls it. */
const closeCustomerBuckets = (s: GameState): ConfigChange[] =>
  Object.values(s.resources)
    .filter(
      (r) =>
        r.type === 'bucket' &&
        r.fields.classification === 'customer_data' &&
        r.fields.public_access === true,
    )
    .map((r) => set(r.id, 'public_access', false));

/**
 * Encrypt every data store and keep at least a week of database backups. For
 * Hollin Health (level 5), also meet its contract: UK-only data and 35 days of backups.
 */
const secureDataStores = (s: GameState): ConfigChange[] =>
  Object.values(s.resources).flatMap((r) => {
    if (!['bucket', 'database', 'message_queue', 'standby_site'].includes(r.type)) return [];
    const out: ConfigChange[] = [];
    if (r.fields.encryption === 'none') out.push(set(r.id, 'encryption', 'provider'));
    if (r.type === 'database' && r.fields.backup_retention === '0')
      out.push(set(r.id, 'backup_retention', '7'));
    if (r.type === 'standby_site' && r.fields.mode === 'off') {
      // Kestrel want 4-hour recovery; Hollin's copy must stay in the UK, Marrowby's in the EU.
      const plan: Record<string, [string, string]> = {
        kestrel: ['warm', 'uk-west'],
        hollin: ['cold', 'uk-west'],
        marrowby: ['cold', 'eu-north'],
      };
      const [mode, region] = plan[r.client ?? ''] ?? ['cold', 'eu-west'];
      out.push(set(r.id, 'region', region), set(r.id, 'mode', mode));
    }
    if (r.client === 'hollin' && r.type !== 'standby_site') {
      if (r.fields.region !== 'uk-south') out.push(set(r.id, 'region', 'uk-south'));
      if (r.type === 'database' && r.fields.backup_retention !== '35')
        out.push(set(r.id, 'backup_retention', '35'));
    }
    return out;
  });

/** Fix the riskiest config in week 1, then everything else, ignoring processes. */
export const fixEverythingAtOnce: Strategy = (s, content) => {
  s = answerInbox(s, content, { sales_export_feature: 'decline' });
  return queueAll(s, content, [
    ...closeCustomerBuckets(s),
    ...secureDataStores(s),
    set('customer-exports', 'public_access', false),
    set('identity', 'mfa', 'everyone'),
    set('network', 'admin_access', 'vpn'),
    set('network', 'db_exposure', 'private'),
    set('core-db', 'backup_retention', '7'),
    set('core-db', 'encryption', 'provider'),
    set('customer-exports', 'encryption', 'provider'),
    set('web-assets', 'encryption', 'provider'),
    set('settings', 'log_retention', '90'),
    set('core-db', 'multi_zone', true),
    set('core-db', 'region', 'uk-south'),
    set('customer-exports', 'region', 'uk-south'),
  ]);
};

/** Processes that a run's extra audit scope (announced in week 2) asks for. */
const EXTRA_SCOPE: Record<string, string> = {
  audit_extra_log_review: 'log_review',
  audit_extra_config_review: 'config_baseline_review',
};

/** Processes on from week 1 (with change approval), then fix config steadily. */
/** The tests of the scenario's own audit, whatever its kind. */
const auditTests = (content: ContentPack, scenarioId: string) => {
  const s = content.scenarios[scenarioId];
  return [s?.audit, s?.interim_audit?.audit].flatMap((id) =>
    id ? (content.audits[id]?.tests ?? []) : [],
  );
};

const DECOY_CONTROLS = [
  'physical_access_review',
  'clear_desk_check',
  'server_room_maintenance',
  'media_disposal',
];

export const processesFirst: Strategy = (s, content) => {
  s = answerInbox(s, content, {
    sales_export_feature: 'decline',
    kestrel_reporting_access: 'separate',
  });
  if (s.week === 1) {
    s = tryApply(s, setProcessCadence(s, content, 'change_approval', 'per_change'));
    s = tryApply(s, setProcessCadence(s, content, 'access_review', 'monthly'));
    s = tryApply(s, setProcessCadence(s, content, 'patching', 'monthly'));
    s = tryApply(s, setProcessCadence(s, content, 'backup_restore_test', 'quarterly'));
    s = tryApply(s, automateProcess(s, content, 'change_approval'));
    // A sensible statement of applicability: the office and server-room controls don't apply.
    for (const c of DECOY_CONTROLS) s = tryApply(s, setApplicability(s, content, c, false));
    if (auditTests(content, s.scenarioId).some((t) => t.control === 'supplier_review'))
      s = tryApply(s, setProcessCadence(s, content, 'supplier_review', 'quarterly'));
    if (auditTests(content, s.scenarioId).some((t) => t.control === 'contract_obligations_review'))
      s = tryApply(s, setProcessCadence(s, content, 'contract_obligations_review', 'monthly'));
    // With two clients' data to protect, re-test restores monthly so a fixed backup gap shows.
    if (auditTests(content, s.scenarioId).some((t) => t.control === 'failover_drill'))
      s = tryApply(s, setProcessCadence(s, content, 'failover_drill', 'monthly'));
    if (isMultiClient(content, s.scenarioId))
      s = tryApply(s, setProcessCadence(s, content, 'backup_restore_test', 'monthly'));
    if (auditTests(content, s.scenarioId).some((t) => t.control === 'log_review'))
      s = tryApply(s, setProcessCadence(s, content, 'log_review', 'monthly'));
    if (s.resources['app-cluster'])
      s = tryApply(s, setProcessCadence(s, content, 'hardening_managed_images', 'monthly'));
  }
  // Read each signed client's contract once, when there are hours for it.
  for (const clientId of unreviewedClients(s, content))
    s = tryApply(s, runExercise(s, content, 'contract_review', { clientId }));
  // Read the scope emails and run whatever the auditor added for this run.
  for (const [flag, pid] of Object.entries(EXTRA_SCOPE)) {
    if (s.flags[flag] === true && s.processes[pid]?.cadence === 'none')
      s = tryApply(s, setProcessCadence(s, content, pid, 'monthly'));
  }
  if (s.resources['app-cluster'])
    s = queueAll(s, content, [
      set('app-cluster', 'server_build', 'managed_images'),
      set('app-cluster', 'run_as', 'non_root'),
    ]);
  return queueAll(s, content, [
    ...closeCustomerBuckets(s),
    ...secureDataStores(s),
    set('customer-exports', 'public_access', false),
    set('identity', 'mfa', 'everyone'),
    set('identity', 'admin_users', 2),
    set('core-db', 'backup_retention', '7'),
    set('network', 'db_exposure', 'private'),
    set('settings', 'log_retention', '90'),
    set('core-db', 'encryption', 'provider'),
    set('customer-exports', 'encryption', 'provider'),
    set('web-assets', 'encryption', 'provider'),
    set('settings', 'config_scanning', true),
    set('network', 'admin_access', 'allowlist'),
    set('core-db', 'region', 'uk-south'),
    set('customer-exports', 'region', 'uk-south'),
    set('core-db', 'multi_zone', true),
  ]);
};

/** Honest audit answers: best matching evidence for each request, or "none". */
export function answerAuditHonestly(s: GameState, content: ContentPack): GameState {
  for (let guard = 0; guard < 200; guard++) {
    const req = currentRequest(s);
    if (!req) break;
    let ids: string[] | 'none' = 'none';
    let disclosed = false;
    if (req.kind === 'periodic') {
      const inPeriod = s.evidence.filter(
        (e) =>
          e.processId === req.control &&
          e.changeId === undefined &&
          e.week >= req.period.from &&
          e.week <= req.period.to,
      );
      const pass = inPeriod.find((e) => e.outcome === 'pass');
      const exc = inPeriod.find((e) => e.outcome === 'exception');
      if (pass) ids = [pass.id];
      else if (exc) {
        ids = [exc.id];
        disclosed = true;
      }
    } else if (req.kind === 'sample') {
      const ev = s.evidence.find((e) => e.changeId === req.changeId);
      if (ev) ids = [ev.id];
    } else {
      ids = [];
    }
    s = answerAuditRequest(s, content, req.id, ids, disclosed);
  }
  return s;
}

export interface PlayResult {
  state: GameState;
  audit: AuditResult | null;
}

export function playGame(
  content: ContentPack,
  scenarioId: string,
  seed: number,
  strategy: Strategy,
  difficulty?: Difficulty,
): PlayResult {
  let s = newGame(content, scenarioId, seed, difficulty);
  for (let guard = 0; guard < 100; guard++) {
    while (s.phase === 'playing') {
      s = strategy(s, content);
      s = endWeek(s, content).state;
    }
    if (s.phase !== 'audit') return { state: s, audit: null };
    s = answerAuditHonestly(s, content);
    const done = finishAssessment(s, content);
    if (done.state.phase !== 'playing') return { state: done.state, audit: done.result };
    s = done.state;
  }
  return { state: s, audit: null };
}
