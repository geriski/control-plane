/**
 * newGame and endWeek: the weekly tick.
 *
 * End of week order (fixed, so the rng is consumed deterministically):
 *   1. apply queued changes (each console change may fat-finger)
 *   2. run due processes, producing evidence
 *   3. field decay (e.g. patch level falls behind)
 *   4. money: revenue, salaries and cloud bill for the week
 *   5. threats roll
 *   6. tasks: completion and deadlines
 *   7. game over check
 *   8. advance the week, or move to the audit
 *   9. start of new week: deliver events, reserve process toil
 */
import { produce } from 'immer';
import type { ContentPack } from '../content/schemas.ts';
import {
  addAuditPostmortems,
  auditOpinion,
  currentRequest,
  finishAudit,
  startAuditDraft,
} from './audit.ts';
import type { AuditResult } from './state.ts';
import { checkObligations, clientsLeave, isMultiClient } from './clients.ts';
import { applyChange, defaultFields } from './changes.ts';
import { unlockConcepts } from './concepts.ts';
import { cloudBill, monthlyRevenue } from './costs.ts';
import { deliverEvents, checkTasks } from './events.ts';
import { offerHints } from './hints.ts';
import { evaluate, instancesOf } from './predicates.ts';
import { runDueProcesses, scheduleDueProcesses } from './processes.ts';
import { applyEffects } from './effects.ts';
import { createRng, sample, type Rng } from './rng.ts';
import type { GameState, ResourceInstance, WeekReport } from './state.ts';
import { rollThreats } from './threats.ts';
import { log, money } from './util.ts';
import {
  CLOUD_PRICES,
  START_CASH,
  STANDARD,
  difficultyOf,
  incidentFactor,
  type Difficulty,
} from './difficulty.ts';

export function newGame(
  content: ContentPack,
  scenarioId: string,
  seed: number,
  difficulty: Difficulty = STANDARD,
): GameState {
  const s = content.scenarios[scenarioId];
  if (!s) throw new Error(`Unknown scenario "${scenarioId}"`);
  const resources: Record<string, ResourceInstance> = {};
  for (const r of s.resources) {
    const type = content.resources[r.type];
    if (!type) throw new Error(`Unknown resource type "${r.type}"`);
    const fields = { ...defaultFields(type) };
    for (const [k, v] of Object.entries(r.fields)) if (v !== null) fields[k] = v;
    resources[r.id] = {
      id: r.id,
      type: r.type,
      name: r.name,
      client: r.client ?? null,
      ...(r.environment === 'test' ? { environment: 'test' as const } : {}),
      fields,
      setWeek: Object.fromEntries(type.fields.map((f) => [f.id, 1])),
    };
  }
  autoWire(
    content,
    resources,
    s.resources.map((r) => r.id),
  );
  const state: GameState = {
    version: 1,
    scenarioId,
    seed,
    difficulty: { ...difficulty },
    rngState: seed | 0,
    week: 1,
    phase: 'playing',
    cash:
      START_CASH[difficulty.cash] === 1
        ? s.start.cash
        : Math.round((s.start.cash * START_CASH[difficulty.cash]) / 1000) * 1000,
    revenueMonthly: s.start.revenue_monthly,
    salariesMonthly: s.start.salaries_monthly,
    capacityHours: s.start.engineers * s.start.hours_per_engineer,
    priceMultiplier: CLOUD_PRICES[difficulty.cash],
    hoursSpent: 0,
    toilHours: 0,
    dueProcesses: {},
    resources,
    resourceOrder: s.resources.map((r) => r.id),
    pending: [],
    processes: Object.fromEntries(
      Object.entries(s.processes).map(([id, cadence]) => [id, { cadence, automated: false }]),
    ),
    clients: Object.fromEntries(
      s.clients.map((c) => [
        c.id,
        {
          id: c.id,
          name: c.name,
          trust: c.trust,
          main: c.main,
          signed: c.signed,
          revenueMonthly: c.revenue_monthly,
        },
      ]),
    ),
    flags: {},
    inbox: [],
    firedEvents: [],
    tasks: [],
    evidence: [],
    changes: [],
    incidents: [],
    postmortems: [],
    threats: Object.fromEntries(s.threats.map((t) => [t, { fires: 0, exposed: false }])),
    log: [],
    audit: null,
    auditResult: null,
    hints: [],
    concepts: [],
    gameOver: null,
    counter: 0,
  };
  log(state, 'start', `${s.name}: week 1 begins with ${money(state.cash)} in the bank.`);
  resolveDraws(state, content);
  startOfWeek(state, content);
  return state;
}

/**
 * Fill in connections the scenario leaves empty when there is only one thing
 * to connect to in the same environment (one database, one registry), so the
 * console shows how production is wired without every scenario spelling it out.
 */
function autoWire(
  content: ContentPack,
  resources: Record<string, ResourceInstance>,
  order: string[],
): void {
  for (const id of order) {
    const r = resources[id]!;
    for (const f of content.resources[r.type]?.fields ?? []) {
      if (f.type !== 'link' || r.fields[f.id]) continue;
      const targets = order
        .map((t) => resources[t]!)
        .filter(
          (t) =>
            t.type === f.target &&
            (t.environment ?? 'production') === (r.environment ?? 'production'),
        );
      if (targets.length === 1) r.fields[f.id] = targets[0]!.id;
    }
  }
}

