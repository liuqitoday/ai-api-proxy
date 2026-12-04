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

## Batch 1 — Canonical route registry + protocol module (commit `refactor(protocol)`)

Delivered:

- `lib/protocol/index.js` is the only place that knows the served routes. Each
   entry: `route`, `label`, `protocol`, `cardClass`, `errorBody`, `assembleStream`,
   `parseStreamChunks`. `getRoute`, `selectRoutes`, `shortLabel`,
   `errorBodyForRoute` replace the ad-hoc lookups.
- `lib/sse.js` → `lib/protocol/sse.js`, exports renamed to their semantic names
   (`assembleAnthropicMessageStream`, `assembleChatCompletionStream`,
   `assembleResponsesStream`, `extractTokenUsage`). The internal helpers
   (`tryParseJson`, `tryParseStreamLine`) stay private.
- Deleted from `lib/app.js`: the hard-coded route table and `protocolErrorBody`.
- Deleted from `lib/proxy.js`: the two `if/else` dispatch chains
   (`getStreamChunkParser`, `getStreamAssembler`); the middleware now reads the
   registry entry once.
- `test/protocol.test.js` locks the registry contract; `test/sse.test.js`
   imports the canonical module.
- `npm run check` covers the new files.

Effects: adding or removing a route is one registry entry. The dashboard still
has its own copy of route labels/classes — batch 6 removes that.

## Batch 2 — Proxy pipeline split (commit `refactor(proxy)`)

Delivered:

- `lib/proxy/` is now five deep modules plus one adapter:
  - `upstream.js` — `request()`: one upstream exchange (timeout, abort
    propagation, bounded capture, protocol assembly, usage extraction).
  - `bodies.js` — `truncateBody`, `createCapture`, `assembleResponseBody`: the
    single definition of "bounded capture" and "truncated".
  - `headers.js` — `buildUpstreamHeaders`, `buildReplayHeaders`,
    `maskAuthHeaders`, `shouldForwardResponseHeader`, `trimTrailingSlash`.
  - `records.js` — the stored record shape and its transitions
    (`start`, `completeWithResult`, `completeWithFailure`, `recordRejected`,
    `recordReplay`, later `recordFailedReplay`). Nothing else writes to the store.
  - `replay.js` — the replay use case, reusing upstream + records + headers.
  - `middleware.js` — Express adapter (status/header teeing, backpressure, live
    chunk broadcast, error mapping).
- Deleted `lib/proxy.js` (450 lines) and its two export surfaces.
- Deleted the hand-written replay path in `lib/app.js` (perform request → build
   record → broadcast → respond, ~90 lines) and the duplicated upstream fetch
   chain, header build, body truncation, summarising, and error-record mapping.
- `lib/app.js` replay handler is now validation + one `replay.run()` call.
- Body-parse rejections go through `records.recordRejected` instead of a
   hand-built record literal in `lib/app.js`.
- `npm run check` replaced the manually maintained `node --check …` list with
   `scripts/check-syntax.js` (walks the tree, 26 files today).

Behaviour verified unchanged by the existing 58 tests, including replay header
reuse, masked credentials, mid-stream error preservation, capture bounds,
timeouts, and rejected-request records.

Effects: the record lifecycle has one owner; adding a statistic to a record is a
change in `records.js` plus `serializers` (batch 3), not in two request paths.

## Batch 3 — HTTP layer + composition root + config schema (commit `refactor(http)`)

Delivered:

- `lib/app.js` went from 468 lines / 7 mixed responsibilities to a ~140-line
  composition root: it validates the bind configuration, builds the store, the
  logger, the WebSocket hub, then mounts the HTTP layers. No route semantics,
  record shape, logging policy or access policy live in it any more.
- `lib/http/` — the transport layer:
  - `security.js`: loopback detection, Host-header check, same-origin WebSocket
    check, constant-time token comparison, security headers, management guard,
    proxy access guard, remote-binding assertion. One definition of "local".
  - `websocket.js`: the hub (admission, slow-client eviction, fan-out, close).
  - `serializers.js`: `toSummary` / `toDetail` / `parseLimit` — pure projections
    over stored records. The old detail handler mutated its projection copy and
    invented `*Preview` flags; projections now have one definition and leave
    stored records untouched.
  - `management.js`: the `/__api` router (config, requests, stats, replay).
  - `errors.js`: the body-parse rejection middleware (record + protocol-shaped
    answer), moved out of the app factory.
