# Applying a changeset

Issue Graph never writes to a tracker. Edits made in it are exported as an `issue-graph/changeset@1` document, and an AI agent with the user's own login carries them out. This page is that agent's contract, for any tracker, then the GitHub mutations. The formal definition is [schema/changeset.schema.json](../schema/changeset.schema.json), generated from [schema/changeset.ts](../schema/changeset.ts).

A changeset holds the net change per item, each op on an existing item with the value it was made against (`base`) and the item's `updatedAt` in the snapshot:

| Op              | What it does                                                                                      |
| --------------- | ------------------------------------------------------------------------------------------------- |
| `create`        | Makes a new item, `ref` `new:n`, with a title and a body. Its parent and links are their own ops. |
| `setTitle`      | Sets an item's title.                                                                             |
| `setBody`       | Sets an item's body.                                                                              |
| `setParent`     | Moves an item under a new parent, or (`parent: null`) to the top.                                 |
| `addBlocker`    | Records that `item` waits on `blocker`.                                                           |
| `removeBlocker` | Removes that link.                                                                                |

`setStatus` and `setField` are reserved: changeset@1.0 refuses them.

## The contract

1. **Read the changeset and validate it:** `npm run issue-graph -- validate <file>`, from the app's folder (or `node <app>/src/cli/main.ts validate <file>`). Check its `source` names the project you're about to write to; stop if it doesn't.
2. **Fetch each touched item** (every existing id an op names, as `item`, `parent` or `blocker`) as it is now. **Flag** each op whose item's `updatedAt` differs from the op's, or whose `base` no longer matches the item's current value: someone changed it since the snapshot. An op whose change is already there (the title already set, the link already present) is **done**, and is skipped.
3. **Show the plan and get a go-ahead:** every op in the order below, with its diff (old and new title; the body as a diff; the parent's old and new; the link), the flagged ones marked with what changed, the done ones marked done. Nothing is written before the user says go. If they drop the flagged ops, leave those out.
4. **Apply, in this order:**
    1. the creates, noting each `new:n`'s new id;
    2. the titles and bodies;
    3. the removals: each `removeBlocker`, and each `setParent` to null;
    4. the other `setParent`s, top-down (an item's own move before its children's), so a level limit is checked against the new tree;
    5. the `addBlocker`s.

    Each op is idempotent: before each one, skip it if its change is already there. Keep a journal beside the changeset (`<changeset>.journal.json`: each `new:n`'s id, and the ops done), so a rerun after a failure resumes rather than creating twice. There is no rollback.

5. **Stop at the first failure,** and say what's done, what failed (with the tracker's message) and what's left. A rerun picks up from the journal.
6. **Refetch** with the producer, so the page shows the tracker as it now is, and say how many ops landed.

## GitHub

Ids: an item's id is its issue number in the repository the input came from, or `owner/name#n` for one elsewhere; its node id is the input's `ext.github.nodeId`, or `repository(owner, name) { issue(number) { id } }`. Read a touched issue with `gh api graphql`:

```graphql
query ($owner: String!, $name: String!, $number: Int!) {
    repository(owner: $owner, name: $name) {
        issue(number: $number) {
            id
            title
            body
            updatedAt
            parent {
                id
                number
            }
            blockedBy(first: 50) {
                nodes {
                    id
                    number
                }
            }
        }
    }
}
```

The mutations, each through `gh api graphql`:

| Op                      | Mutation                                                                                                                                           |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `create`                | `createIssue(input: { repositoryId, title, body })`, returning `issue { id number url }`; the repository's id is `repository(owner, name) { id }`. |
| `setTitle`, `setBody`   | `updateIssue(input: { id, title })`, or `{ id, body }`.                                                                                            |
| `setParent` to a parent | `addSubIssue(input: { issueId: <parent>, subIssueId: <item>, replaceParent: true })`; the new sub-issue goes last among its siblings.              |
| `setParent` to null     | `removeSubIssue(input: { issueId: <old parent>, subIssueId: <item> })`.                                                                            |
| `addBlocker`            | `addBlockedBy(input: { issueId: <item>, blockingIssueId: <blocker> })`.                                                                            |
| `removeBlocker`         | `removeBlockedBy(input: { issueId: <item>, blockingIssueId: <blocker> })`.                                                                         |

GitHub's limits refuse what would break them: 8 levels of sub-issues, 100 per parent, 50 blocked-by links each way. A repository with stricter conventions of its own (fewer levels) checks them before writing; a repository's helper that keeps such guards is the better road than raw mutations, where there is one.
