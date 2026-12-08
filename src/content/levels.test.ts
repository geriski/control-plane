/**
 * The shared level ladder: scenarios get everything their level unlocks, and
 * nothing from a higher level unless they add it themselves.
 */
import { describe, expect, it } from 'vitest';
import { readContentDir } from '../../scripts/read-content.ts';
import { testContent } from '../testing/content.ts';
import { levelsUpTo, loadContent, type ContentFile } from './loader.ts';
import { join } from 'node:path';

const files = () => readContentDir(join(import.meta.dirname, '..', '..', 'content'));

const swap = (all: ContentFile[], path: string, edit: (t: string) => string) =>
  all.map((f) => (f.path === path ? { ...f, text: edit(f.text) } : f));

describe('levels', () => {
  const pack = testContent();

  it('runs 1, 2, 3… and unlocks each item once', () => {
    const nums = Object.values(pack.levels)
      .map((l) => l.number)
      .sort((a, b) => a - b);
    expect(nums).toEqual(nums.map((_, i) => i + 1));
  });

  it('maps the scenarios onto levels 1 to 4', () => {
    expect(pack.scenarios.kick_off_call!.level).toBe(1);
    expect(pack.scenarios.tabletop_drill!.level).toBe(2);
    expect(pack.scenarios.first_enterprise_client!.level).toBe(3);
    expect(pack.scenarios.platform_growth!.level).toBe(4);
  });

  it('gives a scenario everything its level unlocks, minus its excludes', () => {
    for (const s of Object.values(pack.scenarios)) {
      for (const l of levelsUpTo(pack, s.level)) {
        for (const r of l.unlocks.resources)
          if (!s.exclude.resources?.includes(r)) expect(s.catalogue).toContain(r);
        for (const p of l.unlocks.processes) expect(Object.keys(s.processes)).toContain(p);
        for (const t of l.unlocks.threats) expect(s.threats).toContain(t);
        for (const e of l.unlocks.events) expect(s.events).toContain(e);
      }
      for (const r of s.exclude.resources ?? []) expect(s.catalogue).not.toContain(r);
    }
  });

  it('never leaks items from a higher level into a lower scenario', () => {
    const kickoff = pack.scenarios.kick_off_call!;
    expect(kickoff.catalogue).toEqual(['bucket', 'database']);
    expect(kickoff.threats).toEqual(['public_bucket_scrape', 'credential_stuffing']);
    expect(kickoff.draws.filter((d) => d.outside_slot)).toEqual([]);
    expect(kickoff.events).not.toContain('runway_warning');
    const drill = pack.scenarios.tabletop_drill!;
    expect(drill.catalogue).not.toContain('function_app');
    expect(drill.draws.filter((d) => d.outside_slot).map((d) => d.id)).toEqual([
      'slot_a_event',
      'slot_a_week',
    ]);
    const fec = pack.scenarios.first_enterprise_client!;
    for (const higher of Object.values(pack.levels).filter((l) => l.number > fec.level)) {
      for (const r of higher.unlocks.resources) expect(fec.catalogue).not.toContain(r);
      for (const t of higher.unlocks.threats) expect(fec.threats).not.toContain(t);
    }
    // Outside-world options marked for a higher level are filtered out.
    const slotA = fec.draws.find((d) => d.id === 'slot_a_event')!;
    expect(slotA.options.map((o) => o.flag)).not.toContain('ev_kettlecrack');
    const platformA = pack.scenarios.platform_growth!.draws.find((d) => d.id === 'slot_a_event')!;
    expect(platformA.options.map((o) => o.flag)).toContain('ev_kettlecrack');
  });

  it('rejects a scenario whose length does not fit its level', () => {
    const r = loadContent(
      swap(files(), 'scenarios/kick_off_call.yaml', (t) => t.replace('weeks: 4', 'weeks: 12')),
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.join('\n')).toMatch(/level 1 runs 3–5 weeks, not 12/);
  });

  it('rejects an item unlocked at two levels', () => {
    const r = loadContent(
      swap(files(), 'levels/level_2.yaml', (t) =>
        t.replace('resources: [message_queue', 'resources: [bucket, message_queue'),
      ),
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.join('\n')).toMatch(/"bucket" is already unlocked at level 1/);
  });

  it('rejects excluding something the level does not unlock', () => {
    const r = loadContent(
      swap(files(), 'scenarios/kick_off_call.yaml', (t) =>
        t.replace('level: 1\n', 'level: 1\nexclude: { resources: [container_cluster] }\n'),
      ),
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.join('\n')).toMatch(/"container_cluster" is not unlocked at level 1/);
  });
});