- `lib/log.js`: the async, size-rotated file logger. `log.flush()` replaces the
  `logQueue` promise hand-off into `close()`.
- `lib/config-schema.json` + rewritten `lib/config.js`: defaults, bounds,
  secret flags, restart requirements, legacy aliases and public/secret
  projection are derived from the schema (one type-driven validator table).
  `GET /__api/config` now also returns `schema` and `restartFields` so the
  dashboard can stop hard-coding defaults and restart warnings (consumed in
  batch 6).
- The historical `config.openai.json` resolution is kept as an explicit,
  injectable and tested rule (`getConfigPath(root)`), so existing installations
  keep working without a second configuration implementation.
- `test/serializers.test.js`, config schema tests, and an end-to-end config API
  test (secret masking, schema exposure, ring-buffer resize on save).

Effects: `/__api/requests/:id` no longer mutates records; config defaults exist
once; adding a config field is a schema entry plus no TS/UI edits (once batch 6
renders the form from the schema).

## Batch 4 — Legacy entries as compatibility modes (commit `refactor(entries)`)

Delivered:

- `lib/bootstrap.js`: `startServer()` owns the process lifecycle (listen,
  start-up banner, signal handling, graceful close). `server.js` is 6 lines.
- `PROFILES` in `lib/app.js`: each documented entry point is now a *capability
  profile* of the one application:
  - `full` — all routes, dashboard, WebSocket, management API (server.js);
  - `anthropic` — `/v1/messages` only, no dashboard;
  - `openai` — `/v1/responses` + `/v1/chat/completions`, no dashboard;
  - `raw` — all routes, no dashboard, upstream bytes logged raw and mirrored to
    stdout (the historical raw-entry log format).
- `server-anthropic.js` 190 → 14 lines, `server-openai.js` 499 → 14,
  `server-raw.js` 284 → 16. Deleted all three private copies of the fetch loop,
  the SSE assemblers, the header builder, the sync `appendFileSync` logger, and
  the duplicated `loadConfig`.
- `lib/proxy/upstream.js` now returns the bounded `raw` text as well as the
  assembled body, so the raw log profile needs no second read of the stream.
- `lib/proxy/middleware.js` accepts `logRaw`, so the logging *format* is a
  configuration, not a second implementation.
- `server.js` shares the same bootstrap as the launchers (one shutdown path).
- Side fix: `res.sendFile` now receives `{ root }`, so a checkout inside a
  dot-prefixed directory (worktrees) can serve the dashboard. The previous
  absolute-path call failed with an opaque 404 there.
- New `test/profiles.test.js` locks route subsets, dashboard/management
  absence, and the raw logging profile. All four entries smoke-tested live.

Behaviour preserved: `npm run start:*` still works, prints a banner, and logs
the same kind of content; the difference is that they now share the runtime the
product uses (cost, records, abort/timeout handling) instead of a parallel one.

Deleted net: ~1,000 lines of duplicate engine code.

## Batch 5 — Dashboard assets (commit `refactor(dashboard-assets)`)

Delivered:

- `public/dashboard.html`: 1,594 lines of markup + inline CSS + inline JS →
   137 lines of markup only.
- `public/dashboard/dashboard.css`: the design system, extracted unchanged.
- `public/dashboard/main.js`: the dashboard controller, extracted as an ES
   module (`<script type="module">`), so it is a real file that `node --check`
   covers and that a later batch can split further.
- The CSP still allowed inline styles at this point because the templates
   emitted `style=""` attributes; batch 9 removed them and tightened the policy.
- New `test/dashboard-assets.test.js`: asserts the page has no inline
   style/script, that every `/assets/…` reference exists on disk, that each asset
   is actually served, and that `express.static` cannot be escaped (`../`, `//`).

No visual or behavioural change: the same markup, same CSS text, same script
text, now served as three files.

## Batch 6 — Dashboard modules + schema-driven UI (commit `refactor(dashboard-modules)`)

Delivered:

