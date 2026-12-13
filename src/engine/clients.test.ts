/**
 * Several clients at once (level 5): contract obligations, incidents that hit
 * the client whose data it was, and clients who give notice.
 */
import { describe, expect, it } from 'vitest';
import { produce } from 'immer';
import { calmContent } from '../testing/content.ts';
import { must } from '../testing/helpers.ts';
import {
  incidentTrust,
  isMultiClient,
  LEAVE_TRUST,
  NOTICE_WEEKS,
  obligationRegister,
  obligationStatus,
  unreviewedClients,
} from './clients.ts';
import { runExercise } from './exercises.ts';
import { setProcessCadence } from './processes.ts';
import { monthlyRevenue } from './costs.ts';
import { respondToEvent } from './events.ts';
import { endWeek, newGame } from './week.ts';
import type { GameState } from './state.ts';

const content = calmContent();
const SECOND = 'second_client';

const week = (s: GameState) => endWeek(s, content).state;

describe('several clients', () => {
  it('is only on for scenarios with more than one client', () => {
    expect(isMultiClient(content, SECOND)).toBe(true);
    expect(isMultiClient(content, 'first_enterprise_client')).toBe(false);
  });

  it('charges trust each week an obligation is broken, from its start week', () => {
    let s = newGame(content, SECOND, 1);
    const status = obligationStatus(s, content);
    expect(status.find((o) => o.id === 'logs_90')!).toMatchObject({ holds: false, active: true });
    expect(status.find((o) => o.id === 'uk_only')!).toMatchObject({ holds: false, active: false });
    const k0 = s.clients.kestrel!.trust;
    const h0 = s.clients.hollin!.trust;
    s = week(s);
    expect(s.clients.kestrel!.trust).toBe(k0 - 3);
    expect(s.clients.hollin!.trust).toBe(h0);
    s = week(week(s)); // end of week 3: patient data still in EU West
    expect(s.clients.hollin!.trust).toBe(h0 - 3);
    // Hollin only writes in once it has gone on for NOTICE_WEEKS.
    expect(s.log.some((e) => e.kind === 'obligation' && /Patient data/.test(e.text))).toBe(false);
    s = week(s);
    expect(s.clients.hollin!.trust).toBe(h0 - 9); // backups_35 starts in week 4 too
    expect(
      s.log.some((e) => e.kind === 'obligation' && /Patient data only in the UK/.test(e.text)),
    ).toBe(true);
  });

  it("lets one client see another client's data, and the other client notices", () => {
    let s = newGame(content, SECOND, 1);
    s = week(week(s));
    s = must(respondToEvent(s, content, 'kestrel_reporting_access', 'grant'));
    const sep = obligationStatus(s, content).find((o) => o.id === 'separation')!;
    expect(sep.holds).toBe(false);
  });

  it('hits the client whose data leaked hardest, and the others a third as much', () => {
    const s = newGame(content, SECOND, 1);
    expect(incidentTrust(s, content, { main: -21 }, ['hollin-letters'])).toEqual({
      hollin: -21,
      kestrel: -7,
    });
    // Nothing client-tagged involved: the threat's own rule stands.
    expect(incidentTrust(s, content, { main: -21 }, ['web-assets'])).toEqual({ main: -21 });
    const single = newGame(content, 'first_enterprise_client', 1);
    expect(incidentTrust(single, content, { main: -20 }, ['customer-exports'])).toEqual({
      main: -20,
    });
  });

  it('lets a client give notice without ending the run', () => {
    let s = newGame(content, SECOND, 1);
    const before = monthlyRevenue(s);
    s = produce(s, (d) => {
      d.clients.hollin!.trust = LEAVE_TRUST;
    });
    s = week(s);
    expect(s.clients.hollin!.signed).toBe(false);
    expect(s.flags.left_hollin).toBe(true);
    expect(s.gameOver).toBeFalsy();
    expect(s.phase).toBe('playing');
    expect(monthlyRevenue(s)).toBe(before - 9000);
  });

  it('ends the run when every client has left', () => {
    let s = newGame(content, SECOND, 1);
    s = produce(s, (d) => {
      d.clients.hollin!.trust = 5;
      d.clients.kestrel!.trust = 5;
    });
    s = week(s);
    expect(s.gameOver?.reason).toBe('Every client has left.');
  });

  it('keeps the single-client rule elsewhere: losing the main client ends the game', () => {
    let s = newGame(content, 'first_enterprise_client', 1);
    s = produce(s, (d) => {
      d.clients.kestrel!.trust = 0;
    });
    s = week(s);
    expect(s.gameOver?.reason).toMatch(/lost all trust/);
  });
});

