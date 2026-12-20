---
paths:
    - ".claude-plugin/**"
    - "skills/**"
    - "README.md"
    - "vite.config.ts"
---

# The plugin

The repository is a Claude Code plugin and the marketplace that lists it, so a project uses the app by enabling the plugin, pinned to a release. How to use it is the skill, [skills/issue-graph/SKILL.md](../../skills/issue-graph/SKILL.md); this rule holds what to keep when changing it.

- **The manifest** is `.claude-plugin/plugin.json` (`name` `issue-graph`, its `version` the release's); **the marketplace** is `.claude-plugin/marketplace.json`, named `issue-graph`, listing the one plugin with `"source": "./"`, the repository's root. So the plugin is `issue-graph@issue-graph`, and its skills `/issue-graph:issue-graph` and `/issue-graph:plan`.
- **Two skills, generic:** `issue-graph` (the issues: fetch, serve, apply a changeset) and `plan` (a session's own plan, [plans.md](plans.md)), each matching its own requests, so neither competes with the other. The `issue-graph` skill names no project, tracker convention or helper of a project's own. What a project adds (fetch options, the body a new item starts from, how a changeset's ops are carried out with its own tools) lives in that project's **note**, `.claude/issue-graph/project.md`, which the skill reads first and which wins where it speaks. The skill's defaults are the GitHub recipe with no options, and the raw mutations in [docs/applying-changesets.md](../../docs/applying-changesets.md).
- **The app runs from the plugin's own copy,** `${CLAUDE_PLUGIN_ROOT}` (the installed version's folder): `npm ci` there once per version, then the skills run `node <root>/recipes/github/fetch.ts`, `node <root>/src/cli/main.ts` and `npm run --prefix <root> serve` from the project's root, so `gh` sees the project's repository. Nothing is published to npm.
- **Each project keeps its own snapshot** in `.issue-graph/input.json` under its root, a folder whose own `.gitignore` says `*`; the server is pointed at it with `ISSUE_GRAPH_INPUT` (`vite.config.ts`; relative to `INIT_CWD`, the folder npm was run from). Its session plans go in `.issue-graph/plans/`, which the same server serves ([plans.md](plans.md)). One copy of the app can then serve several projects and worktrees, each its own server on its own port. Run from a clone, with no `ISSUE_GRAPH_INPUT`, the app reads `.data/input.json` as before.
- **Releasing:** set `version` in `package.json` and `.claude-plugin/plugin.json` to the new one, pass the gate, commit, and tag `vX.Y.Z` on that commit. A tag is never moved: a project's pin names it. A project pins by its settings' marketplace `ref` (the tag) and moves to a new release by changing it.

## Why and sources

- The plugin, its own repository, MIT, a pinned git tag over npm: the owner, 2026-12-19 (open-grand-piano #365).
- Claude Code's plugin docs, read 2026-12-19: the manifest at `.claude-plugin/plugin.json` with `name` the only required field, skills found at `skills/<name>/SKILL.md` (code.claude.com/docs/en/plugins/manifest-reference); the marketplace at `.claude-plugin/marketplace.json` with `name`, `owner` and `plugins` required, a plugin's `source` a relative path such as `"./"`, a GitHub source pinned by `ref` (a branch or tag) and optionally `sha` (code.claude.com/docs/en/plugins/marketplace-reference); a project's `.claude/settings.json` declaring `extraKnownMarketplaces` (a GitHub source may carry `ref`) and `enabledPlugins` (`"name@marketplace": true`), honoured only in a trusted folder, and a plugin enabled only there loading once it's installed (code.claude.com/docs/en/settings-reference, code.claude.com/docs/en/plugins/loading); an installed plugin copied to `~/.claude/plugins/cache/<marketplace>/<plugin>/<version>/`, `${CLAUDE_PLUGIN_ROOT}` that folder, substituted in a skill's Markdown, changing with every version, and an install run into the copy when it holds `package.json` and a lockfile (code.claude.com/docs/en/plugins/loading).
- Settled while building (open-grand-piano #365, 2026-12-19, the agent's calls in batch mode):
    - The plugin's own copy, over `npx github:kdaquila/issue-graph#v0.1.0`: the copy is already there, pinned by the marketplace's `ref`, and runs the scripts as they are; `npx` from git would need a `bin`, would install the dev dependencies and build on every run, and would add a second pin to keep in step.
    - `node_modules` in the version's folder, over `${CLAUDE_PLUGIN_DATA}` (which outlives updates): the dependencies belong to the version, and a new version installs its own.
    - A second skill for session plans (#1, 2026-12-19, the agent's call in batch mode), over a section of the `issue-graph` skill: a plan is used at the start of any multi-step work, a different trigger from "open the issue graph", and a skill's description is what makes it load.
    - The project's note at a fixed path, over the plugin's skill deferring to a project skill: a fixed path needs no discovery, and a second skill matching "open the issue graph" would compete with this one.
    - The snapshot in the project (`.issue-graph/`), over the plugin's folder: the plugin's copy is shared by every project and replaced on update, and a server must read its own project's file.
