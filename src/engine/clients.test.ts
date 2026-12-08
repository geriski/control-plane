/**
 * Several clients at once (level 5): contract obligations, incidents that hit
 * the client whose data it was, and clients who give notice.
 */
import { describe, expect, it } from 'vitest';
import { produce } from 'immer';
import { calmContent } from '../testing/content.ts';
import { must } from '../testing/helpers.ts';
import { incidentTrust, isMultiClient, LEAVE_TRUST, obligationStatus } from './clients.ts';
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
