/**
 * Balance report: plays N seeded games per scripted strategy and prints
 * outcome distributions. Usage: npm run balance -- [games] [scenarioId]
 */
import { join } from 'node:path';
import { loadContent } from '../src/content/loader.ts';
import {
  doNothing,
  fixEverythingAtOnce,
  playGame,
  processesFirst,
  type Strategy,
} from '../src/testing/strategies.ts';
import { readContentDir } from './read-content.ts';

const games = Number(process.argv[2] ?? 1000);
const result = loadContent(readContentDir(join(import.meta.dirname, '..', 'content')));
if (!result.ok) {
  console.error(result.errors.join('\n'));
  process.exit(1);
}
const content = result.pack;
const scenarioIds = process.argv[3] ? [process.argv[3]] : Object.keys(content.scenarios);
const strategies: Record<string, Strategy> = {
  'do nothing': doNothing,
  'fix everything at once': fixEverythingAtOnce,
  'processes first': processesFirst,
};

const pct = (n: number) => `${((n / games) * 100).toFixed(1).padStart(5)}%`;
const money = (n: number) => `£${Math.round(n).toLocaleString('en-GB')}`;

for (const sid of scenarioIds) {
  console.log(`\n${content.scenarios[sid]!.name} (${games} games per strategy)`);
  console.log(
    'strategy                 clean  qualif adverse gameover  median cash  mean incidents',
  );
  for (const [name, strategy] of Object.entries(strategies)) {
    const tally = { unqualified: 0, qualified: 0, adverse: 0, over: 0 };
    const cash: number[] = [];
    let incidents = 0;
    for (let seed = 1; seed <= games; seed++) {
      const r = playGame(content, sid, seed, strategy);
      if (r.state.gameOver) tally.over++;
      else if (r.audit) tally[r.audit.opinion]++;
      cash.push(r.state.cash);
      incidents += r.state.incidents.length;
    }
    cash.sort((a, b) => a - b);
    console.log(
      `${name.padEnd(24)} ${pct(tally.unqualified)} ${pct(tally.qualified)} ${pct(tally.adverse)} ${pct(tally.over)}  ${money(cash[Math.floor(games / 2)]!).padStart(11)}  ${(incidents / games).toFixed(2).padStart(6)}`,
    );
  }
}
