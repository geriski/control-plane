import { describe, expect, it } from 'vitest';
import { testContent } from '../testing/content.ts';
import { doNothing, playGame } from '../testing/strategies.ts';

/** Text the player reads should never show template tokens or drafting notes. */
describe('no visible placeholders', () => {
  const content = testContent();
  const TOKEN = /\{[a-z_]+\}/;

  it('requirement documents have no drafting notes or unfilled tokens', () => {
    for (const [id, text] of Object.entries(content.docs)) {
      expect(text, id).not.toMatch(/placeholder|to be replaced|TODO|TBD/i);
      expect(text, id).not.toMatch(TOKEN);
    }
  });

  it('events only name clients that are in the scenario they can arrive in', () => {
    const everyClient = new Map<string, string>();
    for (const s of Object.values(content.scenarios))
      for (const c of s.clients) everyClient.set(c.id, c.name.split(' ')[0]!);
    for (const s of Object.values(content.scenarios)) {
      const here = new Set(s.clients.map((c) => c.id));
      const absent = [...everyClient].filter(([id]) => !here.has(id)).map(([, word]) => word);
      for (const eid of s.events) {
        const text = JSON.stringify(content.events[eid]);
        for (const word of absent)
          expect(text.includes(word), `${s.id}: event ${eid} names ${word}`).toBe(false);
      }
    }
  });

  it('generated logs, reports and post-mortems fill every token', () => {
    for (const id of Object.keys(content.scenarios))
      for (const seed of [1, 2, 3]) {
        const { state } = playGame(content, id, seed, doNothing);
        const text = JSON.stringify(state);
        expect(text.match(TOKEN)?.[0], `${id} seed ${seed}`).toBeUndefined();
      }
  });
});
