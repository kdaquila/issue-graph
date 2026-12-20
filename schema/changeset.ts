// `issue-graph/changeset@2`: the edits made in the app, as the net change per item, for an agent
// to carry out (.claude/rules/schema.md). changeset@2.1 adds setStatus, setType and setField (#82). Every op records the value it was made against (`base`)
// and the item's `updatedAt`, so the agent can see what changed since. The app makes no new items,
// so every op names items the snapshot has (changeset@1's `create` and `new:n` refs are gone, #9).
import { Type, type Static } from "typebox";
import { DateTime, Ext, Id, Strict, versionPattern } from "./common.ts";

export const CHANGESET_MAJOR = 2;
export const CHANGESET_MINOR = 1;

const UpdatedAt = Type.Union([DateTime, Type.Null()], {
    description: "The item's `updatedAt` in the snapshot; null where the input had none.",
});

export const SetTitle = Strict({
    op: Type.Literal("setTitle"),
    item: Id,
    title: Type.String({ minLength: 1 }),
    base: Strict({ title: Type.String() }),
    updatedAt: UpdatedAt,
});

export const SetBody = Strict({
    op: Type.Literal("setBody"),
    item: Id,
    body: Type.String(),
    base: Strict({ body: Type.Union([Type.String(), Type.Null()]) }),
    updatedAt: UpdatedAt,
});

export const SetParent = Strict({
    op: Type.Literal("setParent"),
    item: Id,
    parent: Type.Union([Id, Type.Null()]),
    base: Strict({ parent: Type.Union([Id, Type.Null()]) }),
    updatedAt: UpdatedAt,
});

const BlockerBase = Strict({ blockedBy: Type.Array(Id, { uniqueItems: true }) });

export const AddBlocker = Strict({
    op: Type.Literal("addBlocker"),
    item: Id,
    blocker: Id,
    base: BlockerBase,
    updatedAt: UpdatedAt,
});

export const RemoveBlocker = Strict({
    op: Type.Literal("removeBlocker"),
    item: Id,
    blocker: Id,
    base: BlockerBase,
    updatedAt: UpdatedAt,
});

/** Since changeset@2.1 (#82): sets an item's status, one of the input's `meta.statuses`. */
export const SetStatus = Strict(
    {
        op: Type.Literal("setStatus"),
        item: Id,
        status: Id,
        base: Strict({ status: Type.Union([Id, Type.Null()]) }),
        updatedAt: UpdatedAt,
    },
    "Since changeset@2.1: sets the item's status to one of the input's statuses (by its id).",
);

/** Since changeset@2.1 (#82): sets an item's type, one of the input's `meta.types`, or none. */
export const SetType = Strict(
    {
        op: Type.Literal("setType"),
        item: Id,
        type: Type.Union([Id, Type.Null()]),
        base: Strict({ type: Type.Union([Id, Type.Null()]) }),
        updatedAt: UpdatedAt,
    },
    "Since changeset@2.1: sets the item's type to one of the input's types (by its id), or clears it (null).",
);

const FieldOpValue = Type.Union([Type.String(), Type.Number(), Type.Array(Type.String()), Type.Null()]);

/** Since changeset@2.1 (#82): sets one of an item's field values, as the input holds them, or clears it. */
export const SetField = Strict(
    {
        op: Type.Literal("setField"),
        item: Id,
        field: Id,
        value: FieldOpValue,
        base: Strict({ value: FieldOpValue }),
        updatedAt: UpdatedAt,
    },
    "Since changeset@2.1: sets the item's value of one of the input's fields (by its id), as the input writes values (an option's id, option ids, a date, a number, text), or clears it (null).",
);

/** Each op's schema, by its `op` name. */
export const OPS = {
    setTitle: SetTitle,
    setBody: SetBody,
    setParent: SetParent,
    addBlocker: AddBlocker,
    removeBlocker: RemoveBlocker,
    setStatus: SetStatus,
    setType: SetType,
    setField: SetField,
} as const;

export type OpName = keyof typeof OPS;

/**
 * The minor version each op came in at, where it's later than 2.0: a document naming an older
 * minor refuses it, since a reader of that minor wouldn't know it (#82).
 */
export const OP_SINCE: Partial<Record<OpName, number>> = { setStatus: 1, setType: 1, setField: 1 };

export const Op = Type.Union([SetTitle, SetBody, SetParent, AddBlocker, RemoveBlocker, SetStatus, SetType, SetField]);

export const ChangesetSource = Strict(
    {
        kind: Type.Optional(Type.String({ minLength: 1 })),
        name: Type.Optional(Type.String({ minLength: 1 })),
        url: Type.Optional(Type.String()),
    },
    "The source the edits were made against, as the input named it.",
);

export const Changeset = Strict(
    {
        schema: Type.String({ pattern: versionPattern("changeset", CHANGESET_MAJOR) }),
        id: Type.String({ minLength: 1, description: "This changeset's own id, such as a UUID." }),
        createdAt: Type.Optional(DateTime),
        source: ChangesetSource,
        base: Strict({ asOf: DateTime }, "The snapshot the edits were made against."),
        ops: Type.Array(Op),
        ext: Type.Optional(Ext),
    },
    "issue-graph/changeset@2: edits made in Issue Graph, as the net change per item, for an agent to carry out.",
);

export type Changeset = Static<typeof Changeset>;
export type Op = Static<typeof Op>;
