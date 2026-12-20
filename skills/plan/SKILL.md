---
name: plan
description: "Keep this session's plan as a live step graph the user can watch in the Issue Graph: the steps, what waits on what, and each step's status, updated as the work goes. Works with or without an issue tracker. Use at the start of any multi-step piece of work (building a feature, a fix in several parts, a migration, a prototype), when asked to 'plan this', 'make a plan', 'show me your plan' or 'let me watch your progress', and on every step's change after that."
argument-hint: "[start <title> | open]"
---

# Session plans

Lay out the work as steps, what waits on what, and mark each step as it moves. The plan is a small file, `<name>.json`, kept in the plugin's own data folder (never in the project), which the Issue Graph page shows as a graph and follows live, so the user watches the session's progress without asking. Each session writes its own plan, and the file stays when the session ends, as the record of how the work was done; a later session on the same work starts its own.

**Where things are.** The command line is this plugin's own copy, at `${CLAUDE_PLUGIN_ROOT}`; `$IG` below stands for that path (write it out in full in each command: shell variables don't carry between commands). Install once per plugin version, if `$IG/node_modules` is missing: `npm ci --prefix "$IG"` (Node 24.15 or later). Run every command from the **project's root**. The project's plans go in its folder in the plugin's data: `node "$IG/src/cli/main.ts" where "${CLAUDE_PLUGIN_DATA}"` prints that folder (`…/github/<owner>/<name>` for the repository `gh` sees, else one for the git repository), and `$P` below stands for it (write it out in full too). Worktrees of one repository share it, each session's plan under its own name. **Never edit the JSON by hand:** the commands check each change and write it whole, and a refused change leaves the file as it was.

## Start a plan

At the start of a piece of work with more than two or three steps, before the first step:

```
node "$IG/src/cli/main.ts" plan init --dir "$P/plans" --title "<what this session is doing>" [--issue <url>] [--pr <url>]
```

It prints the plan's path (`$P/plans/397-20261219-1432.json`: the issue's key, or a short slug of the title when there's no issue, then the session's start time). Use that path, as `<plan>`, in every command after. `--issue` and `--pr` take a URL (its label made from its end: `#397`, `PR #12`) or `label=URL`, on any tracker; a plan may name nothing.

Then add the steps, each with a short id you'll use from then on, in the order they'll be done:

```
node "$IG/src/cli/main.ts" plan add <plan> design --title "Design the change"
node "$IG/src/cli/main.ts" plan add <plan> api --title "Build the endpoint" --after design
node "$IG/src/cli/main.ts" plan add <plan> ui --title "Build the form" --after design
node "$IG/src/cli/main.ts" plan add <plan> ship --title "Gate and PR" --after api,ui
```

- `--after a,b`: the steps that must finish first. Steps that don't wait on each other are parallel branches; draw them so, rather than as one line.
- `--under <id>`: a sub-step of a bigger step (set the parent's own status too, as its sub-steps move: nothing is worked out for it).
- `--status`: a new step is **Todo**. Use **Draft** for a stub (mentioned, not fleshed out yet) and **Backlog** for a step written but not yet approved for building (_The statuses_, below).
- `--note "<text>"`: what the step means, if its title doesn't say.

Then **give the user the link to watch it** (_Show it_, below).

## Keep it current

On **every** step's change, right when it happens, not batched at the end:

```
node "$IG/src/cli/main.ts" plan status <plan> api "In progress"
node "$IG/src/cli/main.ts" plan status <plan> api,ui Done
node "$IG/src/cli/main.ts" plan note <plan> api "Kept the old route as an alias: two callers use it."
```

### The statuses

The tracker's eight, plain labels: the page shows each step's as it is and works nothing out from it, so a step's status says exactly what you set.

- **Draft:** a stub. Mentioned by the user or by you, not fleshed out yet.
- **Backlog:** has real substance, written, but not yet approved for building.
- **Todo:** the queue: approved, not started.
- **In progress:** being built.
- **In review:** the main work is done and your code review is running: finalising the PR and getting it ready to merge. Not "waiting for the user's look".
- **Done:** done.
- **Not planned:** the step was dropped. Mark it so rather than delete it: the plan is a record.
- **Duplicate:** a duplicate of another step.

There's no Blocked: what a step waits on is its links (the arrows), so add the link (`plan edit <plan> <id> --after a,b`, which replaces its list) rather than a status.

- `plan add` a step found along the way; `plan edit <plan> <id> [--title …] [--after a,b] [--under <id> | --top]` to reshape one.
- `plan link <plan> --pr <url>` once the PR is open.
- Each command answers in one line, the plan's steps counted by status (`6 steps: 3 Todo, 2 In progress, 1 Done.`). `plan show <plan>` prints the whole plan, indented.
- A refusal (an unknown step or status, a cycle, a step after its own sub-step) is one line per problem; the file is unchanged. Fix the command and run it again.

## Show it

The page shows the plans in `$P/plans/` beside the issues. Start a server as the `issue-graph` skill does (its _Serve_ step), pointing it at the project's folder, or reuse one already serving this project:

```
ISSUE_GRAPH_PLANS="$P/plans" npm run --prefix "$IG" serve -- --port <n>
```

(In PowerShell: `$env:ISSUE_GRAPH_PLANS = "$P\plans"; npm run --prefix "$IG" serve -- --port <n>`.) A server started for the issues (`ISSUE_GRAPH_INPUT` naming `$P/input.json`) already serves the `plans/` folder beside it. Give the link `http://127.0.0.1:<port>/?plan=<file name>`. The page:

- reads the plan again every 2 seconds and redraws without a reload, keeping what's open, the selection and the zoom;
- heads it with the plan's title, its issue and PR links, and when it last changed, warning after 15 minutes without a change;
- shows every step, done ones too, with its status as you set it, the ones In progress or In review ringed in blue, and the order as arrows;
- switches between the project's plans and its issues with **Showing**, at the top.

## Finish

When the work ends: every step **Done**, **Not planned** or **Duplicate** (a step leaves In review once the review's fixes are in and the PR is ready to merge), the PR linked, and a last `plan show <plan>` quoted in the wrap-up. Leave the file: it's the session's record.
