# The changeset format

Issue Graph never writes to a tracker. Edits made in it are exported as an `issue-graph/changeset@2` document, which the user hands to an agent like any other request about issues; the agent carries it out with the project's own skills, or its own judgement and the user's login (on GitHub, `gh`). This page says what a changeset means, not how to carry it out. The formal definition is [schema/changeset.schema.json](../schema/changeset.schema.json), generated from [schema/changeset.ts](../schema/changeset.ts); `npm run issue-graph -- validate <file>` checks one.

A changeset's `source` names the snapshot it was made against (the same `source` as the input's). It holds the net change per item: each op on an existing item carries the value it was made against (`base`) and the item's `updatedAt` in the snapshot, so a difference from the item as it is now means someone changed it since. Every op names items the snapshot has: the app makes no new items (changeset@1's `create` and its `new:n` refs are gone).

| Op              | What it does                                                                                                                                                               |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `setTitle`      | Sets an item's title.                                                                                                                                                      |
| `setBody`       | Sets an item's body.                                                                                                                                                       |
| `setParent`     | Moves an item under a new parent, or (`parent: null`) to the top.                                                                                                          |
| `addBlocker`    | Records that `item` waits on `blocker`.                                                                                                                                    |
| `removeBlocker` | Removes that link.                                                                                                                                                         |
| `setStatus`     | Sets the item's status, one of the input's `meta.statuses` (since 2.1).                                                                                                    |
| `setType`       | Sets the item's type, one of `meta.types`, or clears it (`null`) (since 2.1).                                                                                              |
| `setField`      | Sets one field's value, as the input writes values (an option's id, a list of option ids, a date such as `2026-12-19`, a number, text), or clears it (`null`) (since 2.1). |

The app writes `changeset@2.1`. A document naming `2.0` can't hold the three ops 2.1 added. Statuses, types, fields and options are named by the **input's** ids: look them up in the snapshot the changeset was made against (its `meta`) to find the tracker's own.

## Ids on GitHub

In an input from the GitHub recipe, an item's id is its issue number in the repository the input came from (the only one an input holds); its node id is the input's `ext.github.nodeId`. A parent is a sub-issue's parent, and a blocker a blocked-by link. An issue whose parent is in another repository has `parent: null` and that parent in its `external` list: a `setParent` on it, with `base: null`, replaces a parent the issue does have on GitHub.

On GitHub, the snapshot's `meta` holds the node ids the new ops need (read from GitHub's GraphQL schema, 2026-12-20; statuses and issue fields were in public preview then):

- **`setStatus`:** the status's `ext.github.id` is a planning status's id; GitHub's `setIssueStatus` mutation (`issueId`, `statusId`) sets it, closing or reopening the issue as the status's category calls for.
- **`setType`:** the type's `ext.github.id` is an issue type's id; `updateIssueIssueType` (`issueId`, `issueTypeId`, which may be null to clear it) sets it.
- **`setField`:** the field's `ext.github.id` is an issue field's id; `setIssueFieldValue` (`issueId`, `issueFields: [{ fieldId, … }]`) sets it with `singleSelectOptionId`, `multiSelectOptionIds`, `dateValue`, `numberValue` or `textValue`, or clears it with `delete: true`. The input keeps an option by its name, not its GitHub id: find the option of that name on the field (`IssueFieldSingleSelect`'s or `IssueFieldMultiSelect`'s `options`).
