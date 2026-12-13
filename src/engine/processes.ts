/**
 * Processes (controls). A process with a monthly or quarterly cadence runs
 * once per period: its hours are reserved as ops toil at the start of the
 * first week it is due, and it runs at the end of that week, producing an
 * evidence record.
 */
import { produce } from 'immer';
import type { Cadence, ContentPack, Process } from '../content/schemas.ts';
import { evaluate, instancesOf } from './predicates.ts';
import { hasObligations, recordObligationChecks, unreviewedClients } from './clients.ts';
import type { GameState, ProcessState, Result } from './state.ts';
import { fail, ok } from './state.ts';
import { hours, hoursLeft, log, money, nextId, template } from './util.ts';

export const PERIOD_WEEKS: Record<'monthly' | 'quarterly', number> = { monthly: 4, quarterly: 12 };

/** Index of the period containing `week` (0-based), or null for non-periodic cadences. */
export function periodIndex(cadence: Cadence, week: number): number | null {
  if (cadence !== 'monthly' && cadence !== 'quarterly') return null;
  return Math.floor((week - 1) / PERIOD_WEEKS[cadence]);
}

export function periodRange(
  cadence: 'monthly' | 'quarterly',
  index: number,
): { from: number; to: number } {
  const len = PERIOD_WEEKS[cadence];
  return { from: index * len + 1, to: (index + 1) * len };
}

/** Weeks a monthly process can be scheduled on (a month is 4 weeks). */
export const MONTH_WEEKS = [1, 2, 3, 4] as const;

/** Has the chosen week of the month arrived? Only monthly processes have a chosen week. */
export function chosenWeekReached(ps: ProcessState, week: number): boolean {
  if (ps.cadence !== 'monthly') return true;
  return ((week - 1) % PERIOD_WEEKS.monthly) + 1 >= (ps.week ?? 1);
}

export function runHours(def: Process, automated: boolean): number {
  return automated && def.automation ? def.automation.hours_per_run : def.manual_hours;
}

/** Whether an optional process is currently relevant (some field option adds it). */
export function processAvailable(
  state: GameState,
  content: ContentPack,
  processId: string,
): boolean {
  const def = content.processes[processId];
  if (!def) return false;
  if (!def.optional) return true;
  return Object.values(state.resources).some((r) =>
    content.resources[r.type]?.fields.some((f) =>
      f.options?.some((o) => o.adds_process === processId && r.fields[f.id] === o.value),
    ),
  );
}

/** Has this process already produced evidence in the current period? */
export function ranThisPeriod(state: GameState, processId: string, cadence: Cadence): boolean {
  const idx = periodIndex(cadence, state.week);
  if (idx === null) return false;
  return state.evidence.some(
    (e) =>
      e.processId === processId && e.changeId === undefined && periodIndex(cadence, e.week) === idx,
  );
}

/** Reserve toil for every process due this week. Called at the start of each week. */
export function scheduleDueProcesses(state: GameState, content: ContentPack): void {
  state.dueProcesses = {};
  state.toilHours = 0;
  for (const [id, ps] of Object.entries(state.processes)) {
    const def = content.processes[id];
    if (!def || ps.cadence === 'none' || ps.cadence === 'per_change') continue;
    if (!processAvailable(state, content, id)) continue;
    if (ranThisPeriod(state, id, ps.cadence)) continue;
    if (!chosenWeekReached(ps, state.week)) continue;
    const h = runHours(def, ps.automated);
    if (h > hoursLeft(state)) {
      log(
        state,
        'process_skipped',
        `${def.name} is due but there aren't enough engineer hours this week (needs ${hours(h)}).`,
        { processId: id },
        true,
      );
      continue;
    }
    state.dueProcesses[id] = h;
    state.toilHours += h;
  }
}

