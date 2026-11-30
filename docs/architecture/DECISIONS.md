# Architecture Decision Records

One entry per decision that constrains future work. Decisions marked
**guarded** need a product decision before they can be revisited.

---

## ADR-001 — One unified entry point; legacy entries become compatibility modes

**Status:** accepted (batch 0), implemented in batch 4.

`server.js` is the product. `server-anthropic.js`, `server-openai.js`, and
`server-raw.js` duplicate the proxy engine (`fetch` loop, SSE parsing, logging)
with divergent behaviour (no cost, no record store, different headers, sync
logging, no read timeout). They are documented in the README as "old entries
still usable".

**Decision:** keep the documented command surface (`npm run start:anthropic`,
`start:openai`, `start:raw`) but re-implement it as thin launchers that construct
the canonical app with a route subset and a raw-logging profile. No second
proxy engine may exist.

**Consequence:** `createApp` accepts a capability `profile` (route subset,
dashboard on/off, log echo, raw-vs-assembled response logging). The launchers
contain no proxying, logging, or config-loading code. The legacy entries do not
serve `/__api` or the dashboard, matching their historical behaviour.

---

## ADR-002 — `lib/protocol/index.js` is the only place that knows routes

**Status:** accepted (batch 1).

Previously the route table, per-route assembler selection, per-route chunk
parser selection, and per-route protocol error shape were spread across
`lib/app.js`, `lib/proxy.js`, and two `if/else` chains, plus two independent
implementations of the same tables in the dashboard JS. Adding a route meant
editing four files.

**Decision:** one registry entry per route (plus named route groups for
capability profiles):

```js
{ route, label, protocol, cardClass, errorBody, assembleStream, parseStreamChunks }
```

`protocol` (`anthropic` | `openai`) is the semantic family; the other fields are
attached per route. Import direction: everything may import
`lib/protocol/index.js`; it imports only its sibling `sse.js`.

---

## ADR-003 — SSE parsing is one canonical implementation

**Status:** accepted (batch 1).

`lib/sse.js` held the canonical assemblers, while `server-anthropic.js` and
`server-openai.js` carried byte-identical copies of the same functions
(`assembleStreamToJSON`, `extractChatCompletionFromStream`,
`extractResponseFromStream`, `splitSSEBlocks`, `tryParseJson`). The raw entry
point spun its own stream loop.

**Decision:** `lib/protocol/sse.js` is the only SSE implementation, exposed
through `lib/protocol/index.js` (route-agnostic; the route-to-parser mapping is
owned by the registry, not by this file). Batch 4 deletes the copies in the
legacy entry points.

---

## ADR-004 — Deep proxy pipeline instead of one middleware

**Status:** accepted (batch 2).

`createProxyMiddleware` was ~200 lines mixing Express plumbing, upstream I/O,
stream teeing, backpressure, record completion, logging, and error responses;
`app.js` re-implemented the replay path by hand with a second copy of the
"perform request → write record → broadcast" sequence.

**Decision:** split into deep modules with narrow interfaces:

- `proxy/upstream.request()` — one upstream exchange, returns a captured result.
- `proxy/records` transitions (`start`, `completeWithResult`,
  `completeWithFailure`, `record*`) — the only way a record is written.
- `proxy/headers.*` — header policy in one place.
- `proxy/replay.run()` — the replay use case, reusing the three above.
- `proxy/middleware.js` — Express adapter only: status/header teeing, backpressure,
  live chunk broadcasting, error mapping.

The `onChunk`/`onResponse` hooks stay on `upstream.request()` because the
middleware needs streaming teeing and the replay path does not: the hook is the
interface, the teeing is the adapter.

---

## ADR-005 — Config schema as data, validation in one module

**Status:** accepted (batch 3, implemented).

`normalizeConfig` hard-coded defaults, key sets, and validation rules; the
dashboard hard-coded field defaults and required-restart fields in a second
place; `getConfigPath` silently preferred `config.openai.json`.

**Decision:** `lib/config-schema.json` lists each field's type, default,
bounds, restart requirement, label, and visibility (public/secret).
`lib/config.js` implements the validation rules once. `GET /__api/config` and
`PUT` behaviour derive from the schema. The historical `config.openai.json`
preference is kept as an explicit, tested resolution rule (`getConfigPath`)
because the repository shipped an example for it: one configuration source per
process, but existing installations keep working.

---

## ADR-006 — Dashboard is a static asset, served by path

**Status:** accepted, implemented in batch 5.

The 1,600-line `public/dashboard.html` inlines CSS and JS. It cannot be linted,
cannot be unit-tested, and every UI change touches one huge file. The CSP already
allows `script-src 'self'`.

**Decision:** serve `public/dashboard.html` (markup only) plus
`public/dashboard/dashboard.css` and the ES modules under
`public/dashboard/lib/`, under `/assets/dashboard/`. Keep zero-build: native ES
modules, no bundler, no external CDN. The dashboard is a composition root
(`main.js`) over focused modules; route identity and config metadata are fetched
from the management API rather than duplicated in the page.

---

## ADR-007 — Record shape is a contract, owned by serializers

**Status:** accepted (batch 3, implemented for the serializers; record shape in batch 2).

The list endpoint hand-picked 15 fields; the detail endpoint mutated its copy of
the record to add `requestBodyPreview`/`*DetailTruncated`; the dashboard
interpreted truncation flags independently in three functions.

**Decision:** `proxy/records` defines the stored record; `http/serializers` defines
two pure projections (`summary`, `detail`) over it, never mutating the record.
The historical `_hasDetail` list marker is preserved by the serializer. The
dashboard consumes only those projections.

---

## ADR-008 — Enforceable architecture

**Status:** accepted, implemented in batch 7.

Architecture rules are checked by `scripts/check-architecture.js` (import graph,
layer directions, banned modules) in `npm run check`, and by contract tests in
`npm test`. A rule that is not executable is a suggestion, not a constraint.

---

## ADR-009 — Styling is a stylesheet concern; CSP stays strict

**Status:** accepted, implemented in batch 9.

Inline `style` attributes spread visual decisions across templates, could not be
linted, and forced `style-src 'unsafe-inline'`.

**Decision:** all static styling lives in `public/dashboard/dashboard.css` as
named utilities; templates compose classes only. Dynamic geometry (bar widths)
is applied through CSSOM, which is not an inline style attribute and is allowed
under `style-src 'self'`. The CSP forbids `unsafe-inline` for both scripts and
styles, and a static test fails if a `style=` attribute reappears in markup or
modules.
