# The changeset format

Issue Graph never writes to a tracker. Edits made in it are exported as an `issue-graph/changeset@1` document, which the user hands to an agent like any other request about issues; the agent carries it out with the project's own skills, or its own judgement and the user's login (on GitHub, `gh`). This page says what a changeset means, not how to carry it out. The formal definition is [schema/changeset.schema.json](../schema/changeset.schema.json), generated from [schema/changeset.ts](../schema/changeset.ts); `npm run issue-graph -- validate <file>` checks one.

A changeset's `source` names the snapshot it was made against (the same `source` as the input's). It holds the net change per item: each op on an existing item carries the value it was made against (`base`) and the item's `updatedAt` in the snapshot, so a difference from the item as it is now means someone changed it since.

| Op              | What it does                                                                                      |
| --------------- | ------------------------------------------------------------------------------------------------- |
| `create`        | Makes a new item, `ref` `new:n`, with a title and a body. Its parent and links are their own ops. |
| `setTitle`      | Sets an item's title.                                                                             |
| `setBody`       | Sets an item's body.                                                                              |
| `setParent`     | Moves an item under a new parent, or (`parent: null`) to the top.                                 |
| `addBlocker`    | Records that `item` waits on `blocker`.                                                           |
| `removeBlocker` | Removes that link.                                                                                |

A `new:n` anywhere in the changeset names the item its `create` makes. `setStatus` and `setField` are reserved: changeset@1.0 refuses them.

## Ids on GitHub

In an input from the GitHub recipe, an item's id is its issue number in the repository the input came from, or `owner/name#n` for one elsewhere; its node id is the input's `ext.github.nodeId`. A parent is a sub-issue's parent, and a blocker a blocked-by link.
