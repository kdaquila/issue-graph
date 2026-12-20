# Issue Graph

A local web app that shows a project's issues as a dependency graph: parents open into boxes of their children, blocked-by links run left to right from what must finish first to what waits, and a panel lists the longest chain, cycles and other checks. Each issue's status is shown as the tracker names it: the app reads only the links, the parents and open or closed, and interprets no status. Edits made on the page (titles, bodies, parents, blockers, new items) aren't written anywhere: they're exported as a **changeset** for an AI agent, with the user's own login, to carry out.

The app knows no tracker. It reads one file in its own format (`issue-graph/input@2`), which a _producer_ writes; a GitHub producer ships with it, reading through the user's own `gh` login, read-only. It runs on 127.0.0.1 only, and its server serves files and nothing else.

It's also a **Claude Code plugin**: its skill fetches a project's issues, validates them, serves the app and gives you the link, answers questions such as "what's the critical path?" in text, and applies a changeset you paste back, showing the plan and waiting for your go-ahead before it writes.

## Install the plugin

It needs [Node.js](https://nodejs.org) 24.15 or later and, for GitHub, the [GitHub CLI](https://cli.github.com) signed in.

**For yourself,** in any project:

```
claude plugin marketplace add kdaquila/issue-graph
claude plugin install issue-graph@issue-graph
```

**For everyone working in a project, pinned to a release,** add to the project's `.claude/settings.json`:

```json
{
    "extraKnownMarketplaces": {
        "issue-graph": { "source": { "source": "github", "repo": "kdaquila/issue-graph", "ref": "v0.2.0" } }
    },
    "enabledPlugins": { "issue-graph@issue-graph": true }
}
```

Claude Code honours a project's settings once the folder is trusted, but doesn't load a plugin a project enables until it's installed. So each person installs it once, at user scope: `claude plugin marketplace add "kdaquila/issue-graph#v0.2.0"` if the marketplace isn't known yet, then `claude plugin install issue-graph@issue-graph` (a project-scope install is recorded for one folder, so each worktree would need its own). Moving to a new release is changing `ref`.

Then ask Claude to **"open the issue graph"**. The first run installs the app's dependencies into the plugin's folder (`npm ci`, no install scripts). Nothing is written into the project: each repository's snapshot (and its session plans) lives in the plugin's own data folder, `~/.claude/plugins/data/issue-graph-issue-graph/github/<owner>/<name>/`, shared by the repository's worktrees and kept across plugin updates (`claude plugin uninstall` deletes it unless given `--keep-data`).

**A project's conventions** go in a note at `.claude/issue-graph/project.md`, which the skill reads first: the fetch option left (the body a new item starts from) and the project's own commands for carrying out a changeset's ops. Without one, the skill uses the GitHub recipe's defaults and GitHub's own mutations.

## Session plans

An agent can lay out its own plan as a graph of steps (what waits on what) and mark each step as it works, while you watch the session's progress live on the page, with or without a tracker. Ask Claude to **"make a plan and let me watch it"**, or it uses the plugin's `plan` skill at the start of multi-step work on its own. Each session's plan is a small `input@2` file in the project's `plans/` in the plugin's data folder, kept as the record of how the work was done, and written only through the command line so every change is checked:

```
npm run issue-graph -- plan init --title "Prototype login" [--issue <url>] [--pr <url>] [--dir <d>]   # prints the plan's path
npm run issue-graph -- plan add <plan> api --title "Build the endpoint" --after design
npm run issue-graph -- plan status <plan> api "In progress"
```

The statuses are the tracker's (Draft, Backlog, Todo, In progress, In review, Done, Not planned, Duplicate), plain labels the agent sets; what a step waits on is its links. The page opens one at `/?plan=<file>`, re-reads it every 2 seconds without losing the view, and switches between the project's plans and its issues. The whole command line: `npm run issue-graph -- plan`.

## Produce an input from another tracker

Write a producer that reads the tracker and writes an `issue-graph/input@2` file: one whole snapshot, the tracker's ids kept, every status mapped to `open`, `active` or `closed`, every item a link points at included, the tracker's limits recorded, and only counts printed. The contract is [docs/producing-input.md](docs/producing-input.md), the format [schema/input.schema.json](schema/input.schema.json) (from [schema/input.ts](schema/input.ts), whose descriptions say what each key means), and the GitHub producer, [recipes/github/fetch.ts](recipes/github/fetch.ts), is a worked example. Check what you wrote with `npm run issue-graph -- validate <file>`. The agent's side, carrying a changeset out, is [docs/applying-changesets.md](docs/applying-changesets.md).

## Run it from a clone

```
npm ci
npm run fetch:github -- --repo owner/name    # or any producer writing .data/input.json
npm run serve                                # http://127.0.0.1:5181/
```

`npm run check` is the gate: formatting, lint, types, tests, the generated schemas and the build. [CLAUDE.md](CLAUDE.md) and the rules in `.claude/rules/` say how it's built and why.

## Licence

MIT, see [LICENSE](LICENSE). The page bundles third-party packages, listed with their licences in [THIRD_PARTY_NOTICES](THIRD_PARTY_NOTICES).