- `public/dashboard/lib/` replaces the single 864-line controller with focused
  ES modules, all with one-way imports (no cycles):
  - `state.js` (the one mutable client store, including the selected detail
    record that used to live as a hidden module-level variable),
  - `dom.js`, `toast.js`, `format.js`, `api.js`,
  - `routes.js` (route identity from `GET /__api/routes`), `filters.js`,
  - `cards.js`, `detail.js`, `stream.js`, `stats.js`,
  - `filter-bar.js`, `settings.js`, `actions.js`, `ws.js`.
- `main.js` is now a composition root: DOMContentLoaded wiring, event
  delegation and WebSocket message dispatch.
- Route knowledge removed from the frontend: the filter chips are generated from
  the server's protocol registry (`GET /__api/routes`), card colours and short
  labels come from the same catalog. `test/dashboard-modules.test.js` fails if a
  route path is hard-coded in any dashboard module.
- Settings form generated from `GET /__api/config`'s `schema`: labels, types,
  defaults, min/max, secret handling and restart requirements all come from
  `lib/config-schema.json`. Adding a config field now needs no frontend edit.
- Restart warning now lists the changed restart-only fields instead of
  hard-coding `port`/`bodyLimit`; fixed a bug where a config key missing from
  the payload was treated as a `true` checkbox.
- Fixed a filter-bar bug: selecting a status chip deactivated the route chip
  visually while the route filter remained active (chips are now grouped by
  `data-filter`).
- Added an inline SVG favicon (data URI) so the dashboard makes no 404 request.
- Verified in headless Chrome (CDP): initial render, 2 seeded cards, single-click
  expand, double-click detail, route/status filtering, settings open, restart
  warning, save round-trip (server config updated, secret retained), tab switch,
  WebSocket "live", computed styles applied — zero console errors.
- New `test/dashboard-modules.test.js`: imports resolve inside the dashboard
  tree, no cycles, no hard-coded route paths, catalog served matches the registry.

Deleted: the 864-line inline controller and the hand-written 15-field settings
form + 4 hard-coded route chips.

## Batch 7 — Enforceable architecture, CI, docs sync (commit `chore(architecture)`)

Delivered:

- `scripts/check-architecture.js` — dependency-free static analyzer over the
  CommonJS graph, checking:
  1. layer direction (`kernel ← proxy ← http ← app ← boot ← entry`);
  2. framework boundaries: `express` only in `http`/`app`, `ws` only in
     `http`, node `http` only in `app`;
  3. route ownership: route paths may appear only in `lib/protocol/index.js`;
  4. dependency cycles;
  5. reachability: every `lib/**` module must be reachable from an entry point.
- `test/architecture.test.js`: the real tree passes, plus synthetic negative
  cases for upward imports, framework leakage, route literals, cycles and dead
  modules (so the checker itself is tested, not just trusted).
- Named route groups moved into the registry (`routesInGroup('anthropic')`…),
  removing the last route path literals from `lib/app.js` profiles, which lets
  the checker enforce single ownership of route paths.
- `scripts/run-tests.js`: portable, explicit test file list (no reliance on
  shell globbing or directory support of `node --test`), scoping the suite to
  `test/` so nested worktrees are never scanned.
- `.github/workflows/ci.yml`: Node 18/20/22, `npm ci`, `npm run check`,
  `npm test`.
- Export-surface trim: removed `CONFIG_PATH`, `getConfigPath`, `selectRoutes`,
  `ROUTE_GROUPS`, `MASKED_HEADER_VALUE`, `HOP_BY_HOP_HEADERS`,
  `DEFAULT_TIMEOUT_MS`, `announceDefault`, `safeTokenEqual`,
  `DETAIL_BODY_LIMIT_BYTES` from public exports (no callers existed), and the
  matching dead function `selectRoutes`.
- Deleted the stale `config.anthropic.json.example` (no code ever read it).
  `config.openai.json.example` is kept because that file is still a supported
  alternate configuration source.
- README fully resynced: structure, entry-point semantics, `/__api/routes`,
  config schema SSOT, `config.openai.json` removal, limitations, roadmap, tests.
- `package.json`: `npm run check` = syntax + architecture.

## Batch 8 — Independent review hardening (commit `fix(review)`)

Findings fixed after reviewing the whole branch against `main`:

