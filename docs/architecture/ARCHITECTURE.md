# Architecture Map

This file is the authoritative description of how `ai-api-proxy` is put
together. When code and this document disagree, one of them is a bug: fix the
one that is wrong in the same pull request.

Status: converged (batch 11). Architecture rules are enforced by
`scripts/check-architecture.js` in `npm run check` and by the test suite.

## What the product is

A single-process, local-first **AI API debugging proxy**. It exposes three
upstream-compatible POST routes, mirrors every exchange into an in-memory ring
buffer, estimates cost, streams a live view over WebSocket, and serves an
operator dashboard. It is explicitly *not* a production API gateway: there is
no rate limiting, retries, or multi-upstream routing.

Routes (contract with clients):

| Route | Protocol family |
| --- | --- |
| `POST /v1/messages` | Anthropic Messages |
| `POST /v1/responses` | OpenAI Responses |
| `POST /v1/chat/completions` | OpenAI Chat Completions |

Management API (`/__api/*`), the WebSocket, and the dashboard are loopback-only.

## Entry points

| Command | Profile | Routes | Dashboard |
| --- | --- | --- | --- |
| `npm start` | `full` | all three | yes |
| `npm run start:anthropic` | `anthropic` | `/v1/messages` | no |
| `npm run start:openai` | `openai` | `/v1/responses`, `/v1/chat/completions` | no |
| `npm run start:raw` | `raw` | all three, raw-byte log format | no |

## Layers and dependency direction

```
server.js                        entry point (6 lines): load config, start
server-*.js                      compatibility launchers (capability profiles)
lib/bootstrap.js                 process lifecycle: listen, banner, shutdown
      │
lib/app.js                       application factory: HTTP server, auth,
      │                          WebSocket hub, management API, routes
      ├── lib/http/*             transport-only modules (never import store semantics)
      │     ├── security.js      access policy (loopback, token, headers)
      │     ├── websocket.js     dashboard push hub
      │     ├── serializers.js   record projections (summary/detail)
      │     ├── management.js    /__api router
      │     └── errors.js        body-parse rejection middleware
      │
      ├── lib/proxy/*            request pipeline
      │     ├── upstream.js      one upstream exchange (timeout, abort, capture, assembly)
      │     ├── bodies.js        bounded capture + truncation markers
      │     ├── headers.js       forwarding / masking / replay header policy
      │     ├── records.js       stored record shape + lifecycle + publication
      │     ├── replay.js        replay use case
      │     ├── middleware.js    Express adapter for the live proxy path
      │     ├── lib/protocol/    canonical route registry + SSE implementation
      │     ├── lib/preview.js   preview text
      │     └── lib/pricing.js   model pricing + cost
      │
      ├── lib/store.js           ring buffer + live stats (no HTTP types)
      ├── lib/config.js          config schema (config-schema.json), validation,
      │                          persistence, masking
      └── lib/log.js             async, size-rotated file log
```

Hard rules, with the mechanism that enforces each:

1. Import direction is one-way: `http → proxy → protocol/preview/pricing`,
   `store` and `config` are leaves. No cycles.
2. `lib/store.js`, `lib/config.js`, `lib/pricing.js`, `lib/preview.js`,
   `lib/log.js` and `lib/protocol/**` must not import `express`, `http`, or `ws`.
3. Only `lib/app.js` and the HTTP modules may import `express`/`ws`.
4. Route knowledge (path, label, card class, protocol error shape, SSE
   assembler, chunk parser, named route groups) lives **only** in
   `lib/protocol/index.js`.
5. Records are written only through `lib/proxy/records.js`; the management API
   only reads them through `lib/http/serializers.js`.
6. "Is this request local?" is answered only by `lib/http/security.js`.
7. Every entry point is a capability profile of `createApp`. Entries may import
   only `bootstrap`, `config` and `app`; they may not import proxy/HTTP/log code
   (mechanically checked), and they must pass a named `PROFILES` entry (review).
8. Every `lib/**` module must be reachable from an entry point; there is no
   speculative module.

## Enforcement

`npm run check` runs `scripts/check-syntax.js` then
`scripts/check-architecture.js`. The architecture check parses every
`require()` and fails on:

- upward layer edges and dependency cycles;
- `express`/`ws`/node `http` outside their allowed layers;
- route path literals matching `/vN/...` outside `lib/protocol/index.js`
  (concatenated or computed paths are not detectable statically);
- direct `store.add()`/`store.complete()` calls outside `lib/proxy/records.js`
  and the store itself;
- local-request detection (`remoteAddress`, host checks) outside
  `lib/http/security.js`;
- entry points importing anything other than `bootstrap`/`config`/`app` or any
  package;
- dead `lib/**` modules unreachable from an entry point.

`test/architecture.test.js` feeds the checker synthetic violations, so the rules
themselves are tested. Dashboard behaviour is covered by
`test/dashboard-e2e.test.js`, which drives a real headless browser over the
DevTools protocol and skips when no browser is available. CI runs
`npm run check` and `npm test` on Node 18, 20 and 22.

## State ownership

| State | Owner | Lifetime |
| --- | --- | --- |
| Runtime config | closure in `createApp` (initialised by `lib/config.js`) | process |
| Config on disk | `lib/config.js` (`saveConfig`) | persistent |
| Request records + counters | `lib/store.js` | process (ring buffer) |
| Dashboard WebSocket clients | `lib/http/websocket.js` | process |
| Log write queue | `lib/log.js` | process |
| Per-request capture buffers | `lib/proxy/upstream.js`, local to one call | one request |

There is no shared mutable state across modules besides the store and config
closures handed to `createApp` by its composition root. Nothing else keeps a
global.

## Canonical implementations (single source of truth)

| Concept | Canonical home |
| --- | --- |
| Route registry (path, label, protocol family, error body, stream parsers) | `lib/protocol/index.js` |
| SSE block parsing / stream assembly / live chunk parsing / usage extraction | `lib/protocol/sse.js` (imported directly where needed; the registry maps routes to its parsers) |
| Upstream request execution (timeout, abort, capture cap, assembler selection) | `lib/proxy/upstream.js` |
| Request record shape and lifecycle (start/complete/failure/replay) | `lib/proxy/records.js` |
| Header forwarding, masking, replay header rebuild | `lib/proxy/headers.js` |
| Replay path | `lib/proxy/replay.js` |
| Config schema + defaults + validation + masking | `lib/config-schema.json` (data) via `lib/config.js` (rules) |
| Model pricing | `lib/pricing.js` |
| Preview text | `lib/preview.js` |
| Record shape returned by `/__api/requests` and `/:id` | `lib/http/serializers.js` |

## Error handling

- Body-parse failures (invalid JSON / over limit) never reach a route handler;
  `lib/http/errors.js` records them and answers in the route's protocol shape
  (from `lib/protocol/index.js`).
- Upstream failures return 502 with `{ error: 'upstream request failed', details }`.
- Client disconnects abort the upstream request; the record is completed with a
  502 and the disconnect message.
- Mid-stream upstream errors are preserved inside the assembled response body.

## Observability

- File log: append-only, size-rotated to `.1`, bounded by `maxCaptureBytes`.
  Canonical implementation: `lib/log.js`.
- Live push: `stream-chunk` (batched per upstream read), `request-detail`,
  `config-updated`, `requests-cleared`.
- Dashboard polling is a fallback only when the WebSocket is down.

See `DECISIONS.md` for why each boundary exists, and `PROGRESS.md` for the
batch history.
