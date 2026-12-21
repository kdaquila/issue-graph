---
paths:
    - "package.json"
    - "package-lock.json"
    - ".npmrc"
    - "tsconfig.json"
    - "vite.config.ts"
    - "vitest.config.ts"
    - ".oxlintrc.json"
    - ".prettierrc.json"
    - "src/**"
    - "THIRD_PARTY_NOTICES"
---

# The stack, the layout and the gate

- **The layout:** `schema/` (the TypeBox sources and the JSON Schema files generated from them), `src/core/` (the validator, the model, the analyses and `applyOps`: plain TypeScript, no DOM, no network, naming no tracker, repository, status or field), `src/cli/` (`issue-graph <command>`, offline, reading files, but `where`, which asks `gh` and `git` for the project's name ([plugin.md](plugin.md)); commands are added to `COMMANDS` in `main.ts`), `src/plan/` (session plans: their changes, the `plan` command's file writes, and the server's plans, [plans.md](plans.md)), `src/page/` (React, its controls MUI's), `fixtures/`, `tests/`, `.data/` (git-ignored, the snapshots a producer writes, when the app runs from its own clone), `.claude-plugin/` and `skills/` (the plugin, [plugin.md](plugin.md)), `recipes/github/` (the GitHub producer, run by Node, [github-recipe.md](github-recipe.md)) and `docs/` (the producer's and the changeset agent's contracts).
- **Vite + React + TypeScript,** served locally by Vite: `npm run dev` while developing, `npm run serve` (a build plus `vite preview`) for using it. Both bind 127.0.0.1 only. The page reads `/data/input.json`, which `vite.config.ts` serves from `.data/input.json`, or from the file `ISSUE_GRAPH_INPUT` names (relative to the folder npm was run from, `INIT_CWD`), on each request; the file never enters the build. **The server only serves files:** the app's own, that input and the session plans beside it ([plans.md](plans.md)), nothing else; it takes no request that writes or runs anything, so a changeset goes out by Copy or Download and an agent applies it (the owner, #376).
- **Node runs the TypeScript itself** (the CLI, the schema generator, the fixture script): only erasable syntax, and imports name the `.ts` file. One `tsconfig.json` covers everything.
- **Pin every dependency exactly, each version at least two weeks old when pinned,** installed without install scripts (`.npmrc`). A bundled dependency is listed in `THIRD_PARTY_NOTICES` with its licence (elkjs is EPL-2.0 OR GPL-3.0-or-later, used under EPL-2.0).
- **Lint with oxlint, format with Prettier** (`printWidth` 120, the repository's `.editorconfig` for the rest). Not ESLint: typescript-eslint can't run on TypeScript 7.
- **The gate is `npm run check`:** Prettier, oxlint, `tsc --noEmit`, `vitest run`, `npm run schema:check`, then `vite build`. It's offline and must pass before a PR.
- **A visual check before review, for any change to how the page looks** (a card, a bar, the panel, a colour, a spacing, a new control): the gate can't see a badge sitting oddly, so the agent looks. Serve the built page on the sample fixture or a realistic snapshot (`ISSUE_GRAPH_INPUT=fixtures/sample/input.json npm run serve`, which moves to a free port when 5181 is taken; or `npm run dev`), take screenshots of every changed part in each of its states that applies (open and closed, selected and not, hovered where hover changes it, empty and full, a long title), in light and in dark (the page follows `prefers-color-scheme`, [mui.md](mui.md), so emulate it: the browser tool's colour scheme, or Playwright's `colorScheme`), with whichever browser tool the session has, and look at each one. Fix what looks wrong and look again; then hand it to code review. The PR says what was looked at (the parts, states and schemes) and what was fixed. The screenshots aren't committed, unless a rule already keeps one (like `docs/logo/`).

## Why and sources

- The stack, the folder and the local server: #354, sections 1 and 2 (the owner, 2026-12-19): no HTML artifact, no single-file build.
- Versions, read from the npm registry on 2026-12-19, the newest of each published by 2026-12-05: Vite 8.4.1, React 19.3.1, TypeScript 7.0.2, Vitest 5.1.2, typebox 1.4.8, @vitejs/plugin-react 6.3.1, Prettier 3.10.2, oxlint 1.95.0, @types/node 26.6.11. #354 named Vite 8.4.4, TypeScript 7.1.2 and typebox 1.4.10, all published after 2026-12-05, so the two-week rule (#356) picked their predecessors.
- Added by #359 (read 2026-12-19, the same rule): @xyflow/react 13.0.3, elkjs 0.12.2 and zustand 5.0.16 for the page; jsdom 31.0.1, @testing-library/react 16.3.3 and @testing-library/dom 10.4.2 for its component tests ([page.md](page.md)).
- Added by #361 (read 2026-12-19, the same rule): react-markdown 10.1.0 for the body's preview, its dependencies resolved with `npm install --before 2026-12-05`.
- Added by #394 (read 2026-12-19, the same rule, installed with `--before 2026-12-05`): @mui/material 9.6.0 (2026-11-23), @emotion/react 11.14.0 and @emotion/styled 11.14.1, the interface ([mui.md](mui.md)).
- Added by #55 (read 2026-12-20, the same rule): react-resizable-panels 4.27.1 (2026-12-04; 4.27.2 to 4.27.5 came out after 2026-12-06), MIT, no dependencies, its peers `react` and `react-dom` `^18 || ^19`: the docked panel's splitter ([page.md](page.md)).
- Added by #93 (read 2026-12-20, the same rule): react-window 2.5.4 (2026-11-21; 2.5.5 to 2.5.7 came out after 2026-12-06), MIT, no dependencies, its peers `react` and `react-dom` `^18 || ^19`: the item pickers' virtualized list ([mui.md](mui.md)).
- oxlint over ESLint (#356): typescript-eslint 8.76 declares `typescript >=4.8.4 <6.1.0`, and TypeScript 7's package exports no compiler API at its root (only `./unstable/*`), so typescript-eslint can't parse with it (read 2026-12-19).
- Settled on 2026-12-19 (#356).
- The visual check: the owner, 2026-12-21 (#114), after #110's child-count badge sat oddly under the card's toggle and nothing caught it. Settled while building (#114, the agent's calls in batch mode):
    - A practice in the rules, over automated visual regression tests (screenshot diffs in the gate): a diff catches a change, not whether it looks right, and the gate stays offline and browser-free; such tests are a possible follow-up.
    - Any browser tool the session has (Playwright, the in-app browser, Chrome), over adding Playwright as a dependency: the check is the agent's looking, and nothing in the repository runs it.
    - The sample fixture as the default, over a live snapshot: it's in the repository, so every session sees the same page; a snapshot when the change needs data the sample lacks.
- The server only serves files: the owner, 2026-12-19, while specifying #376 (no endpoint to save changesets; handing one to the agent stays export, then copy and paste).
