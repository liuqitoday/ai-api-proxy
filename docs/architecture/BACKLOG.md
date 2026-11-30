# Optimization Backlog

Ranked, with the reason it matters and the deletion test result. Completed work
is recorded in `PROGRESS.md`; this file holds only what is still open.

Legend: **[P1]** highest complexity payoff, **[P2]** valuable, **[P3]** polish,
**[?]** needs a product decision before starting.

## Ready

### [P2] 1. Browser end-to-end tests in CI
The dashboard has been verified with headless Chrome/CDP manually, and its
module graph is statically tested, but the interactions are not part of
`npm test`. Adding a Playwright (or CDP-driven) job would make UI regressions
visible in CI.
*Why not done:* introduces a large dev dependency and a browser download; a
product/tooling choice rather than a code cleanup.

### [P3] 2. Dashboard inline `style` attributes
Several generated templates still use `style="…"` (accent cost, muted labels,
bar widths). Moving static ones to utility classes would let the CSP drop
`style-src 'unsafe-inline'`. Bar widths are dynamic and can be set through
`element.style` (CSSOM) instead of markup.
*Deletion test:* removes a CSP exception, not a module; low risk, low payoff.

### [P3] 3. Structured logs
Request IDs and structured (JSON-lines) logging are on the roadmap. The logger
interface (`log(message, data)`) already centralises the write path, so this is
an additive change behind one module.

## 需要产品决策 [?]

### [?] A. `config.openai.json` removal
Batch 3 removed the silent preference for `config.openai.json`; startup now
fails with an explicit migration message. If a real caller depends on the old
file, reverting is one commit, but it would reintroduce a second config source
(SSOT violation). Current handling: removed, documented in README.

### [?] B. `upstream` config alias
Documented legacy compatibility for old config files. Kept, normalised in one
place, documented as deprecated. Removing it would be a breaking change for
existing configs.

### [?] C. Log-format parity for compatibility entries
`start:raw` keeps raw upstream bytes logging and stdout mirroring; the other
launchers use the unified JSON log. Exact pretty-printed log parity with the
pre-refactor `server-openai.js` was not preserved. No documented format
contract exists; needs confirmation only if strict parity is required.

### [?] D. Live token usage for `chat/completions` streams
The README documents that the Live panel does not show token counts for
`chat/completions` because its stream parser ignores the final usage chunk.
The canonical parser could support it, but that changes documented behaviour.
Current handling: unchanged; recorded as a known limitation.

## Explicitly not planned

- Database persistence, retries, rate limiting, multi-upstream routing — out of
  scope for a debugging proxy (`ARCHITECTURE.md`).
- A bundler or framework for the dashboard — zero-build is a product property.
- TypeScript migration — no type-checking toolchain here; JSDoc contracts and
  static checks are the enforcement mechanism.