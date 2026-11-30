# Refactor Progress

Living log for the architecture convergence effort. One section per batch.
Batches are merged as independent commits on `refactor/architecture-convergence`.

Working rules:

1. Every batch migrates all callers and deletes what it replaces in the same
   commit. No batch may leave two live implementations of one concept.
2. Every batch keeps `npm run check` and `npm test` green.
3. Deletion test for each abstraction: removing it must concentrate complexity,
   not spread it to callers.
4. Anything needing a product decision is logged in `BACKLOG.md` and skipped.

## Baselines

| Snapshot | Tests | Notes |
| --- | --- | --- |
| `b60c6cd` (main) | 54 passing | pre-refactor baseline |

## Batch 0 — Map, decisions, backlogs (commit `docs/architecture`)

Inventory of the codebase as found:

- Duplicated proxy engines: `server.js`→`lib/*` vs `server-anthropic.js`,
  `server-openai.js`, `server-raw.js` (three independent copies, no shared code).
- Duplicated SSE implementation: `lib/sse.js` vs copies in legacy entries
  (`assembleStreamToJSON`, `extractChatCompletionFromStream`,
  `extractResponseFromStream`, `splitSSEBlocks`, `tryParseJson`).
- Duplicated route knowledge: `ROUTE_CONFIGS` in `lib/app.js`, `if/else` chains
  in `lib/proxy.js`, hard-coded chips and `routeCardClass`/`shortRoute` in the
  dashboard.
- Replay path duplicated inside `lib/app.js` and `lib/proxy.js`.
- Record-shape mutations in `/__api/requests/:id` (`_hasDetail`,
  `requestBodyPreview`, `*DetailTruncated`) which write flags the dashboard
  reads but `app.js` itself never cleans up.
- Config defaults duplicated: `lib/config.js` `DEFAULTS` vs dashboard
  `fillSettingsForm`/`saveSettings` fallbacks.
- Legacy `config.openai.json` fallback in `getConfigPath` and in both legacy
  entries; `upstream` alias handled in three places.
- Dashboard: 1,594-line HTML with inline CSS (590 lines) and inline JS (860 lines),
  no lint, no tests, string-built HTML.
- Test tooling: `npm test` = `node --test`, which also scans nested worktrees
  (`.worktrees/` until batch 7 scopes it).

Delivered: `ARCHITECTURE.md`, `DECISIONS.md` (ADR-001…008), `BACKLOG.md`,
this file.

## Batch 1 — Canonical route registry + protocol module

(see below when closed)

## Batch 2 — Proxy pipeline split

## Batch 3 — HTTP layer + composition root + config schema

## Batch 4 — Legacy entries as compatibility modes

## Batch 5 — Dashboard assets

## Batch 6 — Dashboard modules

## Batch 7 — Enforceable architecture + docs

## Backlog and open questions

See `BACKLOG.md`.
