---
paths:
    - "recipes/**"
    - "docs/**"
    - "tests/github-fetch.test.ts"
    - "tests/github/**"
---

# The GitHub recipe, the producer's contract and the changeset format

`recipes/github/fetch.ts` is a generic producer: any GitHub repository's issues to an `input@1`, through the user's own `gh`. [docs/producing-input.md](../../docs/producing-input.md) and [docs/applying-changesets.md](../../docs/applying-changesets.md) are the producer's contract and the changeset format's description (what each op means, no procedure for carrying it out: [plugin.md](plugin.md)); they say how to use the recipe, so this rule holds only what to keep when changing it.

- **Read-only, through `gh` alone.** Queries only (the tests refuse a `mutation`), sent as `gh api graphql --input -`; no token handled, no other HTTP. The app itself stays free of GitHub code: only `recipes/` and `docs/` name GitHub.
- **It names no repository, status or field.** A project's own options (such as `--not-startable Draft --max-depth 3 --sort-field Priority --new-item-body …`) are given on the command line by whoever runs it (the user's request; the plugin keeps no project note, [plugin.md](plugin.md)), never in the script.
- **Ids are readable and stable:** an issue's number (`owner/name#n` in another repository), slugs of names for statuses, types, fields and options (made unique within their list), logins for people, names for labels, numbers for milestones. GitHub's node ids go in `ext.github` (`nodeId` on items; `id` on statuses, types and fields) for the write-back.
- **A missing status is inferred, never invented:** from the issue's open or closed state and close reason, the first matching status that isn't marked not-startable; marked `ext.github.statusInferred` and counted in the summary. Without native statuses, Open and Closed.
- **Whole or nothing:** every connection is paged or capped at GitHub's own limit, and an issue with more than one read takes stops the run (`Failed`); the input is validated with the app's own validator and written only if valid, and whole: a temporary file renamed over the last (`writeAtomic`, shared with the plans), since a repository's worktrees share one snapshot ([plugin.md](plugin.md)).
- **Issues elsewhere** that an issue points at (parent, blockers, sub-issues) are fetched by node id until the set is closed; their labels and milestone are left out (another repository's), and one `gh` can't read is dropped from the references and counted.
- **Prints counts only,** never a title or a body (the tests check it); progress on stderr.
- **Tests run on a fake `gh`** answering named queries from `tests/github/recording.json` (real responses' shapes and ids, recorded where the app was built, trimmed, edited for the cases the live issues lack, then made up (#7): the repository, the person, titles, bodies, milestones and field options invented, as the test file's header says). The gate stays offline; the live run is a manual check before a PR that changes the queries.

## Why and sources

- The recipe, its options, the status categories and the contracts: #354, sections 4, 10 and 11, and the spec of #358 (the owner, 2026-12-19).
- GitHub's GraphQL shapes (`planningStatuses` with `category { key state stateReason }`, the five `IssueFields` and `IssueFieldValue` kinds, options with `color` and `priority`) were introspected read-only on 2026-12-19. The limits, read 2026-12-17: sub-issues up to 100 per parent and eight levels (docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/adding-sub-issues; docs.github.com/en/rest/issues/sub-issues); blocked-by links "up to 50 issues for each relationship type", in GitHub's changelog for issue dependencies (the docs give no number).
- Settled while building (#358, 2026-12-19, the agent's calls): readable slug ids as the `ogp` fixture has them, over GitHub's node ids as the core ids (a changeset reads by eye; the node ids are kept in `ext`); inferring a missing status, over a synthetic "No status" status (the graph's states stay the repository's own); stopping on a truncated list, over paging every nested connection (GitHub's caps make it near impossible); an in-process fake `gh` (a function the script takes), over a fake executable on `PATH` (portable across Windows and Unix, no shim).
- The recording made up rather than re-recorded from a public repository (#7, 2026-12-19, the agent's call in batch mode): #6 wants no project's data in the repository, and a fresh recording would hold another real project's; renaming in place keeps every shape and id the tests rely on.
- Measured on 2026-12-19 on kdaquila/open-grand-piano: 308 issues (270 open, 38 closed, matching `gh issue list`), 1.1 MB, about 16 s.
