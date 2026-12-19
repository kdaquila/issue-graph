// The validator: a document's version, then its schema, then the semantic checks the schema can't
// express (.claude/rules/schema.md). Plain TypeScript: no DOM, no network.
import { Value } from "typebox/value";
import { Changeset, CHANGESET_MAJOR, NEW_REF_PATTERN, OPS, RESERVED_OPS, type OpName } from "../../schema/changeset.ts";
import { DateOnly } from "../../schema/common.ts";
import { Input, INPUT_MAJOR, type Field } from "../../schema/input.ts";
import { jsonPath, type Problem, type Segment } from "./problems.ts";
import { schemaProblems } from "./schema-errors.ts";

export type { Problem } from "./problems.ts";
export type DocumentKind = "input" | "changeset";

/** A document's kind and version, from its `schema` value. */
export interface Version {
    readonly kind: DocumentKind;
    readonly major: number;
    readonly minor: number;
}

/** A valid document, typed, with its version; or the problems that refuse it. */
export type Validation<T> = { ok: true; doc: T; version: Version } | { ok: false; problems: Problem[] };

const MAJORS: Record<DocumentKind, number> = { input: INPUT_MAJOR, changeset: CHANGESET_MAJOR };
const SCHEMA_VALUE = /^issue-graph\/(input|changeset)@(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/;

function fail(path: readonly Segment[], message: string): { ok: false; problems: Problem[] } {
    return { ok: false, problems: [{ path: jsonPath(path), message }] };
}

/** Text as JSON, or one problem saying it isn't. */
export function parseJson(text: string): { ok: true; value: unknown } | { ok: false; problems: Problem[] } {
    try {
        return { ok: true, value: JSON.parse(text) as unknown };
    } catch (e) {
        return fail([], `Not JSON: ${e instanceof Error ? e.message : String(e)}.`);
    }
}

/**
 * The document's kind and version, read from its `schema`; or the one problem that refuses it.
 * Another major version is refused in one line: there's no negotiation and no migration.
 */
export function readVersion(
    doc: unknown,
    expected?: DocumentKind,
): { ok: true; version: Version } | { ok: false; problems: Problem[] } {
    const wanted =
        expected === undefined
            ? "issue-graph/input@1.0 or issue-graph/changeset@1.0"
            : `issue-graph/${expected}@${MAJORS[expected]}.0`;
    if (doc === null || typeof doc !== "object" || Array.isArray(doc)) {
        return fail([], `Not an Issue Graph document: it should be a JSON object whose \`schema\` is ${wanted}.`);
    }
    const value = (doc as Record<string, unknown>)["schema"];
    const match = typeof value === "string" ? SCHEMA_VALUE.exec(value) : null;
    if (match === null) {
        return fail(["schema"], `Not an Issue Graph document: \`schema\` should be ${wanted}.`);
    }
    const kind = match[1] as DocumentKind;
    const version: Version = { kind, major: Number(match[2]), minor: Number(match[3]) };
    if (expected !== undefined && kind !== expected) {
        return fail(["schema"], `This is an issue-graph/${kind} document, not an issue-graph/${expected} one.`);
    }
    if (version.major !== MAJORS[kind]) {
        return fail(
            ["schema"],
            `This is ${String(value)}; this version of Issue Graph reads issue-graph/${kind} major version ${MAJORS[kind]} only.`,
        );
    }
    return { ok: true, version };
}

// --- Inputs ------------------------------------------------------------------------------------

/** Checks an input document: its version, its schema, then its semantics. */
export function validateInput(doc: unknown): Validation<Input> {
    const read = readVersion(doc, "input");
    if (!read.ok) return read;
    const schema = schemaProblems(Input, doc);
    if (schema.length > 0) return { ok: false, problems: schema };
    const input = doc as Input;
    const problems = inputProblems(input);
    return problems.length > 0 ? { ok: false, problems } : { ok: true, doc: input, version: read.version };
}

/** Every entry of a list with an id, as id → its index; a problem for each id seen before. */
function indexIds(
    list: readonly { id: string }[] | undefined,
    at: readonly Segment[],
    what: string,
    problems: Problem[],
): Map<string, number> {
    const index = new Map<string, number>();
    (list ?? []).forEach((entry, i) => {
        const first = index.get(entry.id);
        if (first !== undefined) {
            problems.push({
                path: jsonPath([...at, i, "id"]),
                message: `Duplicate ${what} id ${JSON.stringify(entry.id)}: ${jsonPath([...at, first, "id"])} has it too.`,
            });
        } else {
            index.set(entry.id, i);
        }
    });
    return index;
}

const RESOLVE = "Every reference must resolve: a producer includes everything an included item points at.";

/** The semantic checks of an input the schema has passed. */
export function inputProblems(input: Input): Problem[] {
    const problems: Problem[] = [];
    const meta = input.meta;
    const statuses = indexIds(meta.statuses, ["meta", "statuses"], "status", problems);
    const types = indexIds(meta.types, ["meta", "types"], "type", problems);
    indexIds(meta.fields, ["meta", "fields"], "field", problems);
    const labels = indexIds(meta.labels, ["meta", "labels"], "label", problems);
    const people = indexIds(meta.people, ["meta", "people"], "person", problems);
    const milestones = indexIds(meta.milestones, ["meta", "milestones"], "milestone", problems);
    const items = indexIds(input.items, ["items"], "item", problems);

    // Fields: options only on select fields, and option ids unique within a field.
    const fields = new Map<string, { field: Field; options: Set<string> }>();
    (meta.fields ?? []).forEach((field, f) => {
        const at: Segment[] = ["meta", "fields", f];
        const select = field.kind === "single" || field.kind === "multi";
        if (!select && field.options !== undefined) {
            problems.push({
                path: jsonPath([...at, "options"]),
                message: `Field ${JSON.stringify(field.name)} is a ${field.kind} field: only single and multi fields have options.`,
            });
        }
        const options = indexIds(
            field.options,
            [...at, "options"],
            `option (in field ${JSON.stringify(field.name)})`,
            problems,
        );
        if (!fields.has(field.id)) fields.set(field.id, { field, options: new Set(options.keys()) });
    });

    const sortField = input.profile?.sortField;
    if (sortField !== undefined) {
        const found = fields.get(sortField);
        if (found === undefined) {
            problems.push({
                path: jsonPath(["profile", "sortField"]),
                message: `The sort field ${JSON.stringify(sortField)} isn't one of meta.fields.`,
            });
        } else if (found.field.kind !== "single") {
            problems.push({
                path: jsonPath(["profile", "sortField"]),
                message: `The sort field ${JSON.stringify(found.field.name)} is a ${found.field.kind} field; it should be a single-select field.`,
            });
        }
    }

    input.items.forEach((item, i) => {
        const at: Segment[] = ["items", i];
        const who = `Item ${JSON.stringify(item.id)}`;
        const ref = (key: Segment[], value: string, index: Map<string, number>, what: string, where: string) => {
            if (!index.has(value)) {
                problems.push({
                    path: jsonPath([...at, ...key]),
                    message: `${who}'s ${what} ${JSON.stringify(value)} isn't ${where}. ${RESOLVE}`,
                });
            }
        };
        if (!statuses.has(item.status)) {
            problems.push({
                path: jsonPath([...at, "status"]),
                message: `${who}'s status ${JSON.stringify(item.status)} isn't one of meta.statuses.`,
            });
        }
        if (item.type != null) ref(["type"], item.type, types, "type", "one of meta.types");
        if (item.parent !== null) ref(["parent"], item.parent, items, "parent", "an item in the file");
        item.blockedBy.forEach((b, k) => ref(["blockedBy", k], b, items, "blocker", "an item in the file"));
        item.labels?.forEach((l, k) => ref(["labels", k], l, labels, "label", "one of meta.labels"));
        item.assignees?.forEach((p, k) => ref(["assignees", k], p, people, "assignee", "one of meta.people"));
        if (item.author != null) ref(["author"], item.author, people, "author", "one of meta.people");
        if (item.milestone != null)
            ref(["milestone"], item.milestone, milestones, "milestone", "one of meta.milestones");

        for (const [fieldId, value] of Object.entries(item.fields ?? {})) {
            const path = jsonPath([...at, "fields", fieldId]);
            const known = fields.get(fieldId);
            if (known === undefined) {
                problems.push({
                    path,
                    message: `${who} has a value for field ${JSON.stringify(fieldId)}, which isn't one of meta.fields.`,
                });
                continue;
            }
            const problem = fieldValueProblem(known.field, known.options, value);
            if (problem !== undefined) problems.push({ path, message: `${who}: ${problem}` });
        }
    });

    problems.push(...parentLoops(input));
    return problems;
}

/** What's wrong with a field's value, if anything. */
function fieldValueProblem(field: Field, options: Set<string>, value: unknown): string | undefined {
    const name = JSON.stringify(field.name);
    const notAnOption = (v: string) => `field ${name} has no option ${JSON.stringify(v)}.`;
    switch (field.kind) {
        case "single":
            if (typeof value !== "string")
                return `field ${name} is a single-select field, so its value should be one option's id.`;
            return options.has(value) ? undefined : notAnOption(value);
        case "multi": {
            if (!Array.isArray(value))
                return `field ${name} is a multi-select field, so its value should be a list of option ids.`;
            const missing = (value as string[]).find((v) => !options.has(v));
            return missing === undefined ? undefined : notAnOption(missing);
        }
        case "date":
            return Value.Check(DateOnly, value)
                ? undefined
                : `field ${name} is a date field, so its value should be a date such as 2026-12-19.`;
        case "number":
            return typeof value === "number"
                ? undefined
                : `field ${name} is a number field, so its value should be a number.`;
        case "text":
            return typeof value === "string"
                ? undefined
                : `field ${name} is a text field, so its value should be a string.`;
    }
}

/** A problem for each loop in the parent chains, reported once, at its first item in the file. */
function parentLoops(input: Input): Problem[] {
    const index = new Map<string, number>();
    input.items.forEach((item, i) => {
        if (!index.has(item.id)) index.set(item.id, i);
    });
    const problems: Problem[] = [];
    const settled = new Set<string>(); // ids whose chain is known to end, or whose loop is reported
    for (const start of input.items) {
        const chain: string[] = [];
        const onChain = new Map<string, number>();
        let id: string | null = start.id;
        while (id !== null && !settled.has(id)) {
            const seen = onChain.get(id);
            if (seen !== undefined) {
                const loop = chain.slice(seen);
                const first = loop.reduce((a, b) => ((index.get(a) ?? 0) <= (index.get(b) ?? 0) ? a : b));
                const from = loop.indexOf(first);
                const ordered = [...loop.slice(from), ...loop.slice(0, from), first];
                problems.push({
                    path: jsonPath(["items", index.get(first) ?? 0, "parent"]),
                    message: `The parent chain loops: ${ordered.map((x) => JSON.stringify(x)).join(" → ")}.`,
                });
                break;
            }
            onChain.set(id, chain.length);
            chain.push(id);
            const at = index.get(id);
            id = at === undefined ? null : (input.items[at]?.parent ?? null);
        }
        for (const c of chain) settled.add(c);
    }
    return problems;
}

// --- Changesets --------------------------------------------------------------------------------

const NEW_REF = new RegExp(NEW_REF_PATTERN);
const OP_NAMES = Object.keys(OPS) as OpName[];

/**
 * Checks a changeset on its own: its version, its schema (op by op, so each op's problems are its
 * own), the reserved ops, and its `new:n` refs. Checking it against a snapshot is applyOps' job.
 */
export function validateChangeset(doc: unknown): Validation<Changeset> {
    const read = readVersion(doc, "changeset");
    if (!read.ok) return read;
    const record = doc as Record<string, unknown>;
    const ops = record["ops"];
    // The ops are checked one by one below, so the envelope is checked with none, unless `ops` isn't a list.
    const problems = schemaProblems(Changeset, Array.isArray(ops) ? { ...record, ops: [] } : record);
    if (Array.isArray(ops)) {
        ops.forEach((op: unknown, i) => {
            const name = op !== null && typeof op === "object" ? (op as Record<string, unknown>)["op"] : undefined;
            if (typeof name !== "string" || !OP_NAMES.includes(name as OpName)) {
                problems.push({
                    path: jsonPath(["ops", i, "op"]),
                    message: `Unknown op ${JSON.stringify(name ?? null)}: the ops are ${OP_NAMES.filter((n) => !RESERVED_OPS.includes(n)).join(", ")}.`,
                });
                return;
            }
            problems.push(...schemaProblems(OPS[name as OpName], op, ["ops", i]));
        });
    }
    if (problems.length > 0) return { ok: false, problems };
    const changeset = doc as Changeset;
    const semantic = changesetProblems(changeset);
    return semantic.length > 0
        ? { ok: false, problems: semantic }
        : { ok: true, doc: changeset, version: read.version };
}

/** The checks of a changeset the schema has passed, without its snapshot. */
export function changesetProblems(changeset: Changeset): Problem[] {
    const problems: Problem[] = [];
    const created = new Map<string, number>();
    changeset.ops.forEach((op, i) => {
        if (op.op !== "create") return;
        const first = created.get(op.ref);
        if (first !== undefined) {
            problems.push({
                path: jsonPath(["ops", i, "ref"]),
                message: `${op.ref} is created twice: ${jsonPath(["ops", first, "ref"])} creates it too.`,
            });
        } else {
            created.set(op.ref, i);
        }
    });

    const seen = new Map<string, number>(); // one net op per item and kind (per link for links)
    changeset.ops.forEach((op, i) => {
        const at: Segment[] = ["ops", i];
        if (RESERVED_OPS.includes(op.op)) {
            problems.push({
                path: jsonPath([...at, "op"]),
                message: `${op.op} is reserved for a later version: changeset@1.0 doesn't accept it.`,
            });
            return;
        }
        if (op.op === "create") return;
        const refs: [Segment, string][] = [["item", op.item]];
        if (op.op === "setParent" && op.parent !== null) refs.push(["parent", op.parent]);
        if (op.op === "addBlocker" || op.op === "removeBlocker") refs.push(["blocker", op.blocker]);
        for (const [key, ref] of refs) {
            if (NEW_REF.test(ref) && !created.has(ref)) {
                problems.push({
                    path: jsonPath([...at, key]),
                    message: `${ref} isn't created in this changeset: a new item needs its create op.`,
                });
            }
        }
        if ((op.op === "setTitle" || op.op === "setBody") && NEW_REF.test(op.item)) {
            problems.push({
                path: jsonPath([...at, "item"]),
                message: `${op.item} is a new item: its ${op.op === "setTitle" ? "title" : "body"} goes in its create op.`,
            });
        }
        const link = op.op === "addBlocker" || op.op === "removeBlocker" ? ` ${op.blocker}` : "";
        const kind = op.op === "removeBlocker" ? "addBlocker" : op.op; // adding and removing one link clash
        const key = `${kind} ${op.item}${link}`;
        const first = seen.get(key);
        if (first !== undefined) {
            problems.push({
                path: jsonPath(at),
                message: `${jsonPath(["ops", first])} changes the same thing: a changeset holds one net change for each.`,
            });
        } else {
            seen.set(key, i);
        }
    });
    return problems;
}

// --- Either --------------------------------------------------------------------------------------

/** Checks a document of either kind, by its `schema`. */
export function validateDocument(
    doc: unknown,
):
    | ({ kind: "input" } & Validation<Input>)
    | ({ kind: "changeset" } & Validation<Changeset>)
    | { kind: null; ok: false; problems: Problem[] } {
    const read = readVersion(doc);
    if (!read.ok) return { kind: null, ...read };
    return read.version.kind === "input"
        ? { kind: "input", ...validateInput(doc) }
        : { kind: "changeset", ...validateChangeset(doc) };
}
