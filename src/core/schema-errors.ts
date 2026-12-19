// TypeBox's schema errors, as plain sentences with JSON paths. A union's branch errors are folded
// into one sentence saying what the value may be; strictness errors say where extras belong.
import type { TSchema } from "typebox";
import { Value } from "typebox/value";
import { jsonPath, pointerSegments, type Problem, type Segment } from "./problems.ts";

interface SchemaError {
    keyword: string;
    schemaPath: string;
    instancePath: string;
    params: Record<string, unknown>;
    message: string;
}

type JsonSchema = Record<string, unknown>;

/** The schema at a schema path such as `#/properties/items/items`, within the root schema. */
function resolve(root: TSchema, schemaPath: string): JsonSchema | undefined {
    let node: unknown = root;
    for (const s of schemaPath.replace(/^#\/?/, "").split("/")) {
        if (s === "") continue;
        if (node === null || typeof node !== "object") return undefined;
        node = (node as Record<string, unknown>)[s.replace(/~1/g, "/").replace(/~0/g, "~")];
    }
    return node !== null && typeof node === "object" ? (node as JsonSchema) : undefined;
}

const TYPE_NAMES: Record<string, string> = {
    string: "a string",
    number: "a number",
    integer: "a whole number",
    boolean: "true or false",
    null: "null",
    array: "a list",
    object: "an object",
};

const FORMAT_NAMES: Record<string, string> = {
    "date-time": "a date and time such as 2026-12-19T08:40:00Z",
    date: "a date such as 2026-12-19",
};

/** What a schema accepts, in a few words: "a string or null", `"open", "active" or "closed"`. */
export function describe(schema: JsonSchema | undefined): string {
    if (schema === undefined) return "something else";
    if ("const" in schema) return JSON.stringify(schema["const"]);
    const anyOf = schema["anyOf"];
    if (Array.isArray(anyOf)) return orList(anyOf.map((s) => describe(s as JsonSchema)));
    const format = schema["format"];
    if (typeof format === "string" && format in FORMAT_NAMES) return FORMAT_NAMES[format] ?? format;
    const type = schema["type"];
    if (type === "array") {
        const items = schema["items"] as JsonSchema | undefined;
        return items === undefined ? "a list" : `a list of ${plural(describe(items))}`;
    }
    if (typeof type === "string") return TYPE_NAMES[type] ?? type;
    return "something else";
}

function plural(what: string): string {
    return what.replace(/^an? (\w+)/, "$1s");
}

function orList(parts: string[]): string {
    const unique = [...new Set(parts)];
    if (unique.length <= 1) return unique[0] ?? "";
    return `${unique.slice(0, -1).join(", ")} or ${unique.at(-1)}`;
}

function capital(s: string): string {
    return s.charAt(0).toUpperCase() + s.slice(1);
}

/** One sentence for one error, without its path. */
function sentence(error: SchemaError, segments: readonly Segment[]): string {
    const p = error.params;
    switch (error.keyword) {
        case "type":
            return `Should be ${TYPE_NAMES[String(p["type"])] ?? String(p["type"])}.`;
        case "format":
            return `Should be ${FORMAT_NAMES[String(p["format"])] ?? `in the format ${String(p["format"])}`}.`;
        case "const":
            return `Should be ${JSON.stringify(p["allowedValue"])}.`;
        case "minLength":
            return Number(p["limit"]) === 1
                ? "Should not be empty."
                : `Should be at least ${String(p["limit"])} characters.`;
        case "minItems":
            return `Should have at least ${String(p["limit"])} ${Number(p["limit"]) === 1 ? "entry" : "entries"}.`;
        case "minimum":
            return `Should be at least ${String(p["limit"])}.`;
        case "uniqueItems":
            return "Has the same entry twice.";
        case "pattern":
            if (segments.at(-1) === "ref") return "Should be a new item's ref, such as new:1.";
            return `Should match the pattern ${String(p["pattern"])}.`;
        default:
            return capital(`${error.message}.`);
    }
}

/** The problems TypeBox finds checking `value` against `schema`, under the path `prefix`. */
export function schemaProblems(schema: TSchema, value: unknown, prefix: readonly Segment[] = []): Problem[] {
    const errors = [...Value.Errors(schema, value)] as SchemaError[];
    // A union's own error stands for its branches' errors: drop those.
    const unions = errors.filter((e) => e.keyword === "anyOf").map((e) => `${e.schemaPath}/anyOf/`);
    const kept = errors.filter((e) => e.keyword !== "boolean" && !unions.some((u) => e.schemaPath.startsWith(u)));

    const problems: Problem[] = [];
    for (const error of kept) {
        const at = [...prefix, ...pointerSegments(error.instancePath)];
        if (error.keyword === "required") {
            for (const key of (error.params["requiredProperties"] as string[] | undefined) ?? []) {
                problems.push({ path: jsonPath([...at, key]), message: "Required, but missing." });
            }
        } else if (error.keyword === "additionalProperties") {
            const inExt = at.at(-1) === "ext";
            for (const key of (error.params["additionalProperties"] as string[] | undefined) ?? []) {
                problems.push({
                    path: jsonPath([...at, key]),
                    message: inExt
                        ? "Not a namespace: `ext` takes lower-case namespaces such as `github`, each holding an object."
                        : "Unknown key: this object takes only its own keys. Put extras under `ext`, in a namespace.",
                });
            }
        } else if (error.keyword === "anyOf") {
            problems.push({
                path: jsonPath(at),
                message: `Should be ${describe(resolve(schema, error.schemaPath))}.`,
            });
        } else {
            problems.push({ path: jsonPath(at), message: sentence(error, at) });
        }
    }
    return problems;
}
