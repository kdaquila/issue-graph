---
paths:
    - "schema/**"
    - "src/core/**"
    - "fixtures/**"
---

# The schemas and the validator

- **Two documents, each a versioned JSON Schema:** `issue-graph/input@1` (what the app reads) and `issue-graph/changeset@1` (the edits it writes). Author them in TypeBox (`schema/*.ts`); `npm run schema` generates `schema/*.schema.json` (draft 2020-12), and the gate fails if they drift. Never edit the generated files by hand.
- **Versioning is light:** `schema` names `major.minor`. The app reads any minor of its major and refuses another major in one line, with no negotiation and no migration. A new optional key is a minor version; anything an older reader would misread is a major one.
- **Source-neutral:** ids are strings, kept as the source gives them, and every enum is ours. Nothing in `src/core/` names a tracker, a repository, a status or a field.
- **Strict core, plus `ext`:** every core object refuses unknown keys. Extras go in an `ext` bag on the document, a metadata entry or an item, under a lower-case namespace (`"ext": { "github": { "nodeId": "…" } }`).
- **The input:** `source` (`asOf` required; `kind`, `name`, `url`, `producer`, and the source's own `limits`: `maxDepth`, `maxChildren`, `maxLinks`); the optional `profile` (`maxDepth`, `sortField`, `newItemBody`); `meta` (`statuses`, each with `category` open, active or closed and an optional `startable: false`; `types`; `fields`, of kinds single, multi, date, number and text, select fields with their options in order; `labels`; `people`; `milestones`); and `items`. An item needs `id`, `title`, `status`, `parent` (null at the top) and `blockedBy`. Open or closed, children and "blocks" aren't stored: they're derived.
- **A field value** is an option's id (single), a list of option ids (multi), a date such as `2026-12-19`, a number, or a string (text).
- **Every reference resolves:** a producer includes every item an included item points at, closed ones too.
- **The changeset:** `id`, `source` (`kind`, `name`, `url`), `base.asOf` and `ops`, each the net change: `create` (with a `new:n` ref; its parent and links are their own ops), `setTitle`, `setBody`, `setParent`, `addBlocker`, `removeBlocker`. Each op on an item records its `base` value and the item's `updatedAt` (null for a new item). `setStatus` and `setField` have their shape in the schema, but changeset@1.0 refuses them.
- **The validator** (`src/core/validate.ts`) checks the version, then the schema (a changeset op by op), then the semantics. Input: duplicate ids (and option ids within a field), an unknown status, dangling references (type, parent, blockers, labels, people, milestone, field ids, the profile's sort field, which must be a single-select field), a parent chain that loops, a field value outside its field or of the wrong kind, options on a field that isn't a select. Changeset: a `new:n` created twice or used without its create, a title or body set on a new item, two ops changing the same thing, and the reserved ops. Checking a changeset against its snapshot is `applyOps`' job (#361).
- **Each problem is a JSON path and a plain sentence** (`$.items[3].parent: Item "7"'s parent "9" isn't an item in the file. …`), so it can be copied back to the agent that made the file. TypeBox's errors are translated, a union's into one sentence.
- **Fixtures:** `ogp` (kdaquila/open-grand-piano's issues on 2026-12-19, where the app was built, converted from the Python tool's snapshot: real, public, GitHub-shaped data, and no convention of the app's; with `python-report.txt`, its report on them, for the parity test; both frozen since #363 retired that tool, [analysis.md](analysis.md)), `other` (synthetic, not GitHub-shaped: no profile, no fields, five levels, no startable marks), `changesets/example.json`, `broken/*`, each listed in `broken/expected.json` with the problems it must be refused with, and `checks/*`, valid inputs the analysis' checks flag ([analysis.md](analysis.md)). A new validator check gets a broken fixture.

## Why and sources

- The format, its strictness, versioning, the profile, required references and the state categories: #354, sections 3 to 5 and 10, and the owner's answers 1 to 4, 6 and 8 (2026-12-19).
- GitHub's five issue-field kinds and its status categories were introspected read-only on 2026-12-19 (#354).
- Settled while building (#356, 2026-12-19): JSON paths in `$.a[0].b` form rather than JSON Pointers, as easier to read back; `asOf` the only required key of `source`, as #354 has it; a create op holds only its ref, title and body, with parent and links as their own ops so the agent's apply order (creates first, links last) holds; the reserved ops' shapes fixed now so enabling them is a minor version.
