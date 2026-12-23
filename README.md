# <img src="src/page/logo.svg" alt="" width="36" height="36" align="absmiddle"> Issue Graph

A local web app that shows a GitHub repository's issues as a dependency graph, up to date each time you load the page: parents open into boxes of their children, blocked-by links run left to right from what must finish first to what waits, and a panel lists the longest chain, cycles and other checks. Each issue's status is shown as the tracker names it: the app reads only the links, the parents and open or closed, and interprets no status. Edits made on the page (titles, bodies, parents, blockers) aren't written anywhere: they're exported as a **changeset** for an AI agent, with the user's own login, to carry out.

It runs on 127.0.0.1 only. Its server reads GitHub through your own `gh` login, read-only, when you load a repository's page, and keeps the last snapshot on your disk. The graph itself knows no tracker: it reads the app's own format (`issue-graph/input@2`), which any _producer_ can write.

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

Then ask Claude to **"open the issue graph"**. The first run installs the app's dependencies into the plugin's folder (`npm ci`, no install scripts). Nothing is written into the project: each repository's snapshot lives in the plugin's own data folder, `~/.claude/plugins/data/issue-graph-issue-graph/github/<owner>/<name>/`, shared by the repository's worktrees and kept across plugin updates (`claude plugin uninstall` deletes it unless given `--keep-data`).

## Produce an input from another tracker

Write a producer that reads the tracker and writes an `issue-graph/input@2` file: one whole snapshot, the tracker's ids kept, every status mapped to `open`, `active` or `closed`, every item a link points at included, the tracker's limits recorded, and only counts printed. The contract is [docs/producing-input.md](docs/producing-input.md), the format [schema/input.schema.json](schema/input.schema.json) (from [schema/input.ts](schema/input.ts), whose descriptions say what each key means), and the GitHub producer, [recipes/github/fetch.ts](recipes/github/fetch.ts), is a worked example. Check what you wrote with `npm run issue-graph -- validate <file>`. What a changeset exported from the page means, op by op, is [docs/applying-changesets.md](docs/applying-changesets.md); carrying it out is left to the agent, like any other request about issues.

## Run it from a clone

It needs [Node.js](https://nodejs.org) 24.15 or later and the [GitHub CLI](https://cli.github.com) signed in (`gh auth login`).

```
npm ci
npm run serve    # http://127.0.0.1:5181/
```

Open `http://127.0.0.1:5181/<owner>/<name>` for a repository's graph; `http://127.0.0.1:5181/` lists the ones you've opened, with a box to open another. The first visit reads every issue (a few hundred take up to half a minute). After that the last snapshot shows at once and a fresh one takes its place, without moving what you're looking at. Reload to refresh; if GitHub can't be reached, the page keeps the graph and says why. The address is fixed: if port 5181 is taken, it says so and stops (`npm run serve -- --port 5190` picks another).

To show one file instead, such as another tracker's input: `ISSUE_GRAPH_INPUT=<file> npm run serve`.

`npm run check` is the gate: formatting, lint, types, tests, the generated schemas and the build. [CLAUDE.md](CLAUDE.md) and the rules in `.claude/rules/` say how it's built and why.

## Licence

MIT, see [LICENSE](LICENSE). The page bundles third-party packages, listed with their licences in [THIRD_PARTY_NOTICES](THIRD_PARTY_NOTICES).