- **Failed replays lost their request.** The replay error path used the generic
  "rejected request" record (no body, no model, empty preview). Added
  `records.recordFailedReplay`, which keeps body/model/headers/previews and the
  `replayed` flag; covered by a new end-to-end test.
- **Request capture ignored `maxCaptureBytes`.** `records.start`/`recordReplay`
  used the module default; the live path and replay now pass the configured
  bound. Covered by a new middleware test.
- **Config compatibility restored.** Removing the historical
  `config.openai.json` resolution was a breaking migration. It is now an
  explicit, injectable, tested rule again (`getConfigPath(root)`), documented in
  the README, with the example file restored. Breaking changes are left to
  product decisions, not refactors.
- **Alias precedence made deterministic.** An explicit `apiBase` always wins over
  the legacy `upstream` alias, independent of key order.
- **Proxy-only profiles expose no WebSocket surface** (hub is only created for
  the dashboard profile).
- **Raw log echo writes bytes, not extra blank lines**; stdout mirroring now
  matches the file line exactly.
- **Shallow helper removed:** `records.publish` wrapped one log call and one
  broadcast without owning either; call sites do both after the transition.
- **Internal export surface trimmed again** and dead `store.getAll` removed.
- **Schema validation made robust** for integer fields without bounds; config
  schema now also carries UI labels and `allowEmpty` flags, so the dashboard
  form has no field knowledge of its own.
- CI triggers on all branches.

Verification after hardening: `npm run check` clean (56 files, 24 modules),
`npm test` 92 tests passing, dashboard re-exercised in headless Chrome with zero
console errors.

## Batch 9 — Design system and strict CSP (commit `refactor(design-system)`)

Delivered:

- All 23 inline `style=` attributes are gone from the dashboard markup and
  module templates. Styling is expressed by named utilities in
  `dashboard.css` (`text-accent`, `text-muted-small`, `stat-value-sm`,
  `error-rate-danger`, `is-hidden`, `stream-empty`, …).
- Visibility (`detailContent`, restart banner, detail errors) is a class
  (`is-hidden` + `setVisible`) instead of `element.style.display`.
- Bar-chart geometry is still dynamic; it is applied through CSSOM
  (`fill.style.width`), which works under a strict CSP and keeps CSS in the
  stylesheet. Stats charts are now built with DOM nodes instead of HTML strings.
- Added real status semantics (`status-2xx`, `status-4xx/error`) that the detail
  panel already referenced but no stylesheet defined.
- Removed the never-shown replay "Sending…" spinner markup and its CSS.
- `Content-Security-Policy` is now `style-src 'self'; script-src 'self'` — no
  `unsafe-inline` for either.
- `test/dashboard-assets.test.js` fails if markup or a dashboard module emits a
  `style=` attribute, or if the CSP reintroduces `unsafe-inline`.
- Verified under the strict CSP in headless Chrome: computed styles, bar widths,
  charts, settings, filters, detail, tabs and WebSocket all behave; zero console
  or CSP violations (the only `style` attributes in the live DOM are the two
  chart widths set via CSSOM).

## Batch 10 — Second review pass (commit `fix(review-2)`)

Findings fixed:

- **CI Node 18 red.** Dashboard `.js` files are ES modules without a local
  `package.json`, so `node --check <file>` parsed them as CommonJS on Node 18
  and failed. `scripts/check-syntax.js` now feeds files under
  `public/dashboard/` through `node --input-type=module --check` (stdin), which
  works on Node 18.20.8 and on current Node; verified by running the full
  `npm run check` and `npm test` under Node 18.20.8.
- **Raw stdout mirroring was gated by file logging.** `createFileLogger.log`
  returned early when `enableFileLogging` was false, so `start:raw` lost its
  stdout stream. Echoing is now independent of the file sink; covered by a test
  that disables file logging.
- **Config edge cases** now match the pre-refactor loader:
  empty/`null` legacy `upstream` aliases are ignored, and prototype keys
  (`constructor`, `toString`) are rejected as unknown fields instead of being
  looked up through the prototype chain (`Object.hasOwn`). Both are tested.