describe('the obligations register', () => {
  const register = (s: GameState) => obligationRegister(s, content);

  it('starts empty: obligations are found by a contract review, once per client', () => {
    let s = newGame(content, SECOND, 1);
    expect(register(s)).toEqual([]);
    expect(unreviewedClients(s, content)).toEqual(['kestrel', 'hollin']);
    s = must(runExercise(s, content, 'contract_review', { clientId: 'hollin' }));
    const report = s.exercises!.at(-1)!;
    expect(report.clientId).toBe('hollin');
    expect(report.findings.map((f) => f.text).join(' ')).toMatch(/Applies from week 3/);
    expect(report.findings.some((f) => /Clause 5.1/.test(f.text))).toBe(true);
    expect(register(s).map((o) => o.id)).toEqual(['uk_only', 'separation', 'backups_35']);
    expect(register(s).every((o) => o.how === 'review' && o.checkedWeek === 1)).toBe(true);
    expect(runExercise(s, content, 'contract_review', { clientId: 'hollin' }).ok).toBe(false);
    expect(unreviewedClients(s, content)).toEqual(['kestrel']);
  });

  it('shows the last check, not the live state', () => {
    let s = newGame(content, SECOND, 1);
    s = must(runExercise(s, content, 'contract_review', { clientId: 'kestrel' }));
    expect(register(s).find((o) => o.id === 'logs_90')!.held).toBe(false);
    s = produce(s, (d) => {
      d.resources.settings!.fields.log_retention = '90';
    });
    expect(register(s).find((o) => o.id === 'logs_90')).toMatchObject({ held: false, holds: true });
  });

  it('costs trust for an obligation nobody found, and the client complains after a while', () => {
    let s = newGame(content, SECOND, 1);
    const k0 = s.clients.kestrel!.trust;
    for (let i = 0; i < NOTICE_WEEKS; i++) s = week(s);
    expect(s.clients.kestrel!.trust).toBe(k0 - 3 * NOTICE_WEEKS);
    const found = register(s).find((o) => o.id === 'logs_90')!;
    expect(found).toMatchObject({ how: 'complaint', held: false });
    // Only the clause they complained about: the rest of the contract is still unread.
    expect(register(s).some((o) => o.id === 'encrypted')).toBe(false);
    expect(s.log.some((e) => e.kind === 'obligation' && /wrote in/.test(e.text))).toBe(true);
  });

  it('lists only known obligations in a delivery status check, and names unread contracts', () => {
    let s = newGame(content, SECOND, 1);
    while (s.week < 4) s = week(s);
    s = produce(s, (d) => {
      d.obligations = {};
      d.breaches = {};
    });
    s = must(runExercise(s, content, 'delivery_status_check'));
    const text = s
      .exercises!.at(-1)!
      .findings.map((f) => f.text)
      .join(' ');
    expect(text).not.toMatch(/90 days/);
    expect(text).toMatch(/Kestrel Freight's contract has not been reviewed/);
  });

  it('records an exception in the obligations review while a contract is unread', () => {
    let s = newGame(content, SECOND, 1);
    s = must(setProcessCadence(s, content, 'contract_obligations_review', 'monthly'));
    while (!s.evidence.some((e) => e.processId === 'contract_obligations_review')) s = week(s);
    const ev = s.evidence.find((e) => e.processId === 'contract_obligations_review')!;
    expect(ev.outcome).toBe('exception');
    expect(ev.details).toMatch(/no review of .*contract on file/);
  });
});