/** Run due processes at the end of the week, creating evidence. */
export function runDueProcesses(state: GameState, content: ContentPack): void {
  for (const id of Object.keys(state.dueProcesses)) {
    const def = content.processes[id];
    if (!def) continue;
    const register = def.checks_obligations ? obligationCheck(state, content) : null;
    const exception = register
      ? register.exception
      : def.outcome.exception_when
        ? evaluate(def.outcome.exception_when, state)
        : false;
    const vars = { week: state.week };
    const details = register
      ? register.details
      : exception
        ? template(def.outcome.exception_details ?? `${def.name} found an issue.`, vars)
        : template(def.outcome.pass_details ?? `${def.name} completed with no issues.`, vars);
    const ev = {
      id: nextId(state, 'EV'),
      processId: id,
      week: state.week,
      outcome: exception ? ('exception' as const) : ('pass' as const),
      details,
    };
    state.evidence.push(ev);
    if (def.cash_per_run) state.cash -= def.cash_per_run;
    log(
      state,
      'process_run',
      `${def.name} ran: ${exception ? 'exception noted' : 'pass'}. ${details}${def.cash_per_run ? ` Fee: ${money(def.cash_per_run)}.` : ''}`,
      {
        processId: id,
        evidenceId: ev.id,
        outcome: ev.outcome,
      },
      exception,
    );
    for (const eff of def.run_effects ?? []) {
      for (const r of instancesOf(state, eff.type)) {
        if (eff.value === null || r.fields[eff.field] === eff.value) {
          r.setWeek[eff.field] = state.week;
          continue;
        }
        r.fields[eff.field] = eff.value;
        r.setWeek[eff.field] = state.week;
        log(state, 'process_run', `${def.name} updated ${r.name}.`, {
          processId: id,
          resourceId: r.id,
        });
      }
    }
  }
  state.dueProcesses = {};
  state.toilHours = 0;
  for (const ps of Object.values(state.processes)) delete ps.runOnce;
}

export function setProcessCadence(
  state: GameState,
  content: ContentPack,
  processId: string,
  cadence: Cadence,
): Result<GameState> {
  const def = content.processes[processId];
  const ps = state.processes[processId];
  if (!def || !ps) return fail(`Unknown process "${processId}".`);
  if (!def.cadences.includes(cadence))
    return fail(`${def.name} can't run ${cadence.replace('_', ' ')}.`);
  if (state.phase !== 'playing') return fail('The game is not in the playing phase.');
  if (ps.cadence === cadence) return ok(state);
  return ok(
    produce(state, (d) => {
      const p = d.processes[processId]!;
      unreserve(d, processId);
      p.cadence = cadence;
      log(d, 'process_set', `${def.name} set to ${cadence.replace('_', ' ')}.`, {
        processId,
        cadence,
      });
      reserveIfDue(d, content, processId);
    }),
  );
}

/** Drop this week's reserved run, unless the player asked for a one-off run. */
function unreserve(d: GameState, processId: string): void {
  const reserved = d.dueProcesses[processId];
  if (reserved === undefined || d.processes[processId]!.runOnce) return;
  delete d.dueProcesses[processId];
  d.toilHours -= reserved;
}

/** After a cadence change, reserve this week's run if the process is due and hours allow. */
function reserveIfDue(d: GameState, content: ContentPack, processId: string): void {
  const def = content.processes[processId]!;
  const p = d.processes[processId]!;
  const cadence = p.cadence;
  if (cadence !== 'monthly' && cadence !== 'quarterly') return;
  if (d.dueProcesses[processId] !== undefined) return;
  if (!chosenWeekReached(p, d.week)) return;
  if (ranThisPeriod(d, processId, cadence) || !processAvailable(d, content, processId)) return;
  const h = runHours(def, p.automated);
  if (h <= hoursLeft(d)) {
    d.dueProcesses[processId] = h;
    d.toilHours += h;
  } else {
    log(
      d,
      'process_skipped',
      `Not enough hours to run ${def.name} this week; it will run when hours allow.`,
      { processId },
      true,
    );
  }
}

/** Choose which week of each month (1 to 4) a monthly process runs in. */
export function setProcessWeek(
  state: GameState,
  content: ContentPack,
  processId: string,
  week: number,
): Result<GameState> {
  const def = content.processes[processId];
  const ps = state.processes[processId];
  if (!def || !ps) return fail(`Unknown process "${processId}".`);
  if (!def.cadences.includes('monthly')) return fail(`${def.name} doesn't run monthly.`);
  if (!(MONTH_WEEKS as readonly number[]).includes(week))
    return fail('Pick week 1, 2, 3 or 4 of the month.');
  if (state.phase !== 'playing') return fail('The game is not in the playing phase.');
  if ((ps.week ?? 1) === week) return ok(state);
  return ok(
    produce(state, (d) => {
      unreserve(d, processId);
      d.processes[processId]!.week = week;
      log(d, 'process_set', `${def.name} set to run in week ${week} of each month.`, {
        processId,
        week,
      });
      reserveIfDue(d, content, processId);
    }),
  );
}