- **Weak tests strengthened:**
  - asset traversal is exercised with raw `http.request` paths (fetch normalizes
    `..` before sending), including an encoded variant;
  - the raw log profile is asserted to log the exact upstream text while the
    default profile logs the assembled object;
  - client disconnect now has a regression test (upstream aborted, record 502,
    `pendingRequests` drains).
- **Node 18 test latency** (~5s per app test, 47s total) came from idle
  keep-alive sockets in test upstreams; test teardown now calls
  `closeAllConnections`. Full suite on Node 18: 7.5s.
- Empty non-stream upstream bodies are still recorded as `''` (the historical
  representation) instead of `null`; locked with a test.
- Dead imports removed (`getRoute` in middleware, `express` in errors,
  `DEFAULT_MAX_CAPTURE_BYTES` in records, `serializedSize` in serializers,
  `escapeHtml` in dashboard stats).
- Docs corrected: protocol module paths, registry field names in ADR-002, and
  stale status/rule references.

## Batch 11 — Final reviewer follow-up (commit `fix(review-3)`)

All remaining findings addressed:

- **No formatting work without a sink.** `createFileLogger.log` now returns
  before pretty-printing the body when neither file logging nor stdout will
  consume it. Locked by a test that passes a circular body to a disabled logger
  (it would throw if serialized).
- **Proxy-only profiles skip live-stream parsing.** `createApp` now passes
  `null` instead of a truthy no-op `broadcast`, so the middleware's existing
  `!broadcast` guard skips SSE chunk parsing on `/__api`-less profiles; the
  rejection middleware guards its push as well.
- **Defaults derive from the schema.** The duplicate `maxCaptureBytes`,
  `maxLogFileBytes` and `timeoutMs` literals in `lib/log.js`,
  `lib/proxy/bodies.js` and `lib/proxy/upstream.js` now read
  `lib/config-schema.json`.
- **Management projection shape restored/completed.** `_hasDetail` is back on
  list summaries; capture-truncated bodies expose a preview without the extra
  `*DetailTruncated` flag (only the detail-size projection sets it); rejected
  and failed-replay records again omit `responseBodyTruncated`. Locked by
  serializer and end-to-end shape assertions.
- **Architecture checks extended** to the documented invariants: direct
  `store.add/complete` outside `lib/proxy/records.js`, local-request detection
  outside `lib/http/security.js`, and entry points importing anything beyond
  `bootstrap`/`config`/`app` or any package. Route-literal detection now covers
  any `/vN/` path. Docs state the static-check limits.
- **Dashboard WebSocket label fixed.** It updated the first `span` (the dot)
  instead of the label; the label now has `.ws-label` and the UI reports
  `live`/`offline` correctly (verified in headless Chrome).
- **Launcher drift documented** in README and `BACKLOG [?] C`: shared config
  resolution, unified defaults (port 3000, `proxy.log`), raw-only byte logging.
- **Documentation corrections:** SSE is imported directly (not re-exported),
  ADR-004 uses the real record transition names, ADR-007 no longer claims the
  store was corrupted, enforcement text matches the checker.
- **New tests:** upstream→client status/header forwarding, config file
  merge/atomic write/`0600` mode, WebSocket admission (origin/host/path),
  logger rotation and disabled-sink behaviour, rejected-record shape.

## Final verification

| Check | Result |
| --- | --- |
| `npm run check` | 59 files syntax-clean; architecture ok (24 modules, no cycles, no dead modules) |
| `npm test` | 115 tests, 115 pass, 0 fail, 0 skipped (Node 18.20.8 and Node 26), including two browser tests; 8 consecutive runs green |
| Entry points | `server.js`, `start:anthropic`, `start:openai`, `start:raw` smoke-started and shut down cleanly |
| Dashboard (headless Chrome/CDP, strict CSP) | now automated in `test/dashboard-e2e.test.js`: 4 route chips, seeded cards with route label/preview, expand/detail/filter/status/tab/settings, charts and CSSOM bar widths, WebSocket `live`, zero console or CSP errors |
| Config round-trip | PUT config updates runtime + store size, secret kept when blank, restart warning lists only changed restart fields, `schema` served to the UI |
| Data compatibility | record store, replay headers (success and failure), protocol error shapes, SSE assembly, capture bounds all covered by assertions, including tests carried over unchanged from `main` |
| Configuration compatibility | `upstream` alias and the `config.openai.json` resolution are kept and tested |