/** Salt for the draw rng, so draws never shift the dice of the main game rng. */
const DRAW_SALT = 0x5bd1e995;

/**
 * Resolve the scenario's run draws from the seed, before week 1. Uses its own
 * rng stream, so adding or changing draws leaves threat and audit rolls alone.
 */
export function resolveDraws(state: GameState, content: ContentPack): void {
  const scenario = content.scenarios[state.scenarioId];
  if (!scenario?.draws.length) return;
  const rng = createRng((state.seed ^ DRAW_SALT) | 0);
  state.draws = {};
  // Relaxed incidents: the last outside-world slot is skipped. Its dice are
  // still rolled, so the other draws come out the same as at Standard.
  const slots = [...new Set(scenario.draws.map((d) => d.outside_slot).filter(Boolean))];
  const skipped = difficultyOf(state).incidents === 0 ? slots.at(-1) : undefined;
  for (const draw of scenario.draws) {
    const chosen = sample(rng, draw.options, draw.pick);
    if (skipped && draw.outside_slot === skipped) continue;
    state.draws[draw.id] = chosen.map((o) => o.flag);
    for (const o of chosen) {
      state.flags[o.flag] = true;
      applyEffects(state, content, o.effects, `${draw.label}: ${o.label ?? o.flag}`);
    }
  }
}

function startOfWeek(state: GameState, content: ContentPack): void {
  state.hoursSpent = 0;
  // On-call: last week's incidents eat into this week's hours.
  const debt = Number(state.flags.on_call_debt ?? 0);
  if (debt > 0) {
    state.hoursSpent = Math.min(debt, state.capacityHours);
    state.flags.on_call_debt = 0;
    log(
      state,
      'effects',
      `On call: ${debt} engineer hours this week go on following up last week's incidents.`,
      { hours: debt },
      true,
    );
  }
  deliverEvents(state, content);
  scheduleDueProcesses(state, content);
  offerHints(state, content);
  unlockConcepts(state, content, 'week');
}

function applyPending(state: GameState, content: ContentPack, rng: Rng): void {
  const scenario = content.scenarios[state.scenarioId]!;
  const queue = state.pending;
  state.pending = [];
  for (const q of queue) {
    const approver = q.approvalProcessId
      ? (content.processes[q.approvalProcessId]?.approver ?? 'Engineering lead')
      : null;
    const records = applyChange(state, content, q.change, 'console', { approvedBy: approver });
    for (const rec of records) {
      if (q.approvalProcessId && rec.ticketId) {
        state.evidence.push({
          id: `EV-${rec.ticketId}`,
          processId: q.approvalProcessId,
          week: state.week,
          outcome: 'pass',
          details: `Ticket ${rec.ticketId}: ${rec.resourceName} ${rec.field === '(created)' ? 'created' : `${rec.field} → ${String(rec.to)}`}. Approved by ${rec.approvedBy}.`,
          changeId: rec.id,
        });
      }
    }
    // Fat finger: every console change carries a small chance of a side effect.
    const roll = rng.next();
    const pick = rng.next();
    if (
      records.length &&
      roll < scenario.fat_finger_chance * incidentFactor(state) &&
      scenario.fat_fingers.length
    ) {
      fatFinger(state, content, pick);
    }
  }
}

function fatFinger(state: GameState, content: ContentPack, pick: number): void {
  const scenario = content.scenarios[state.scenarioId]!;
  const candidates = scenario.fat_fingers.flatMap((f) =>
    instancesOf(state, f.type, f.environment)
      .filter((r) => f.value !== null && r.fields[f.field] !== f.value)
      .map((r) => ({ f, r })),
  );
  const chosen = candidates[Math.floor(pick * candidates.length)];
  if (!chosen || chosen.f.value === null) return;
  applyChange(
    state,
    content,
    { kind: 'set', resourceId: chosen.r.id, field: chosen.f.field, value: chosen.f.value },
    'console',
    {
      accidental: true,
    },
  );
  const detected = scenario.drift_detected_when
    ? evaluate(scenario.drift_detected_when, state)
    : false;
  const last = state.log[state.log.length - 1]!;
  last.warn = true;
  last.data = { ...(last.data ?? {}), detected };
  last.text = detected
    ? `Config scanning flagged an unexpected change: ${last.text} ${chosen.f.message.replace('{resource}', chosen.r.name)}`
    : 'Something changed in your account that nobody intended. You have no tool telling you what.';
}

function applyDecay(state: GameState, content: ContentPack): void {
  for (const id of state.resourceOrder) {
    const r = state.resources[id];
    const type = r && content.resources[r.type];
    if (!r || !type) continue;
    for (const f of type.fields) {
      if (!f.decays) continue;
      const rule = [f.decays].flat().find((d) => !d.when || evaluate(d.when, state, r));
      if (!rule || rule.value === null) continue;
      const last = r.setWeek[f.id] ?? 1;
      if (state.week - last + 1 >= rule.after_weeks && r.fields[f.id] !== rule.value) {
        r.fields[f.id] = rule.value;
        log(
          state,
          'field_decay',
          `${r.name}: ${f.label} is now ${f.options?.find((o) => o.value === rule.value)?.label ?? String(rule.value)}.`,
          {
            resourceId: r.id,
            field: f.id,
          },
        );
      }
    }
  }
}

