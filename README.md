# Control Plane

A browser-based teaching game about running cloud infrastructure for a small software company, and
about why audits test whether controls _operated over time_. See [SPEC.md](SPEC.md) for the design
and [docs/decisions.md](docs/decisions.md) for decisions made during the build.

Stage 1 (ClickOps) is playable with **placeholder content**.

## Commands

```sh
npm install
npm run dev               # play at http://localhost:5173
npm test                  # engine and content tests
npm run lint              # eslint + prettier check
npm run typecheck
npm run validate-content  # validate /content; exits 1 with file + field on error
npm run balance -- 1000   # outcome distributions for scripted strategies
npm run build             # validate content, typecheck, build static site to dist/
```

Requires Node 23.6 or later (scripts use Node's built-in TypeScript support).

## Layout

- `content/`: all game data as YAML and markdown (resources, processes, threats, events, audits,
  hints, concepts, reference data,
  auditors, scenarios, levels, outside-world slots, docs). Validated by `src/content/schemas.ts`.
  Levels (`content/levels/`) form a shared ladder: a scenario sets `level: N` and gets everything
  unlocked at levels 1 to N, plus its own story. Difficulty is chosen by the player on the start
  screen (`src/engine/difficulty.ts`).
- `src/engine/`: pure, deterministic game engine. No React, DOM or randomness outside `rng.ts`.
- `src/store/`: Zustand store wrapping the engine, plus saves (autosave and JSON export/import).
- `src/ui/`: React screens.
- `scripts/`: content validation and the balance report.

## Deployment

Pushing to `main` runs `.github/workflows/deploy.yml`: lint, typecheck, tests, content validation
and build, then deploys `dist/` to GitHub Pages. Pull requests run the same checks without deploying.
One-time setup on GitHub: **Settings → Pages → Source: GitHub Actions**.

## Licence

Code: MIT (see [LICENSE](LICENSE)). Game content in `content/`: CC BY-SA 4.0 (see
[content/LICENSE](content/LICENSE)).
