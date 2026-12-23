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
    - "tests/server.test.ts"
    - "THIRD_PARTY_NOTICES"
    - "README.md"
---

# The stack, the layout and the gate

- **A standalone app (#142):** a clone run with `npm install` and `npm run serve`, one for every repository. It isn't a plugin or a package: nothing is published to npm. **It writes nothing into a project it shows** (#10): what it reads is kept in its own `.data/`. How to use it is the [README](../../README.md).
- **The layout:** `schema/` (the TypeBox sources and the JSON Schema files generated from them), `src/core/` (the validator, the model and the analyses: plain TypeScript, no DOM, no network, naming no tracker, repository, status or field), `src/cli/` (`issue-graph <command>`, offline, reading files; commands are added to `COMMANDS` in `main.ts`), `src/page/` (React, its controls MUI's), `src/server/` (what the local server answers beside the app's files: the snapshots and their refresh, below; its `project.ts`, pure, is the page's too), `fixtures/`, `tests/`, `.data/` (git-ignored: the server's snapshots, `.data/<source>/<owner>/<name>/input.json`, and what the fetch writes on its own, `.data/input.json`), `recipes/github/` (the GitHub producer, run by Node on its own or by the server as its source, [github-recipe.md](github-recipe.md)) and `docs/` (the producer's contract).
- **Vite + React + TypeScript,** served locally by Vite: `npm run dev` while developing, `npm run serve` (a build plus `vite preview`) for using it. Both bind 127.0.0.1 only. `serve`'s address is fixed: with 5181 taken it says so and stops (`strictPort`); `-- --port <n>` asks for another, but only one `serve` runs per clone: Vite's own lock stops a second, whatever its port ("Found another Vite preview process for this project"), before it looks at the port. A second beside it takes another clone or worktree, or `--bypass-lock` too. `dev` moves to a free port.
- **The server refreshes what it serves (#140; `src/server/`, wired in `vite.config.ts` ahead of the app's files, in dev and serve alike).** `http.ts` answers `GET /-/projects` (the home page's list, from the saved files alone), `GET /-/projects/<owner>/<name>` (the saved snapshot, 204 with none), `POST …/refresh` (an up-to-date one, once it's there; 502 with a `message` in plain words when it can't be read), and `GET /-/input.json`, and gives `/<owner>/<name>` the app's page whatever the name ends in. No snapshot ever enters the build.
    - **One whole fetch at a time per repository:** overlapping requests share it, and a snapshot under 30 s old (`FRESH_MS`) is reused. It never blocks the server (`spawn`, not `spawnSync`). A new snapshot is validated, then written whole (`writeAtomic`); a failed fetch leaves the saved one as it was. No timer: only a page's load, or its Try again, asks.
    - **It asks a `Source`** (`source.ts`: its `kind`, the folder's name, and `snapshot(project)`, rejecting with a `SourceError` whose message is for the person). GitHub's is the one implementation ([github-recipe.md](github-recipe.md)); nothing in `src/` names it.
    - **A request can run a program, so it's guarded:** everything under `/-/` (no owner can be called `-`, so it hides no repository) takes only a `Host` of 127.0.0.1, `localhost` or `[::1]`, an `Origin` (when there is one) that's its own, and a `Sec-Fetch-Site` (when there is one) of `same-origin` or `none`; else 403. A repository's page can't be framed by another website. `owner/name` is checked strictly and never decoded (`projectOf`), goes to `gh` as data on its standard input, never through a shell, and its folder can't leave `.data/`. **Accepted:** another website can still open a repository's address in a new tab, or send the browser there. That runs one read-only fetch, and the site can read nothing of it. It reads the tracker only: nothing the page sends is written there.
- **`ISSUE_GRAPH_INPUT` is a developer's setting (#140):** it names one file (relative to the folder npm was run from, `INIT_CWD`) for `/` to show instead of the home page, read on each request and never refreshed: for the fixtures, the visual checks and another tracker's input ([producing-input.md](../../docs/producing-input.md)).
- **Node runs the TypeScript itself** (the CLI, the schema generator, the fixture script): only erasable syntax, and imports name the `.ts` file. One `tsconfig.json` covers everything.
- **Pin every dependency exactly, each version at least two weeks old when pinned,** installed without install scripts (`.npmrc`). A bundled dependency is listed in `THIRD_PARTY_NOTICES` with its licence (elkjs is EPL-2.0 OR GPL-3.0-or-later, used under EPL-2.0).
- **Lint with oxlint, format with Prettier** (`printWidth` 120, the repository's `.editorconfig` for the rest). Not ESLint: typescript-eslint can't run on TypeScript 7.
- **The gate is `npm run check`:** Prettier, oxlint, `tsc --noEmit`, `vitest run`, `npm run schema:check`, then `vite build`. It's offline and must pass before a PR.
- **A visual check before review, for any change to how the page looks** (a card, a bar, the panel, a colour, a spacing, a new control): the gate can't see a badge sitting oddly, so the agent looks. Serve the built page on the sample fixture or a realistic snapshot (`ISSUE_GRAPH_INPUT=fixtures/sample/input.json npm run serve -- --port 5190`, since 5181 may be the owner's; or `npm run dev`), take screenshots of every changed part in each of its states that applies (open and closed, selected and not, hovered where hover changes it, empty and full, a long title), in light and in dark (the page follows `prefers-color-scheme`, [mui.md](mui.md), so emulate it: the browser tool's colour scheme, or Playwright's `colorScheme`), with whichever browser tool the session has, and look at each one. Fix what looks wrong and look again; then hand it to code review. The PR says what was looked at (the parts, states and schemes) and what was fixed. The screenshots aren't committed, unless a rule already keeps one (like `docs/logo/`).
- **Releasing:** set `version` in `package.json` and `package-lock.json` to the new one, pass the gate, commit, and tag `vX.Y.Z` on that commit. A tag is never moved: a project may still pin one up to `v0.9.0`, from when the app was a plugin.

## Why and sources

- **The plugin retired (#142; the owner, 2026-12-23, #139):** from `v0.1.0` to `v0.9.0` the repository was also a Claude Code plugin and its own marketplace (open-grand-piano #365), whose skill had an agent fetch a project's issues into the plugin's data folder, in the folder an `issue-graph where` command printed (#10), and serve them. The server reads GitHub itself now (#140), so no agent is needed. The manifest, the skill, `where` and their rule are gone; they're in git history before #142, with the reasons for each. A project pinned to one of those tags keeps working; an install that isn't pinned can't update from `main` any more, which has no manifest. Settled while building (#142, the agent's calls):
    - The skill's guide to the page is in the README, in short, over a page of its own in `docs/`: it's what a person opening the app needs, and one file less to keep true.
    - Releasing and what the plugin's rule still held are here, over a rule of their own: a version and a tag are all that's left of a release.
    - `npm install` in the README, over `npm ci` (the issue's words): the versions are pinned either way, and it's quick to run again after an update.
    - `fetch:github`'s default output stays `.data/input.json`, over the server's own `.data/github/<owner>/<name>/input.json`: a fetch on its own doesn't touch what the server keeps.
- **Session plans dropped (#125; the owner, 2026-12-21):** the app is only a view of a tracker's issues. The `plan` skill, `src/plan/`, the server's `/data/plans/` routes, `ISSUE_GRAPH_PLANS` and the page's `?plan=` with its polling are gone. Don't bring them back: an agent's own plan belongs in its session, not in this app.
- MIT, and a git tag for a release over npm: the owner, 2026-12-19 (open-grand-piano #365).
- The stack, the folder and the local server: #354, sections 1 and 2 (the owner, 2026-12-19): no HTML artifact, no single-file build.
- Versions, read from the npm registry on 2026-12-19, the newest of each published by 2026-12-05: Vite 8.4.1, React 19.3.1, TypeScript 7.0.2, Vitest 5.1.2, typebox 1.4.8, @vitejs/plugin-react 6.3.1, Prettier 3.10.2, oxlint 1.95.0, @types/node 26.6.11. #354 named Vite 8.4.4, TypeScript 7.1.2 and typebox 1.4.10, all published after 2026-12-05, so the two-week rule (#356) picked their predecessors.
- Added by #359 (read 2026-12-19, the same rule): @xyflow/react 13.0.3, elkjs 0.12.2 and zustand 5.0.16 for the page; jsdom 31.0.1, @testing-library/react 16.3.3 and @testing-library/dom 10.4.2 for its component tests ([page.md](page.md)).
- Added by #361 (read 2026-12-19, the same rule): react-markdown 10.1.0 for the rendered body, its dependencies resolved with `npm install --before 2026-12-05`.
- Added by #394 (read 2026-12-19, the same rule, installed with `--before 2026-12-05`): @mui/material 9.6.0 (2026-11-23), @emotion/react 11.14.0 and @emotion/styled 11.14.1, the interface ([mui.md](mui.md)).
- Added by #55 (read 2026-12-20, the same rule): react-resizable-panels 4.27.1 (2026-12-04; 4.27.2 to 4.27.5 came out after 2026-12-06), MIT, no dependencies, its peers `react` and `react-dom` `^18 || ^19`: the docked panel's splitter ([page.md](page.md)).
- Added by #93 (read 2026-12-20, the same rule): react-window 2.5.4 (2026-11-21; 2.5.5 to 2.5.7 came out after 2026-12-06), MIT, no dependencies, its peers `react` and `react-dom` `^18 || ^19`: Search's virtualized list (the item pickers' too, until #141) ([mui.md](mui.md)).
- oxlint over ESLint (#356): typescript-eslint 8.76 declares `typescript >=4.8.4 <6.1.0`, and TypeScript 7's package exports no compiler API at its root (only `./unstable/*`), so typescript-eslint can't parse with it (read 2026-12-19).
- Settled on 2026-12-19 (#356).
- The visual check: the owner, 2026-12-21 (#114), after #110's child-count badge sat oddly under the card's toggle and nothing caught it. Settled while building (#114, the agent's calls in batch mode):
    - A practice in the rules, over automated visual regression tests (screenshot diffs in the gate): a diff catches a change, not whether it looks right, and the gate stays offline and browser-free; such tests are a possible follow-up.
    - Any browser tool the session has (Playwright, the in-app browser, Chrome), over adding Playwright as a dependency: the check is the agent's looking, and nothing in the repository runs it.
    - The sample fixture as the default, over a live snapshot: it's in the repository, so every session sees the same page; a snapshot when the change needs data the sample lacks.
- The server only served files until #140: the owner, 2026-12-19, while specifying #376 (no endpoint to save changesets; handing one to the agent stays export, then copy and paste). **Overruled by the owner, 2026-12-23 (#139, #140):** the trouble with the app was stale data, since an agent had to remember to fetch; so the server fetches as a page loads. It still writes nothing to GitHub.
- The server's refresh, settled while building (#140, 2026-12-23, the agent's calls):
    - One request that answers when the refresh is done (the issue's recommendation), over the page asking repeatedly: no state to poll, and two pages share the one answer.
    - A refresh is a `POST`, over a `GET`: a link, an image or a prefetch can't ask for one, and a browser sends its `Origin` with it.
    - A moved repository shows what `gh` returns under the address asked for (the issue's recommendation), over redirecting: the home page then lists it at that address, so nothing is listed twice.
    - Fresh is under 30 s by `source.asOf`, when the read began, over the file's date: it's the age the page shows. A snapshot from the future (a clock put back) isn't fresh.
    - A missing file or snapshot is a 204, over a 404: a first visit is no error, and the browser's console would call it one.
    - A folder for a name Windows can't have (`con`, a last dot) goes between tildes, which no name holds, over refusing such a repository.
    - `ISSUE_GRAPH_INPUT` replaces the home page only, over turning the repositories' pages off: one less state for the page to explain.
    - No progress counts on a first visit, over streaming them: the one request stays a plain one, for a wait that comes once per repository (up to half a minute then, about five seconds since #148).
    - Vite in dev also serves any file under the clone (`/@fs/…`), to every local port's page by default, the snapshots among them (found in review, reproduced): `.data/` is denied (`server.fs.deny`, beside Vite's own list, which naming one replaces) and `cors` is off, both held by a test on the real configuration. `vite preview` serves only the build.
    - The app's requests are under `/-/`, over `/data/`, which hid the repositories of a GitHub owner called `data` (found in review).
    - Vite checks `Host` and the port by itself, but lets any IP address and any `.localhost` name through, and answers other local ports' pages; the handler's own check is stricter, and tested.
    - The port taken, tried on 2026-12-23 with a server already on 5181: "Error: Port 5181 is already in use", exit 1. A second `vite preview` from the same clone, on a free port of its own, stopped too: Vite 8.4.1's lock (`vite/dist/node/cli.js`) compares the command, root, config and mode, not the port.
