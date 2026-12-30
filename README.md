# <img src="src/page/logo.svg" alt="" width="36" height="36" align="absmiddle"> Issue Graph

A local web app that shows a GitHub repository's issues as a dependency graph, brought up to date each time you load the page. Parents open into boxes of their children, and blocked-by links run left to right, from what must finish first to what waits.

It's a viewer: nothing in it edits an issue. It runs on your machine only (127.0.0.1), reads GitHub through your own `gh` login, read-only, and keeps the last snapshot of each repository on your disk.

## Install

You need:

- [Node.js](https://nodejs.org) 24.15 or later.
- The [GitHub CLI](https://cli.github.com), signed in (`gh auth login`).

```
git clone https://github.com/kdaquila/issue-graph.git
cd issue-graph
npm install
```

## Use it

```
npm run start
```

It builds the page, opens it in your browser, and serves it until you stop it (Ctrl+C). To start it without opening the browser: `npm run start -- --no-open`. One server shows every repository your `gh` login can read:

- `http://127.0.0.1:5181/` lists your repositories that have issues, the ones you've opened before first. The box above searches all of those your login can reach, and takes any other as `owner/name`.
- `http://127.0.0.1:5181/<owner>/<name>` is a repository's graph, to bookmark or link to.

**How it refreshes.** The first visit reads every issue, which takes about five seconds for a few hundred. After that the last snapshot shows at once, and a fresh one takes its place without moving what you're looking at. Meanwhile a line under the bar fills as the issues are read, and the status bar counts them. To refresh again, press **Refresh** (↻), left of the address bar: the graph stays where it is. Reloading the page refreshes too, but goes back to the opening view, and reuses a snapshot under 30 seconds old. If GitHub can't be reached, the graph stays as it was, and the page says why, with a **Try again** button.

**The port** is 5181. If that's busy, the server takes the next free one, up to 5199, and prints its address. Bookmarks to 5181 won't reach it there, and your saved views (filters, open boxes) belong to the port they were made on. To pick the port yourself:

```
npm run start -- --port 5190
```

With `--port`, a busy port stops the server rather than moving it. Starting the app while it's already running gives you a second copy on the next port; stop either with Ctrl+C. Both serve the same build, so if a page fails to load just as the second starts, reload it, and after an update restart them all.

**To update the app,** stop the server, then:

```
git pull
npm install
npm run start
```

Your snapshots are in the clone's `.data/` folder, which git ignores, so they stay.

## Read the page

- **Cards** show an issue's title, its number and its status: **Todo** (GitHub's Draft, Backlog and Todo), **In Progress** (In progress and In review), **Done**, or **Cancelled** (Not planned and Duplicate). Any other status shows under its own name. A parent's chevron, with a badge counting the children shown, opens it into a box of them and closes it again.
- **Arrows** are blocked-by links, from the blocker to what waits. A link to an issue inside a closed box is drawn to the box, and links between the same two cards merge into one with a count. A dashed arrow joins issues under different parents.
- **Click a card or an arrow** to see its details in the panel on the right: an issue's fields, blockers, what it blocks, children and text, with a link to it on GitHub. Escape clears the selection. A link to another repository's issue is listed there as text, not drawn.
- **Closed issues are hidden at first:** the Status filter leaves them out. Tick their statuses in **Filters** to show them.
- **Filters** also narrows by type, field, milestone, label and person, or to everything under one issue (right-click a card and pick **Show only under**). **Not under** does the opposite: it hides an issue, everything under it and everything waiting on them (right-click and pick **Hide #n and what depends on it**). A parent of a match stays, drawn quieter.
- **View** opens or closes every box, resets the view, picks which field the cards show as their chip (**Card chip**; under Labels, which labels), and hides the fields you don't use (**Manage fields**).
- **The top row** shows where the selected issue sits, each step a click away, and **Search** finds an issue by number or title.
- **The bar under the graph** counts the issues the filters keep, those inside closed boxes too, and says how old the snapshot is.

What's open, the filters and the card chip are remembered in your browser, for each repository.

## Ask in text

The command line reads a saved snapshot, offline. The server keeps each repository's in `.data/github/<owner>/<name>/input.json`, with the owner and name in lower case, once you've opened its page. From the app's folder:

```
npm run issue-graph -- report .data/github/<owner>/<name>/input.json
```

- `report` prints the critical path (the longest chain of open issues), cycles and the checks. `--only critical`, `--only cycles` or `--only checks`, before the file, prints one of them.
- `check` prints the checks alone, one per line: errors such as a cycle, warnings, and notes. It exits 1 on an error.
- `validate` says whether a file is a valid input, and what's wrong with it if not.

## Another tracker

The graph knows no tracker: it reads the app's own format, `issue-graph/input@2`. GitHub is the only one the app reads by itself, but any program can write such a file: [docs/producing-input.md](docs/producing-input.md) is the contract, and [schema/input.schema.json](schema/input.schema.json) the format. To show one at `http://127.0.0.1:5181/`, in place of the list of repositories, stop the server if it's running, then name the file in `ISSUE_GRAPH_INPUT` as you start it again. In PowerShell:

```powershell
$env:ISSUE_GRAPH_INPUT = "<file>"; npm run start
```

PowerShell keeps that setting until the terminal is closed. To get the list of repositories back, start the server from a new terminal, or clear it first with `Remove-Item Env:ISSUE_GRAPH_INPUT`.

In a Unix shell, where it lasts for the one command:

```sh
ISSUE_GRAPH_INPUT=<file> npm run start
```

The page reads the file again on each load, and never refreshes it.

## Work on it

`npm run dev` serves the page as you edit it, on port 5180. `npm run check` is the gate: formatting, lint, types, tests, the generated schemas and the build. [CLAUDE.md](CLAUDE.md) and the rules in `.claude/rules/` say how it's built and why.

## Licence

MIT, see [LICENSE](LICENSE). The page bundles third-party packages, listed with their licences in [THIRD_PARTY_NOTICES](THIRD_PARTY_NOTICES).