## Batch 12 — Record shape declared once (commit `refactor(records-shape)`)

Finding from a fresh entropy scan: the stored record shape was written out four
times (`start`, `recordRejected`, `recordReplay`, `recordFailedReplay`), so
adding a field meant four edits — a Locality-of-Change violation.

Delivered:

- `baseRecord()` in `lib/proxy/records.js` declares the shape once; each
  transition states only what differs (body, response, status, error, replay
  flag). Net −40 lines, same behaviour.
- Fixed a shape deviation introduced in batch 2: pending records no longer
  carry `responseBodyTruncated: false`. The field exists only once a response
  exists, matching the historical record shape (`b60c6cd`), so consumers can
  distinguish "no response yet" from "response captured completely".
- New `test/records.test.js` (7 tests) asserts the exact field set of every
  transition, the capture bound on all three body-carrying transitions, and the
  aggregation counters. A future field added in one place but forgotten in
  another now fails a test.

## Batch 13 — Dashboard browser regression test (commit `test(dashboard-e2e)`)

Backlog item P2, closed without a new dependency:

- `test/dashboard-e2e.test.js` drives a real headless Chrome/Chromium over the
  DevTools protocol using the `ws` package the project already ships. It seeds
  two requests through the proxy, opens the dashboard, and asserts the
  documented behaviour: route chips rendered from the server catalog in registry
  order, newest-first cards with catalog labels and previews, applied stylesheet,
  `live` WebSocket status, single-click expand, double-click detail, route and
  status filters staying independent, the 15-field schema-generated settings
  form, the restart warning, stats charts with CSSOM bar widths, and zero
  console errors or exceptions.
- Environment handling is explicit: `CHROME_PATH` prefers a specific binary,
  `DASHBOARD_E2E=off` skips the test, and a missing or unlaunchable browser
  skips with the reason instead of failing (that is an environment limit, not a
  product regression).
- Verified: passes on Node 18.20.8 and Node 26 (2.6s); fails when a route chip is
  removed from the catalog rendering; stable across three consecutive runs;
  reports `skipped 1` under `DASHBOARD_E2E=off`.
- README and `BACKLOG.md` updated (the P2 item is closed).

## Batch 14 — Client retention follows the server bound (commit `fix(dashboard-retention)`)

Finding from a fresh entropy scan: the dashboard capped its live record list at
a hard-coded `500`, duplicating the server-owned `ringBufferSize`. Fixing it
exposed a real pre-existing defect.

Delivered:

- `requestCap()` in `public/dashboard/lib/state.js` reads `ringBufferSize` from
  the config the server already serves; the constant is only a fallback for when
  `/__api/config` failed.
- **Fixed: stale cards were never pruned.** `state.requests` was capped, but the
  card DOM was not reconciled with it, so a card whose record had been evicted
  stayed visible and clickable and the DOM grew with every push over a long
  session. `replaceCard()` now prunes cards that are no longer retained (or no
  longer match the filter) and restores the empty state when the list empties.
- New browser test `the dashboard keeps at most the server ring buffer size`
  (ringBufferSize 3, five requests) proves both guards: removing the prune or
  reverting to the hard-coded cap each fails it.
- Harness hardening after the first version proved flaky under parallel test
  files: the browser launches at `about:blank` and navigates explicitly, every
  DevTools call and socket open is bounded, a closed browser is waited out so a
  later launch cannot attach to it, and fixed sleeps were replaced with polls
  for definite events (detail metadata loaded, newest push rendered).
- Verified: 8 consecutive full-suite runs green (115 tests) on Node 26, 2 runs
  green on Node 18.20.8; both browser tests together take ~6s.

## Integration

The batches were developed in an isolated git worktree
(`.worktrees/arch`, branch `refactor/architecture-convergence`) so the main
checkout stayed untouched until each batch had passed `npm run check` and
`npm test`. The branch was fast-forwarded into `main` after an independent
review; the worktree and the merged branch were then removed, so the final state
is plain `main` history with one commit per batch.

## Backlog and open questions

See `BACKLOG.md` for the open, ranked work and the items that need a product
decision before any further change.