/** Run a process once at the end of this week, whatever its cadence. */
export function runProcessOnce(
  state: GameState,
  content: ContentPack,
  processId: string,
): Result<GameState> {
  const def = content.processes[processId];
  const ps = state.processes[processId];
  if (!def || !ps) return fail(`Unknown process "${processId}".`);
  if (!def.cadences.some((c) => c === 'monthly' || c === 'quarterly'))
    return fail(`${def.name} only runs with each change.`);
  if (state.phase !== 'playing') return fail('The game is not in the playing phase.');
  if (!processAvailable(state, content, processId))
    return fail(`${def.name} doesn't apply to anything you run yet.`);
  if (state.dueProcesses[processId] !== undefined)
    return fail(`${def.name} already runs at the end of this week.`);
  const h = runHours(def, ps.automated);
  if (h > hoursLeft(state))
    return fail(
      `Running ${def.name} takes ${hours(h)}; you have ${hours(hoursLeft(state))} left this week.`,
    );
  return ok(
    produce(state, (d) => {
      d.dueProcesses[processId] = h;
      d.toilHours += h;
      d.processes[processId]!.runOnce = true;
      log(d, 'process_set', `${def.name} will run once at the end of this week.`, { processId });
    }),
  );
}

/** Take back a one-off run booked this week. */
export function cancelRunOnce(
  state: GameState,
  content: ContentPack,
  processId: string,
): Result<GameState> {
  const def = content.processes[processId];
  const ps = state.processes[processId];
  if (!def || !ps) return fail(`Unknown process "${processId}".`);
  if (!ps.runOnce) return fail(`${def.name} has no one-off run booked.`);
  return ok(
    produce(state, (d) => {
      delete d.processes[processId]!.runOnce;
      unreserve(d, processId);
      log(d, 'process_set', `Cancelled the one-off run of ${def.name}.`, { processId });
      reserveIfDue(d, content, processId);
    }),
  );
}

export function automateProcess(
  state: GameState,
  content: ContentPack,
  processId: string,
): Result<GameState> {
  const def = content.processes[processId];
  const ps = state.processes[processId];
  if (!def || !ps) return fail(`Unknown process "${processId}".`);
  if (!def.automation) return fail(`${def.name} can't be automated.`);
  if (ps.automated) return fail(`${def.name} is already automated.`);
  if (state.phase !== 'playing') return fail('The game is not in the playing phase.');
  const cost = def.automation.unlock_hours;
  if (cost > hoursLeft(state))
    return fail(
      `Automating ${def.name} takes ${hours(cost)}; you have ${hours(hoursLeft(state))} left this week.`,
    );
  return ok(
    produce(state, (d) => {
      d.hoursSpent += cost;
      d.processes[processId]!.automated = true;
      const reserved = d.dueProcesses[processId];
      if (reserved !== undefined) {
        const h = runHours(def, true);
        d.toilHours += h - reserved;
        d.dueProcesses[processId] = h;
      }
      log(d, 'process_automated', `Automated ${def.name} (${hours(cost)}).`, { processId });
      // Automating a process that isn't running switches it on at its first cadence.
      const p = d.processes[processId]!;
      const first = def.cadences.find((c) => c !== 'none');
      if (p.cadence === 'none' && first) {
        p.cadence = first;
        log(d, 'process_set', `${def.name} set to ${first.replace('_', ' ')}.`, {
          processId,
          cadence: first,
        });
        reserveIfDue(d, content, processId);
      }
    }),
  );
}

/** Weekly toil a cadence implies, averaged over its period (for the processes screen). */
export function averageToil(def: Process, cadence: Cadence, automated: boolean): number {
  if (cadence === 'monthly') return runHours(def, automated) / 4;
  if (cadence === 'quarterly') return runHours(def, automated) / 12;
  return 0;
}

/**
 * A process with `checks_obligations` in a scenario with client obligations:
 * check everything on the register. An exception if one is broken, or if a
 * signed client's contract has never been reviewed (nothing to check it against).
 */
function obligationCheck(
  state: GameState,
  content: ContentPack,
): { exception: boolean; details: string } | null {
  if (!hasObligations(content, state.scenarioId)) return null;
  const checked = recordObligationChecks(state, content).filter(
    (o) => state.clients[o.clientId]?.signed && o.active,
  );
  const broken = checked.filter((o) => !o.held);
  const unread = unreviewedClients(state, content).map(
    (id) => content.scenarios[state.scenarioId]!.clients.find((c) => c.id === id)!.name,
  );
  const parts: string[] = [];
  if (broken.length)
    parts.push(`not met: ${broken.map((o) => `${o.client}, ${o.label}`).join('; ')}`);
  if (unread.length) parts.push(`no review of ${unread.join(', ')}'s contract on file`);
  if (!parts.length)
    return {
      exception: false,
      details: `Week ${state.week}: all ${checked.length} obligation${checked.length === 1 ? '' : 's'} in force on the register checked, and met.`,
    };
  return { exception: true, details: `Week ${state.week}: ${parts.join('. ')}.` };
}