function chargeWeek(state: GameState, content: ContentPack): void {
  const revenue = monthlyRevenue(state) / 4;
  const salaries = state.salariesMonthly / 4;
  const cloud = cloudBill(state, content).total / 4;
  state.cash += revenue - salaries - cloud;
  log(
    state,
    'money',
    `Revenue ${money(revenue)}, salaries ${money(-salaries)}, cloud bill ${money(-cloud)}.`,
    {
      revenue,
      salaries,
      cloud,
      net: revenue - salaries - cloud,
    },
  );
}

function checkGameOver(state: GameState, content: ContentPack): void {
  if (state.cash < 0) state.gameOver = { reason: 'You ran out of cash.' };
  if (isMultiClient(content, state.scenarioId)) {
    // Clients give notice one by one (clientsLeave); the run ends only when none are left.
    if (!state.gameOver && Object.values(state.clients).every((c) => !c.signed))
      state.gameOver = { reason: 'Every client has left.' };
  } else {
    const main = Object.values(state.clients).find((c) => c.main);
    if (main && main.trust <= 0) state.gameOver = { reason: `${main.name} lost all trust in you.` };
  }
  if (state.gameOver) {
    state.phase = 'ended';
    log(state, 'game_over', `Game over: ${state.gameOver.reason}`, undefined, true);
  }
}

export function endWeek(
  state: GameState,
  content: ContentPack,
): { state: GameState; report: WeekReport } {
  if (state.phase !== 'playing')
    return {
      state,
      report: {
        week: state.week,
        cashBefore: state.cash,
        cashAfter: state.cash,
        entries: [],
        warnings: [],
      },
    };
  const scenario = content.scenarios[state.scenarioId]!;
  const seqBefore = state.log.length;
  const week = state.week;
  const next = produce(state, (d) => {
    const rng = createRng(d.rngState);
    applyPending(d, content, rng);
    runDueProcesses(d, content);
    applyDecay(d, content);
    chargeWeek(d, content);
    rollThreats(d, content, rng);
    checkObligations(d, content);
    checkTasks(d, content);
    clientsLeave(d, content);
    checkGameOver(d, content);
    d.rngState = rng.state;
    if (d.phase !== 'playing') return;
    const interim = scenario.interim_audit
      ? content.audits[scenario.interim_audit.audit]
      : undefined;
    if (interim && week === interim.fieldwork_week && !d.flags.interim_audit_done) {
      d.flags.interim_audit_done = true;
      d.phase = 'audit';
      startAuditDraft(d, content, interim.id);
      return;
    }
    const audit = scenario.audit ? content.audits[scenario.audit] : undefined;
    if (week >= scenario.weeks || (audit && week >= audit.fieldwork_week)) {
      if (audit) {
        d.phase = 'audit';
        startAuditDraft(d, content, audit.id);
      } else {
        d.phase = 'ended';
      }
      return;
    }
    d.week += 1;
    log(d, 'start', `Week ${d.week} begins.`);
    startOfWeek(d, content);
  });
  const entries = next.log.slice(seqBefore).filter((e) => e.kind !== 'exposure');
  return {
    state: next,
    report: {
      week,
      cashBefore: state.cash,
      cashAfter: next.cash,
      entries,
      warnings: entries.filter((e) => e.warn),
    },
  };
}

/**
 * Finish the assessment in progress. The scenario's final audit ends the run
 * (finishAudit); an interim audit applies its own outcome and play resumes
 * with the next week.
 */
export function finishAssessment(
  state: GameState,
  content: ContentPack,
): { state: GameState; result: AuditResult } {
  const scenario = content.scenarios[state.scenarioId]!;
  const interim = scenario.interim_audit;
  if (!interim || state.audit?.auditId !== interim.audit) return finishAudit(state, content);
  const base = auditOpinion(state, content);
  if (!base || currentRequest(state))
    throw new Error('The audit is not finished: answer every request first.');
  const outcome = interim.outcomes[base.opinion];
  const result: AuditResult = { ...base, outcomeText: outcome.text };
  const audit = content.audits[interim.audit]!;
  const next = produce(state, (d) => {
    addAuditPostmortems(d, content, audit);
    applyEffects(d, content, outcome.effects, `${audit.name}: ${base.opinion}`);
    (d.interimResults ??= []).push({ ...result, auditId: audit.id, week: d.week });
    log(d, 'audit', `${audit.name} complete: ${base.opinion}. ${outcome.text}`, {
      opinion: base.opinion,
      auditId: audit.id,
    });
    d.audit = null;
    d.phase = 'playing';
    d.week += 1;
    log(d, 'start', `Week ${d.week} begins.`);
    startOfWeek(d, content);
  });
  return { state: next, result };
}
