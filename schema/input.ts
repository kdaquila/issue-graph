// `issue-graph/input@2`: the issues the app reads, with the metadata that gives them meaning.
// Source-neutral: ids are strings and every enum is ours (.claude/rules/schema.md).
import { Type, type Static } from "typebox";
import { DateOnly, DateTime, Ext, Id, Strict, versionPattern } from "./common.ts";

export const INPUT_MAJOR = 2;
export const INPUT_MINOR = 1;

export const Limits = Strict(
    {
        maxDepth: Type.Optional(Type.Integer({ minimum: 1 })),
        maxChildren: Type.Optional(Type.Integer({ minimum: 1 })),
        maxLinks: Type.Optional(Type.Integer({ minimum: 1 })),
    },
    "The source's own limits, as facts the producer reports: nesting depth, children per item, links per item.",
);

export const Source = Strict(
    {
        kind: Type.Optional(Type.String({ minLength: 1, description: "The tracker, such as `github`." })),
        name: Type.Optional(Type.String({ minLength: 1, description: "The project within it, such as `owner/repo`." })),
        url: Type.Optional(Type.String()),
        asOf: DateTime,
        producer: Type.Optional(Type.String({ description: "What wrote the file, with its version." })),
        limits: Type.Optional(Limits),
    },
    "Where the items come from, and when they were read.",
);

export const StatusCategory = Type.Union([Type.Literal("open"), Type.Literal("active"), Type.Literal("closed")], {
    description: "open: not started; active: being worked on; closed: done, or won't be.",
});

export const Status = Strict({
    id: Id,
    name: Type.String({ minLength: 1 }),
    category: StatusCategory,
    color: Type.Optional(Type.String()),
    ext: Type.Optional(Ext),
});

export const ItemType = Strict({
    id: Id,
    name: Type.String({ minLength: 1 }),
    color: Type.Optional(Type.String()),
    ext: Type.Optional(Ext),
});

export const FieldKind = Type.Union([
    Type.Literal("single"),
    Type.Literal("multi"),
    Type.Literal("date"),
    Type.Literal("number"),
    Type.Literal("text"),
]);

export const FieldOption = Strict({
    id: Id,
    name: Type.String({ minLength: 1 }),
    color: Type.Optional(Type.String()),
    description: Type.Optional(Type.String()),
});

export const Field = Strict(
    {
        id: Id,
        name: Type.String({ minLength: 1 }),
        kind: FieldKind,
        options: Type.Optional(
            Type.Array(FieldOption, { description: "For single and multi fields only, in their defined order." }),
        ),
        ext: Type.Optional(Ext),
    },
    "A field items carry values of. Options belong to single and multi fields, in their defined order.",
);

export const Label = Strict({
    id: Id,
    name: Type.String({ minLength: 1 }),
    color: Type.Optional(Type.String()),
    description: Type.Optional(Type.String()),
});

export const Person = Strict({
    id: Id,
    name: Type.String({ minLength: 1 }),
    url: Type.Optional(Type.String()),
});

export const Milestone = Strict({
    id: Id,
    name: Type.String({ minLength: 1 }),
    dueOn: Type.Optional(DateOnly),
    closed: Type.Optional(Type.Boolean()),
});

export const Meta = Strict({
    statuses: Type.Array(Status, { minItems: 1 }),
    types: Type.Optional(Type.Array(ItemType)),
    fields: Type.Optional(Type.Array(Field)),
    labels: Type.Optional(Type.Array(Label)),
    people: Type.Optional(Type.Array(Person)),
    milestones: Type.Optional(Type.Array(Milestone)),
});

export const FieldValue = Type.Union([Type.String(), Type.Number(), Type.Array(Type.String(), { uniqueItems: true })], {
    description:
        "single: an option's id; multi: option ids; date: a date such as 2026-12-19; number: a number; text: a string.",
});

const Ids = Type.Array(Id, { uniqueItems: true });

export const ExternalRel = Type.Union([Type.Literal("parent"), Type.Literal("child"), Type.Literal("blockedBy")], {
    description: "How the item relates to it: its parent, one of its children, or one of its blockers.",
});

export const ExternalLink = Strict(
    {
        rel: ExternalRel,
        key: Type.String({ minLength: 1, description: "How people refer to it, such as `owner/repo#12`." }),
        url: Type.Optional(Type.String()),
    },
    "A link to something outside the input, such as an issue in another repository: shown as text, never drawn.",
);

export const Item = Strict({
    id: Id,
    key: Type.Optional(Type.String({ description: "How people refer to it, such as `#312` or `PROJ-12`." })),
    title: Type.String(),
    body: Type.Optional(Type.String()),
    url: Type.Optional(Type.String()),
    status: Id,
    type: Type.Optional(Type.Union([Id, Type.Null()])),
    parent: Type.Union([Id, Type.Null()]),
    rank: Type.Optional(Type.Number({ description: "Its place among its parent's children." })),
    blockedBy: Ids,
    external: Type.Optional(
        Type.Array(ExternalLink, {
            description:
                "Links to things outside the input (since input@2.1). They aren't items: no card, no arrow, no reference to resolve.",
        }),
    ),
    fields: Type.Optional(
        Type.Record(Type.String({ minLength: 1 }), FieldValue, {
            additionalProperties: false,
            description: "Values by field id.",
        }),
    ),
    labels: Type.Optional(Ids),
    assignees: Type.Optional(Ids),
    milestone: Type.Optional(Type.Union([Id, Type.Null()])),
    author: Type.Optional(Type.Union([Id, Type.Null()])),
    createdAt: Type.Optional(DateTime),
    updatedAt: Type.Optional(DateTime),
    closedAt: Type.Optional(Type.Union([DateTime, Type.Null()])),
    ext: Type.Optional(Ext),
});

export const Input = Strict(
    {
        schema: Type.String({ pattern: versionPattern("input", INPUT_MAJOR) }),
        source: Source,
        meta: Meta,
        items: Type.Array(Item),
        ext: Type.Optional(Ext),
    },
    "issue-graph/input@2: the issues Issue Graph reads, and the metadata that gives them meaning.",
);

export type Input = Static<typeof Input>;
export type Item = Static<typeof Item>;
export type Status = Static<typeof Status>;
export type Field = Static<typeof Field>;
export type FieldValue = Static<typeof FieldValue>;
export type ExternalLink = Static<typeof ExternalLink>;
export type StatusCategory = Static<typeof StatusCategory>;
