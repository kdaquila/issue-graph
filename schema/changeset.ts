// `issue-graph/changeset@1`: the edits made in the app, as the net change per item, for an agent
// to carry out (.claude/rules/schema.md). Every op on an item that exists records the value it
// was made against (`base`) and the item's `updatedAt`, so the agent can see what changed since.
import { Type, type Static } from "typebox";
import { DateTime, Ext, Id, Strict, versionPattern } from "./common.ts";

export const CHANGESET_MAJOR = 1;
export const CHANGESET_MINOR = 0;

/** A new item's ref within one changeset: `new:1`, `new:2`, … */
export const NEW_REF_PATTERN = "^new:[1-9][0-9]*$";
export const NewRef = Type.String({ pattern: NEW_REF_PATTERN, description: "A new item, such as `new:1`." });

/** An existing item's id, or a new item's ref. */
export const ItemRef = Type.String({ minLength: 1, description: "An item's id, or a new item's `new:n`." });

const UpdatedAt = Type.Union([DateTime, Type.Null()], {
    description: "The item's `updatedAt` in the snapshot; null for a new item or where the input had none.",
});

export const Create = Strict(
    {
        op: Type.Literal("create"),
        ref: NewRef,
        title: Type.String({ minLength: 1 }),
        body: Type.String(),
    },
    "Make a new item. Its parent and links are their own ops, naming its ref.",
);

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
    item: ItemRef,
    parent: Type.Union([ItemRef, Type.Null()]),
    base: Strict({ parent: Type.Union([Id, Type.Null()]) }),
    updatedAt: UpdatedAt,
});

const BlockerBase = Strict({ blockedBy: Type.Array(Id, { uniqueItems: true }) });

export const AddBlocker = Strict({
    op: Type.Literal("addBlocker"),
    item: ItemRef,
    blocker: ItemRef,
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

/** Reserved for a later version: the shape is fixed now, but changeset@1.0 refuses it. */
export const SetStatus = Strict(
    {
        op: Type.Literal("setStatus"),
        item: ItemRef,
        status: Id,
        base: Strict({ status: Type.Union([Id, Type.Null()]) }),
        updatedAt: UpdatedAt,
    },
    "Reserved: not accepted in changeset@1.0.",
);

/** Reserved for a later version: the shape is fixed now, but changeset@1.0 refuses it. */
export const SetField = Strict(
    {
        op: Type.Literal("setField"),
        item: ItemRef,
        field: Id,
        value: Type.Union([Type.String(), Type.Number(), Type.Array(Type.String()), Type.Null()]),
        base: Strict({ value: Type.Union([Type.String(), Type.Number(), Type.Array(Type.String()), Type.Null()]) }),
        updatedAt: UpdatedAt,
    },
    "Reserved: not accepted in changeset@1.0.",
);

/** Each op's schema, by its `op` name. */
export const OPS = {
    create: Create,
    setTitle: SetTitle,
    setBody: SetBody,
    setParent: SetParent,
    addBlocker: AddBlocker,
    removeBlocker: RemoveBlocker,
    setStatus: SetStatus,
    setField: SetField,
} as const;

export type OpName = keyof typeof OPS;

/** The ops changeset@1.0 refuses, though the schema gives their shape. */
export const RESERVED_OPS: readonly OpName[] = ["setStatus", "setField"];

export const Op = Type.Union([Create, SetTitle, SetBody, SetParent, AddBlocker, RemoveBlocker, SetStatus, SetField]);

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
    "issue-graph/changeset@1: edits made in Issue Graph, as the net change per item, for an agent to carry out.",
);

export type Changeset = Static<typeof Changeset>;
export type Op = Static<typeof Op>;
