// Building blocks of the input's schema. Every core object is strict (no keys but its own); extras go
// in an `ext` bag, keyed by a namespace such as "github" (.claude/rules/schema.md).
import { Type, type TProperties } from "typebox";

/** A strict object: unknown keys are refused. */
export function Strict<P extends TProperties>(properties: P, description?: string) {
    return Type.Object(properties, {
        additionalProperties: false,
        ...(description === undefined ? {} : { description }),
    });
}

/** An id: any non-empty string. The source's ids are kept as they are. */
export const Id = Type.String({ minLength: 1 });

/** A moment in time, in RFC 3339 (ISO 8601) form, such as "2026-12-19T08:40:00Z". */
export const DateTime = Type.String({ format: "date-time" });

/** A calendar date, such as "2026-12-19". */
export const DateOnly = Type.String({ format: "date" });

/** Extras that aren't part of the core, under a namespace each: `{ "github": { "nodeId": "…" } }`. */
export const Ext = Type.Record(
    Type.String({ pattern: "^[a-z][a-z0-9-]*$" }),
    Type.Object({}, { additionalProperties: true }),
    {
        additionalProperties: false,
        description: "Extras outside the core, each under a lower-case namespace such as `github`.",
    },
);

/** A `schema` value's pattern: the document's kind and its `major.minor` version. */
export function versionPattern(kind: string, major: number): string {
    return `^issue-graph/${kind}@${major}\\.(0|[1-9][0-9]*)$`;
}
