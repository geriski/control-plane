import { produce } from 'immer';
import type { ContentPack, TaskDef } from '../content/schemas.ts';
import { applyEffects } from './effects.ts';
import { evaluate } from './predicates.ts';
import { addPostmortem, changeTimeline, mergeRefs } from './postmortem.ts';
import type { GameState, InboxItem, Result, Task } from './state.ts';
import { fail, ok } from './state.ts';
import { hours, hoursLeft, log, nextId } from './util.ts';

export const ACKNOWLEDGE = 'ack';

/** Deliver scheduled and conditional events for the current week. */
export function deliverEvents(state: GameState, content: ContentPack): void {
  const scenario = content.scenarios[state.scenarioId];
  if (!scenario) return;
  for (const eid of scenario.events) {
    if (state.firedEvents.includes(eid)) continue;
    const ev = content.events[eid];
    if (!ev) continue;
    const due =
      ev.week !== undefined
        ? ev.week === state.week && (!ev.when || evaluate(ev.when, state))
        : evaluate(ev.when!, state);
    if (!due) continue;
    state.firedEvents.push(eid);
    const item: InboxItem = {
      eventId: eid,
      arrivedWeek: state.week,
      status: 'pending',
      choiceId: null,
      checkResults: [],
    };
    log(state, 'event', `New message from ${ev.from}: ${ev.title}.`, { eventId: eid });
    applyEffects(state, content, ev.on_arrive, ev.title);
    for (const check of ev.checks ?? []) {
      if (check.applies_when && !evaluate(check.applies_when, state)) continue;
      const passed = evaluate(check.passes_when, state);
      const text = check.info ? (passed ? check.pass_text : check.fail_text) : undefined;
      item.checkResults.push({
        checkId: check.id,
        label: check.label,
        passed,
        ...(text ? { text } : {}),
      });
      log(
        state,
        'check',
        `${ev.title}: ${check.label}: ${passed ? 'passed' : 'failed'}.`,
        { eventId: eid, checkId: check.id, passed },
        !passed && !check.info,
      );
      if (!passed && !check.info) {
        applyEffects(state, content, check.on_fail, `${ev.title}: ${check.label}`);
        addPostmortem(state, {
          kind: 'review_failure',
          week: state.week,
          title: `${ev.title}: ${check.label}`,
          summary: check.fail_text,
          timeline: [
            ...changeTimeline(state, content, [check.passes_when]),
            { week: state.week, text: `${ev.from} checked "${check.label}" and it failed.` },
          ],
          odds: null,
          prevention: check.prevention ?? '',
          refs: check.refs ?? {},
        });
      }
    }
    state.inbox.push(item);
  }
}

/** A task's deadline: a fixed week, or a number of weeks after the week it is created. */
function deadlineOf(def: TaskDef, week: number): number {
  return def.deadline_week ?? week + (def.deadline_in_weeks ?? 0);
}

function resolveTaskDef(
  eventId: string,
  content: ContentPack,
  choiceId: string,
  week: number,
): { def: TaskDef; deadline: number } | null {
  const ev = content.events[eventId];
  const choice = ev?.choices.find((c) => c.id === choiceId);
  const ct = choice?.creates_task;
  if (!ev || !ct) return null;
  if ('title' in ct) return { def: ct, deadline: deadlineOf(ct, week) };
  for (const c of ev.choices) {
    if (c.creates_task && 'title' in c.creates_task && c.creates_task.id === ct.ref)
      return {
        def: c.creates_task,
        deadline: ct.deadline_week ?? deadlineOf(c.creates_task, week),
      };
  }
  return null;
}

export function respondToEvent(
  state: GameState,
  content: ContentPack,
  eventId: string,
  choiceId: string,
): Result<GameState> {
  const item = state.inbox.find((i) => i.eventId === eventId);
  const ev = content.events[eventId];
  if (!item || !ev) return fail('No such message.');
  if (item.status === 'resolved') return fail('You have already responded to this.');
  if (state.phase !== 'playing') return fail('The game is not in the playing phase.');
  if (choiceId === ACKNOWLEDGE && ev.choices.length === 0) {
    return ok(
      produce(state, (d) => {
        const i = d.inbox.find((x) => x.eventId === eventId)!;
        i.status = 'resolved';
        i.choiceId = ACKNOWLEDGE;
      }),
    );
  }
  const choice = ev.choices.find((c) => c.id === choiceId);
  if (!choice) return fail('No such option.');
  if (choice.hours > hoursLeft(state))
    return fail(
      `That takes ${hours(choice.hours)}; you have ${hours(hoursLeft(state))} left this week.`,
    );
  return ok(
    produce(state, (d) => {
      const i = d.inbox.find((x) => x.eventId === eventId)!;
      i.status = 'resolved';
      i.choiceId = choiceId;
      d.hoursSpent += choice.hours;
      log(d, 'event_response', `Replied to "${ev.title}": ${choice.label}.`, { eventId, choiceId });
      applyEffects(d, content, choice.effects, ev.title);
      const t = resolveTaskDef(eventId, content, choiceId, d.week);
      if (t) {
        const task: Task = {
          id: nextId(d, 'T'),
          eventId,
          title: t.def.title,
          description: t.def.description ?? null,
          createdWeek: d.week,
          deadlineWeek: t.deadline,
          doneWhen: t.def.done_when,
          onMiss: t.def.on_miss,
          onDone: t.def.on_done ?? null,
          status: 'open',
          closedWeek: null,
          prevention: t.def.prevention ?? null,
          refs: t.def.refs ?? null,
        };
        d.tasks.push(task);
        log(d, 'task_created', `New task: ${task.title} (due end of week ${task.deadlineWeek}).`, {
          taskId: task.id,
        });
      }
    }),
  );
}

/** At the end of the week: close tasks that are done, fail tasks past their deadline. */
export function checkTasks(state: GameState, content: ContentPack): void {
  for (const task of state.tasks) {
    if (task.status !== 'open') continue;
    if (evaluate(task.doneWhen, state)) {
      task.status = 'done';
      task.closedWeek = state.week;
      log(state, 'task_done', `Task complete: ${task.title}.`, { taskId: task.id });
      applyEffects(state, content, task.onDone ?? undefined, task.title);
    } else if (state.week >= task.deadlineWeek) {
      task.status = 'missed';
      task.closedWeek = state.week;
      log(state, 'task_missed', `Deadline missed: ${task.title}.`, { taskId: task.id }, true);
      applyEffects(state, content, task.onMiss, `Missed deadline: ${task.title}`);
      addPostmortem(state, {
        kind: 'missed_deadline',
        week: state.week,
        title: `Missed deadline: ${task.title}`,
        summary: `You agreed to "${task.title}" by the end of week ${task.deadlineWeek}, and it wasn't done.`,
        timeline: [
          { week: task.createdWeek, text: `Task agreed, due end of week ${task.deadlineWeek}.` },
          ...changeTimeline(state, content, [task.doneWhen]),
          { week: state.week, text: 'Deadline passed with the task incomplete.' },
        ],
        odds: null,
        prevention:
          task.prevention ??
          'Plan engineer hours for client commitments early; changes take effect at the end of the week.',
        refs: mergeRefs(task.refs),
      });
    }
  }
}
