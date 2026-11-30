# Optimization Backlog

Ranked, with the reason it matters and the deletion test result. Completed
items are moved to `PROGRESS.md`.

Legend: **[P1]** highest complexity payoff, **[P2]** valuable, **[P3]** polish,
**[?]** needs a product decision before starting.

## Ready

### [P1] 1. Legacy entry points duplicate the proxy engine
`server-anthropic.js`, `server-openai.js`, `server-raw.js` each re-implement
fetch, timeout, SSE assembly, header building, and sync file logging.
*Deletion test:* deleting them removes ~1,000 lines and keeps one engine; the
only cost is that the documented `npm run start:*` commands must be re-pointed.
*Plan:* batch 4 — thin launchers over `createApp` with a route-subset option.

### [P1] 2. Route knowledge in four places
Registry in `app.js`, parser/assembler `if/else` in `proxy.js`, chips and
class helpers in the dashboard, labels in README.
*Deletion test:* one registry concentrates route semantics in `lib/protocol.js`;
callers become simpler, not more complex.
*Plan:* batch 1.

### [P1] 3. Replay is hand-written twice
`app.js` repeats perform→record→broadcast→respond; it can drift from the proxy
path (it already lacked live chunk broadcasting and error shaping parity).
*Plan:* batch 2.

### [P2] 4. `app.js` is a god module (468 lines, 7 responsibilities)
HTTP server, auth, CSP, WebSocket hub, file logger, config API, requests API,
stats API, replay API, proxy mounting, error middleware.
*Plan:* batch 3 — `lib/http/` modules + a composition root.

### [P2] 5. Record projection mutates the store
Detail endpoint deletes fields from live records and invents preview flags.
*Plan:* batch 2 — serializers as pure projections.

### [P2] 6. Config schema is implicit and duplicated
*Plan:* batch 3 — `lib/config-schema.json` + one normalizer.

### [P2] 7. Dashboard is one 1,594-line file with inline CSS/JS
*Plan:* batches 5 and 6.

### [P3] 8. `npm test` scans the worktree directory
*Plan:* batch 7 — scope the test glob and add `.worktrees/` to exclusions.

### [P3] 9. Dead code and export surface
`store.getAll` has no caller; `trimTrailingSlash` is exported from `proxy.js`
only for `app.js`'s replay; `_hasDetail` is never read.
*Plan:* batches 2–3.

## 需要产品决策 [?]

### [?] A. Keep `config.openai.json` as a silent config fallback?
The current loader prefers `config.openai.json` over `config.json` when present
and no example documents it. Removing it changes behaviour for anyone relying on
it; keeping it keeps two config sources (violating SSOT).
*Current handling:* batch 3 removes the silent probe; if `config.openai.json`
exists, startup fails with a message that names the file and the replacement.
Reversible in one commit if a real caller shows up.

### [?] B. Keep the `upstream` config alias?
Documented as legacy compatibility. It is a real contract for old config files.
*Current handling:* kept, normalised in exactly one place, documented as
deprecated in the README. Removal would be a breaking change.

### [?] C. Should legacy entries keep their own log formats?
`server-openai.js` logs pretty-printed, protocol-specific text; the unified
engine logs JSON. Making the legacy entries use the unified logger changes log
format for existing users.
*Current handling:* keep the raw text logging profile as an explicit option of
the unified logger, so the format is preserved by configuration rather than by a
second implementation. Needs confirmation only if strict log-format parity turns
out to be required.

### [?] D. Live token usage for `chat/completions` streams
The README documents that the Live panel does not show token counts for
`chat/completions` because its stream parser ignores the final usage chunk. The
canonical parser could support it, but that changes a documented behaviour.
*Current handling:* not changed; the parser gap is recorded as a known limitation.

## Explicitly not planned

- Introducing a database, retries, rate limiting, or multi-upstream routing —
  out of scope for a debugging proxy, see ADR-001/`ARCHITECTURE.md`.
- A bundler or framework for the dashboard — zero-build is a product property.
- Renaming `lib/*.js` to TypeScript — no type-checking toolchain in this repo;
  JSDoc contracts are the chosen enforcement mechanism.
