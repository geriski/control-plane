/**
 * Browser entry for content: bundles every file under /content at build
 * time and validates it. Invalid content throws with readable errors.
 */
import { loadContent, type ContentFile } from './loader.ts';
import type { ContentPack } from './schemas.ts';

const raw = import.meta.glob('../../content/**/*.{yaml,yml,md}', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

const files: ContentFile[] = Object.entries(raw).map(([path, text]) => ({
  path: path.replace(/^\.\.\/\.\.\/content\//, ''),
  text,
}));

const result = loadContent(files);
if (!result.ok) {
  throw new Error(`Invalid game content:\n${result.errors.join('\n')}`);
}

export const content: ContentPack = result.pack;
