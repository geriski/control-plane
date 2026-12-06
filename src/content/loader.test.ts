import { describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { readContentDir } from '../../scripts/read-content.ts';
import { loadContent, type ContentFile } from './loader.ts';

const real = readContentDir(join(import.meta.dirname, '..', '..', 'content'));
const replace = (path: string, text: string): ContentFile[] =>
  real.map((f) => (f.path === path ? { path, text } : f));

describe('loadContent', () => {
  it('accepts the shipped content', () => {
    const r = loadContent(real);
    if (!r.ok) throw new Error(r.errors.join('\n'));
    expect(Object.keys(r.pack.scenarios).length).toBeGreaterThan(0);
  });

  it('names the file and field for schema errors', () => {
    const r = loadContent([
      ...real,
      { path: 'processes/broken.yaml', text: 'id: broken\nname: Broken\ndescription: x\ncadences: [weekly]\nmanual_hours: 1\n' },
    ]);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.some((e) => e.startsWith('content/processes/broken.yaml: cadences.0:'))).toBe(true);
  });

  it('reports YAML syntax errors', () => {
    const r = loadContent(replace('auditors/margaret.yaml', 'id: [unclosed'));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors[0]).toMatch(/content\/auditors\/margaret\.yaml: YAML syntax error/);
  });

  it('reports broken cross-references', () => {
    const scen = real.find((f) => f.path === 'scenarios/first_enterprise_client.yaml')!;
    const r = loadContent(replace(scen.path, scen.text.replace('  - welcome\n', '  - welcome\n  - no_such_event\n')));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors).toContain('content/scenarios/first_enterprise_client.yaml: events: unknown event "no_such_event"');
  });

  it('requires ids to match file names', () => {
    const r = loadContent([...real.filter((f) => f.path !== 'auditors/margaret.yaml'), { path: 'auditors/margaret.yaml', text: real.find((f) => f.path === 'auditors/margaret.yaml')!.text.replace('id: margaret', 'id: mags') }]);
    expect(r.ok).toBe(false);
  });

  it('rejects enum defaults that are not options', () => {
    const f = real.find((x) => x.path === 'resources/bucket.yaml')!;
    const r = loadContent(replace(f.path, f.text.replace('default: us-east', 'default: mars-north')));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.some((e) => e.includes('resources/bucket.yaml: fields.0') && e.includes('not an option'))).toBe(true);
  });
});
