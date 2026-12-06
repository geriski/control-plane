import { join } from 'node:path';
import { readContentDir } from '../../scripts/read-content.ts';
import { loadContent } from '../content/loader.ts';
import type { ContentPack } from '../content/schemas.ts';

let cached: ContentPack | null = null;

/** The real content pack from /content, loaded from disk (tests only). */
export function testContent(): ContentPack {
  if (cached) return cached;
  const result = loadContent(readContentDir(join(import.meta.dirname, '..', '..', 'content')));
  if (!result.ok) throw new Error(result.errors.join('\n'));
  cached = result.pack;
  return cached;
}

/** A deep copy so tests can tweak content without affecting each other. */
export function cloneContent(): ContentPack {
  return structuredClone(testContent());
}

export const SCENARIO = 'first_enterprise_client';

/** Content with every threat switched off, for tests that aren't about threats. */
export function calmContent(): ContentPack {
  const c = cloneContent();
  for (const t of Object.values(c.threats)) t.weekly_chance = 0;
  return c;
}
