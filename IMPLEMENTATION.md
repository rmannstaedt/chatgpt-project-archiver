# Incremental implementation

Phase 1 passed 18 baseline checks before work on media archiving began. The
current build includes both phases. See [the README](README.md) for build and
installation steps and [the attachment notes](MEDIA_RESEARCH.md) for endpoint
research and the manual test checklist.

## Phase 1 — preserve the existing exporter

Keep the five existing script boundaries and algorithms. Preserve the Firefox
Manifest V2 entry points, authenticated content-script requests, pagination,
retry timing, active-branch selection, filtering, Markdown layout, ZIP naming,
partial export reporting, and browser download fallback.

Move authoring to `src/*.ts`, compile with strict TypeScript to `dist/`, and copy
static extension files without runtime dependencies. Model undocumented API
records separately from normalized archive records. Retain the original scripts
under `tests/fixtures/legacy` solely as a behavior comparison oracle.

Gate Phase 2 on strict type checking and automated baseline comparisons plus
mock Firefox tests. Live Firefox/account testing is a separate validation step.

The supplied source has hardcoded speaker headings, not a configurable-name UI.
Preserve those defaults in Phase 1; expose explicit speaker options in Phase 2.

## Phase 2 — add media without replacing text export

Investigate accessible authenticated UI/API evidence and document its limits.
Discover attachments from selected visible messages and their metadata. Keep
source references and mark unsupported/unavailable representations explicitly.
Resolve file references and download original bytes through the existing Firefox
content script, retaining format and recording failures; never substitute previews.

Add binary ZIP entries, conversation-associated asset paths, relative Markdown
links, and manifest metadata. Deduplicate stable references and persist downloaded
bytes in a browser cache for incremental exports, with retries for failures and
complete ZIPs on every export. Test media discovery, resolver failures, auth
boundaries, binary fidelity, deduplication, incremental reuse, and text regressions.
