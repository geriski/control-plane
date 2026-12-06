/** Validates every file in /content. Exits 1 with readable errors on failure. */
import { join } from 'node:path';
import { loadContent } from '../src/content/loader.ts';
import { readContentDir } from './read-content.ts';

const root = join(import.meta.dirname, '..', 'content');
const files = readContentDir(root);
const result = loadContent(files);
if (!result.ok) {
  console.error(
    `Content validation failed (${result.errors.length} error${result.errors.length === 1 ? '' : 's'}):\n`,
  );
  for (const e of result.errors) console.error(`  ✗ ${e}`);
  process.exit(1);
}
const p = result.pack;
const counts = Object.entries(p).map(([k, v]) => `${Object.keys(v).length} ${k}`);
console.log(`Content OK: ${files.length} files (${counts.join(', ')}).`);
