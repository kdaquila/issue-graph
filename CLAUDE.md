# Issue Graph: notes for AI agents

A local web app that shows a repository's issues as a graph at `/<owner>/<name>` and brings it up to date as the page loads: its server reads GitHub through the user's `gh`, read-only, and handles no tokens. The core and the page know no tracker's API: they read issues in the app's own input format (`issue-graph/input@2`). It's a viewer: nothing in it edits an issue ([#139](https://github.com/kdaquila/issue-graph/issues/139)). You run it from a clone, one for every repository. What it is and how to use it: [README.md](README.md).

**History.** The app was built inside [kdaquila/open-grand-piano](https://github.com/kdaquila/open-grand-piano) and moved here with its history (`git subtree split`) for `v0.1.0`. Issue numbers in the rules, the code's comments and the commits up to `v0.1.0` (#354 to #397) are that repository's issues, where the decisions were made; from `v0.1.0` on, numbers are this repository's.

## Read first

- [.claude/rules/stack.md](.claude/rules/stack.md): the layout, the stack and its pins, the local server and how it refreshes a repository's snapshot, the gate, the visual check before a UI change's review, and releasing.
- [.claude/rules/schema.md](.claude/rules/schema.md): the input's schema, its versioning, and the validator's checks.
- [.claude/rules/analysis.md](.claude/rules/analysis.md): the core's analysis (the item graph, the critical path, cycles; no status interpreted), its checks, and the report.
- [.claude/rules/page.md](.claude/rules/page.md): the graph page: boxes that open, stand-ins and merged links, the ELK layout in a worker, the selection, search, the panel, loading and the home page, how the view survives a refresh, and why it's read only.
- [.claude/rules/mui.md](.claude/rules/mui.md): the interface is MUI: the one theme (light and dark, following the system), MUI's styles in `@layer mui`, the cards kept as plain classes, and which MUI piece draws what.
- [.claude/rules/filters.md](.claude/rules/filters.md): the filters, discovered from the input's metadata, how they match and show, and the saved view per source.
- [.claude/rules/github-recipe.md](.claude/rules/github-recipe.md): the GitHub fetch script, and the contract in `docs/`: [producing an input](docs/producing-input.md).

Each rule has a `paths:` frontmatter, so it loads only when its files are touched. A decision goes in the rule that holds its topic, with its source in the rule's _Why and sources_; how to use the app is the [README](README.md).

## Issues

Work is tracked in this repository's GitHub issues, one per step, each with a spec in the template's sections (Goal, Approach, Acceptance checks, Open questions, Out of scope: [.github/ISSUE_TEMPLATE/step.yml](.github/ISSUE_TEMPLATE/step.yml)). The statuses (Draft, Backlog, Todo, In progress, In review, Done, Not planned, Duplicate), the types (Task, Bug, Feature) and the fields (Priority, Start date, Target date) are the owner's account-wide ones, shared with kdaquila/open-grand-piano. A PR says `Closes #n`.

## The gate

`npm run check`: Prettier, oxlint, `tsc --noEmit`, `vitest run`, a check that the generated schemas match their source, and `vite build`. It's offline, and must pass before a change is handed over.

A change to how the page looks also gets a visual check before its review: serve it, screenshot every changed part in its states, light and dark, and look at each ([.claude/rules/stack.md](.claude/rules/stack.md)).

## Commands

- `npm install`, once.
- `npm run start`: build, then serve the page on 127.0.0.1:5181 (`npm run dev` on 5180 while developing). `/<owner>/<name>` is a repository's graph, refreshed from GitHub on each load; `/` lists yours, those opened before first. Snapshots are kept in `.data/` (git-ignored). With 5181 taken `start` uses the next free port up to 5199 and prints it; `-- --port <n>` picks one. It opens the browser; `-- --no-open` doesn't. `ISSUE_GRAPH_INPUT=<file>` shows that one file at `/`, never refreshed (the fixtures).
- `npm run issue-graph -- validate <file>`: checks an input, offline; prints its summary, or each problem as `$.path: sentence`.
- `npm run fetch:github -- [options]`: reads a GitHub repository's issues through the user's `gh`, read-only, into `.data/input.json`, for the commands below; prints counts only. The page doesn't need it. Its options are in [docs/producing-input.md](docs/producing-input.md). The server's own snapshots, `.data/github/<owner>/<name>/input.json` (lower case), serve those commands as well.
- `npm run issue-graph -- report [--only <section>]... <input>`: the analysis as text (critical, cycles, checks), `#n [Status] title` lines.
- `npm run issue-graph -- check <input>`: the checks, one per line; exits 1 on an error.
- `npm run schema`: regenerates `schema/input.schema.json` after a change to its TypeBox source.
