# Issue Graph: notes for AI agents

A general-purpose, local web app: it reads issues in its own input format (`issue-graph/input@1`), shows their graph, and writes edits out as a changeset (`issue-graph/changeset@1`) for an agent to carry out. It knows no tracker's API and handles no tokens. It lives here until it moves into its own repository (#365). Designed in #354; built under #355.

## Read first

- [.claude/rules/stack.md](.claude/rules/stack.md): the folder's layout, the stack and its pins, the local server, and the gate.
- [.claude/rules/schema.md](.claude/rules/schema.md): the two schemas, their versioning, and the validator's checks.
- [.claude/rules/analysis.md](.claude/rules/analysis.md): the core's analysis (states, ready, the critical path, what's held up, cycles), its checks, `applyOps`, and the report.
- [.claude/rules/page.md](.claude/rules/page.md): the graph page: boxes that open, stand-ins and merged links, the ELK layout in a worker, the trace, highlights, search, the panel, loading, and the seams #360 and #361 build on.
- [.claude/rules/mui.md](.claude/rules/mui.md): the interface is MUI: the one theme (light and dark, following the system), MUI's styles in `@layer mui`, the cards kept as plain classes, and which MUI piece draws what.
- [.claude/rules/filters.md](.claude/rules/filters.md): the filters, discovered from the input's metadata, how they match and show, and the saved view per source.
- [.claude/rules/github-recipe.md](.claude/rules/github-recipe.md): the GitHub fetch script, and the contracts in `docs/`: [producing an input](docs/producing-input.md) and [applying a changeset](docs/applying-changesets.md).

## The gate

`npm run check`, from `issue-graph/`: Prettier, oxlint, `tsc --noEmit`, `vitest run`, a check that the generated schemas match their source, and `vite build`. It's offline. `uv run piano check`, from the repository's root, checks the links and `paths:` of this folder's rules.

## Commands

- `npm install`, once.
- `npm run serve`: build, then serve the page on 127.0.0.1:5181 (`npm run dev` on 5180 while developing). The page reads `.data/input.json` (git-ignored), which a producer writes.
- `npm run issue-graph -- validate <file>`: checks an input or a changeset, offline; prints its summary, or each problem as `$.path: sentence`.
- `npm run fetch:github -- [options]`: reads a GitHub repository's issues through the user's `gh`, read-only, into `.data/input.json`; prints counts only. Its options are in [docs/producing-input.md](docs/producing-input.md).
- `npm run issue-graph -- report [--only <section>]... <input>`: the analysis as text (states, ready, critical, stalled, cycles, checks), `#n [Status] title` lines.
- `npm run issue-graph -- check <input>`: the checks, one per line; exits 1 on an error.
- `npm run schema`: regenerates `schema/*.schema.json` after a change to their TypeBox sources.
