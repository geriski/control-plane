import { describe, expect, it } from 'vitest';
import { produce } from 'immer';
import { calmContent, cloneContent } from '../testing/content.ts';
import { must } from '../testing/helpers.ts';
import { exerciseStatuses, oddsBand, runExercise } from './exercises.ts';
import { setProcessCadence } from './processes.ts';
import { endWeek, newGame } from './week.ts';
import type { GameState } from './state.ts';
import { hoursLeft } from './util.ts';

const content = calmContent();

function play(s: GameState, weeks: number, pack = content): GameState {
  for (let i = 0; i < weeks && s.phase === 'playing'; i++) s = endWeek(s, pack).state;
  return s;
}

const ids = (s: GameState) => exerciseStatuses(s, content).map((x) => x.id);

describe('exercises', () => {
  it('are offered by level', () => {
    expect(ids(newGame(content, 'kick_off_call', 1)).sort()).toEqual([
      'config_assurance_review',
      'delivery_status_check',
    ]);
    expect(ids(newGame(content, 'tabletop_drill', 1))).toContain('access_spot_check');
    expect(ids(newGame(content, 'tabletop_drill', 1))).not.toContain('threat_briefing');
    expect(ids(newGame(content, 'first_enterprise_client', 1)).sort()).toEqual([
      'access_spot_check',
      'config_assurance_review',
      'delivery_status_check',
      'hint_second_opinion',
      'threat_briefing',
    ]);
  });

  it('spend hours this week, store a report and run once per run', () => {
    const s = newGame(content, 'first_enterprise_client', 1);
    const before = hoursLeft(s);
    const after = must(runExercise(s, content, 'config_assurance_review'));
    expect(hoursLeft(after)).toBe(before - 6);
    const report = after.exercises![0]!;
    expect(report.week).toBe(1);
    expect(report.findings.some((f) => f.text.includes('Admin access path is Open'))).toBe(true);
    expect(after.log.at(-1)!.kind).toBe('exercise');
    const again = runExercise(after, content, 'config_assurance_review');
    expect(again.ok).toBe(false);
    expect(runExercise(play(after, 1), content, 'config_assurance_review').ok).toBe(false);
  });

  it('need enough hours left', () => {
    const s = produce(newGame(content, 'first_enterprise_client', 1), (d) => {
      d.hoursSpent = d.capacityHours - d.toilHours - 5;
    });
    expect(runExercise(s, content, 'config_assurance_review').ok).toBe(false);
    expect(runExercise(s, content, 'access_spot_check').ok).toBe(true);
  });

  it('never shift the dice', () => {
    const pack = cloneContent();
    const s = newGame(pack, 'first_enterprise_client', 42);
    const ran = must(runExercise(s, pack, 'access_spot_check'));
    expect(ran.rngState).toBe(s.rngState);
    const a = play(s, 8, pack);
    const b = play(ran, 8, pack);
    expect(b.incidents.map((i) => i.threatId)).toEqual(a.incidents.map((i) => i.threatId));
  });

  it('explain why at low levels and only name the problem higher up', () => {
    const low = must(
      runExercise(newGame(content, 'tabletop_drill', 1), content, 'access_spot_check'),
    );
    expect(low.exercises![0]!.findings.length).toBeGreaterThan(0);
    expect(low.exercises![0]!.findings.every((f) => f.why)).toBe(true);
    const high = must(
      runExercise(newGame(content, 'platform_growth', 1), content, 'access_spot_check'),
    );
    expect(high.exercises![0]!.findings.length).toBeGreaterThan(0);
    expect(high.exercises![0]!.findings.every((f) => !f.why)).toBe(true);
  });

  it('give a second opinion on a hint, saying when it is wrong', () => {
    const s = produce(newGame(content, 'platform_growth', 1), (d) => {
      d.hints = [{ hintId: 'wrong_pen_test', week: 1, from: 'X', wrong: true, reasoned: false }];
    });
    expect(runExercise(s, content, 'hint_second_opinion').ok).toBe(false);
    const r = must(runExercise(s, content, 'hint_second_opinion', { hintId: 'wrong_pen_test' }));
    const f = r.exercises![0]!.findings[0]!;
    expect(f.text).toContain("Don't follow");
    expect(f.why).toBe(content.hints.wrong_pen_test!.why_wrong);
  });

  it('check delivery once per assessment, after it is announced', () => {
    let s = newGame(content, 'first_enterprise_client', 1);
    expect(runExercise(s, content, 'delivery_status_check').ok).toBe(false);
    s = must(setProcessCadence(s, content, 'patching', 'monthly'));
    s = play(s, 5);
    const r = must(runExercise(s, content, 'delivery_status_check'));
    const texts = r.exercises![0]!.findings.map((f) => f.text);
    expect(r.exercises![0]!.auditId).toBe('kestrel_certification');
    expect(texts.some((t) => t.startsWith('User access review: no record for weeks 1–4'))).toBe(
      true,
    );
    expect(texts.some((t) => t.startsWith('Patching'))).toBe(false);
    expect(runExercise(r, content, 'delivery_status_check').ok).toBe(false);
  });

  it('band odds without giving the number', () => {
    expect(oddsBand(0.01)).toBe('low');
    expect(oddsBand(0.05)).toBe('medium');
    expect(oddsBand(0.2)).toBe('high');
  });

  it('brief on the most likely attacks', () => {
    const pack = cloneContent();
    const r = must(
      runExercise(newGame(pack, 'first_enterprise_client', 1), pack, 'threat_briefing'),
    );
    const f = r.exercises![0]!.findings;
    expect(f.length).toBe(3);
    expect(f.every((x) => /: (low|medium|high) chance each week\.$/.test(x.text))).toBe(true);
  });
});
