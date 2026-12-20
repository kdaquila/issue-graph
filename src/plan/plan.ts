// Session plans (#1): an agent's own steps, as an `issue-graph/input@1.0` document it keeps in a
// local file and updates as it works. Pure: no files, no clock (the caller passes `now`). The CLI
// (cli.ts) reads and writes the file; the page reads the plan's extras through `planInfo`.
// What a plan adds to the input is in `ext.plan`, so a plan is a valid input to every reader.
import { Type, type Static } from "typebox";
import { Value } from "typebox/value";
import type { Input, Item, Status } from "../../schema/input.ts";
import { analyse } from "../core/analyse.ts";
import type { Problem } from "../core/problems.ts";
import { validateInput } from "../core/validate.ts";

/** A plan's `source.kind`: how the page and the CLI tell a plan from a tracker's snapshot. */
export const PLAN_KIND = "plan";

/** Who wrote the file. */
export const PRODUCER = "issue-graph plan";

/**
 * The tracker's eight statuses, in order (#1). Draft and Backlog are ideas not yet queued, so not
 * startable: a step there is never offered as ready. There's no Blocked: Waiting comes from the links.
 */
export const PLAN_STATUSES: readonly Status[] = [
    { id: "draft", name: "Draft", category: "open", startable: false },
    { id: "backlog", name: "Backlog", category: "open", startable: false },
    { id: "todo", name: "Todo", category: "open" },
    { id: "in-progress", name: "In progress", category: "active" },
    { id: "in-review", name: "In review", category: "active" },
    { id: "done", name: "Done", category: "closed" },
    { id: "not-planned", name: "Not planned", category: "closed" },
    { id: "duplicate", name: "Duplicate", category: "closed" },
];

export const PlanLink = Type.Object(
    {
        rel: Type.Union([Type.Literal("issue"), Type.Literal("pr")]),
        label: Type.String({ minLength: 1 }),
        url: Type.String({ minLength: 1 }),
    },
    { additionalProperties: false },
);

/** What a plan keeps in `ext.plan`: its title, its session, when it began, what it serves. */
export const PlanExt = Type.Object(
    {
        title: Type.String({ minLength: 1 }),
        session: Type.Optional(Type.String()),
        createdAt: Type.Optional(Type.String()),
        links: Type.Array(PlanLink),
    },
    { additionalProperties: false },
);

export type PlanLink = Static<typeof PlanLink>;
export type PlanExt = Static<typeof PlanExt>;

/** A plan's extras, or null when the input isn't a plan (or its extras are malformed). */
export function planInfo(input: Input): PlanExt | null {
    if (input.source.kind !== PLAN_KIND) return null;
    const ext = input.ext?.["plan"];
    return Value.Check(PlanExt, ext) ? ext : null;
}

const norm = (s: string) =>
    s
        .trim()
        .toLowerCase()
        .replace(/[\s_]+/g, "-");

/** A status by its id or its name, any case, with spaces or dashes: `In progress`, `in-progress`. */
export function findStatus(name: string): Status | undefined {
    const want = norm(name);
    return PLAN_STATUSES.find((s) => s.id === want || norm(s.name) === want);
}

/** A short slug: lower case, words joined by dashes, at most `max` characters, cut at a dash. */
export function slug(text: string, max = 40): string {
    const s = text
        .normalize("NFKD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "");
    if (s.length <= max) return s;
    const cut = s.slice(0, max);
    const dash = cut.lastIndexOf("-");
    return (dash > 0 ? cut.slice(0, dash) : cut).replace(/-+$/, "");
}

/** A session's default name: the moment it began, in UTC, such as `20261219-1432`. */
export function sessionStamp(now: Date): string {
    const iso = now.toISOString();
    return `${iso.slice(0, 10).replaceAll("-", "")}-${iso.slice(11, 16).replace(":", "")}`;
}

/**
 * A plan's file name (#1): its issue's key when it serves one (`#397` gives `397-<session>.json`),
 * else a short slug of its title (`prototype-login-<session>.json`).
 */
export function planFileName(title: string, session: string, issue?: PlanLink): string {
    const fromIssue = issue === undefined ? "" : slug(issue.label.replace(/^#/, ""));
    const stem = fromIssue !== "" ? fromIssue : slug(title) || "plan";
    const s = slug(session);
    return `${stem}${s === "" ? "" : `-${s}`}.json`;
}

/**
 * A link from the command line: `label=url`, or a bare URL, whose label is made from its last part
 * (`…/issues/397` is `#397`, `…/pull/12` is `PR #12`).
 */
export function parseLink(rel: PlanLink["rel"], text: string): PlanLink | null {
    const t = text.trim();
    if (t === "") return null;
    const bare = /^[a-z][a-z0-9+.-]*:\/\//i.test(t);
    const at = t.indexOf("=");
    if (!bare && at > 0) {
        const label = t.slice(0, at).trim();
        const url = t.slice(at + 1).trim();
        return label === "" || url === "" ? null : { rel, label, url };
    }
    const last =
        t
            .replace(/[/#?]+$/, "")
            .split(/[/#?]/)
            .pop() ?? t;
    const label = /^\d+$/.test(last) ? (rel === "pr" ? `PR #${last}` : `#${last}`) : last;
    return { rel, label, url: t };
}

/** A new, empty plan. */
export function newPlan(opts: {
    title: string;
    name: string;
    now: Date;
    session?: string;
    links?: readonly PlanLink[];
}): Input {
    const asOf = opts.now.toISOString();
    const plan: PlanExt = {
        title: opts.title,
        ...(opts.session === undefined ? {} : { session: opts.session }),
        createdAt: asOf,
        links: [...(opts.links ?? [])],
    };
    return {
        schema: "issue-graph/input@1.0",
        source: { kind: PLAN_KIND, name: opts.name, asOf, producer: PRODUCER },
        meta: { statuses: PLAN_STATUSES.map((s) => ({ ...s })) },
        items: [],
        ext: { plan },
    };
}

/** A change to a plan, or the reason it's refused. */
export type Changed = { ok: true; plan: Input; said: string } | { ok: false; problems: Problem[] };

const refuse = (message: string, path = "$"): Changed => ({ ok: false, problems: [{ path, message }] });

function stepIndex(plan: Input, id: string): number {
    return plan.items.findIndex((i) => i.id === id);
}

/** A plan's items with one replaced. */
function withItem(plan: Input, index: number, item: Item): Input {
    const items = [...plan.items];
    items[index] = item;
    return { ...plan, items };
}

/** Checks a list of step ids exists in the plan; the first unknown one, or null. */
function unknownStep(plan: Input, ids: readonly string[]): string | null {
    return ids.find((id) => stepIndex(plan, id) < 0) ?? null;
}

export function addStep(
    plan: Input,
    step: {
        id: string;
        title: string;
        after?: readonly string[] | undefined;
        under?: string | null | undefined;
        status?: string | undefined;
        note?: string | undefined;
    },
): Changed {
    const id = step.id.trim();
    if (id === "") return refuse("A step needs an id.");
    if (step.title.trim() === "") return refuse(`Step "${id}" needs a title.`);
    if (stepIndex(plan, id) >= 0) return refuse(`There's already a step "${id}".`);
    const after = [...new Set(step.after ?? [])];
    const missing = unknownStep(plan, after);
    if (missing !== null) return refuse(`Step "${id}" can't come after "${missing}": there's no such step.`);
    const under = step.under ?? null;
    if (under !== null && stepIndex(plan, under) < 0) return refuse(`There's no step "${under}" to put "${id}" under.`);
    const status = findStatus(step.status ?? "Todo");
    if (status === undefined) return refuse(unknownStatus(step.status ?? ""));
    const item: Item = {
        id,
        key: id,
        title: step.title.trim(),
        status: status.id,
        parent: under,
        blockedBy: after,
        ...(step.note === undefined || step.note.trim() === "" ? {} : { body: step.note.trim() }),
    };
    return { ok: true, plan: { ...plan, items: [...plan.items, item] }, said: `added "${id}" (${status.name})` };
}

export function setStatus(plan: Input, ids: readonly string[], name: string): Changed {
    const status = findStatus(name);
    if (status === undefined) return refuse(unknownStatus(name));
    if (ids.length === 0) return refuse("Name the step whose status changes.");
    const missing = unknownStep(plan, ids);
    if (missing !== null) return refuse(`There's no step "${missing}".`);
    let next = plan;
    for (const id of ids) {
        const at = stepIndex(next, id);
        const item = next.items[at];
        if (item !== undefined) next = withItem(next, at, { ...item, status: status.id });
    }
    return { ok: true, plan: next, said: `${ids.map((i) => `"${i}"`).join(", ")} ${status.name}` };
}

/** Adds a paragraph to a step's notes (its body). */
export function addNote(plan: Input, id: string, text: string): Changed {
    const at = stepIndex(plan, id);
    const item = plan.items[at];
    if (item === undefined) return refuse(`There's no step "${id}".`);
    const t = text.trim();
    if (t === "") return refuse("The note is empty.");
    const body = item.body === undefined || item.body.trim() === "" ? t : `${item.body.trimEnd()}\n\n${t}`;
    return { ok: true, plan: withItem(plan, at, { ...item, body }), said: `noted on "${id}"` };
}

/** Changes a step's title, what it comes after (replacing the list), or what it's under (null: the top). */
export function editStep(
    plan: Input,
    id: string,
    change: { title?: string | undefined; after?: readonly string[] | undefined; under?: string | null | undefined },
): Changed {
    const at = stepIndex(plan, id);
    const item = plan.items[at];
    if (item === undefined) return refuse(`There's no step "${id}".`);
    let next: Item = item;
    if (change.title !== undefined) {
        if (change.title.trim() === "") return refuse(`Step "${id}" needs a title.`);
        next = { ...next, title: change.title.trim() };
    }
    if (change.after !== undefined) {
        const after = [...new Set(change.after)];
        const missing = unknownStep(plan, after);
        if (missing !== null) return refuse(`Step "${id}" can't come after "${missing}": there's no such step.`);
        next = { ...next, blockedBy: after };
    }
    if (change.under !== undefined) {
        if (change.under !== null && stepIndex(plan, change.under) < 0)
            return refuse(`There's no step "${change.under}" to put "${id}" under.`);
        next = { ...next, parent: change.under };
    }
    if (next === item) return refuse("Nothing to change: give --title, --after, --under or --top.");
    return { ok: true, plan: withItem(plan, at, next), said: `changed "${id}"` };
}

/** Sets the plan's issue or PR link, replacing the one of the same kind. */
export function setLinks(plan: Input, links: readonly PlanLink[]): Changed {
    const info = planInfo(plan);
    if (info === null) return refuse("This file isn't a plan.");
    if (links.length === 0) return refuse("Give --issue or --pr.");
    const rels = new Set(links.map((l) => l.rel));
    const kept = info.links.filter((l) => !rels.has(l.rel));
    const next: PlanExt = { ...info, links: [...kept, ...links] };
    return {
        ok: true,
        plan: { ...plan, ext: { ...plan.ext, plan: next } },
        said: `linked ${links.map((l) => l.label).join(", ")}`,
    };
}

function unknownStatus(name: string): string {
    return `"${name}" isn't a status. Use one of: ${PLAN_STATUSES.map((s) => s.name).join(", ")}.`;
}

/**
 * The checks a plan must pass before it's written: a valid input, a plan's extras, and none of the
 * analysis' errors (a cycle, a step after its own parent or child). The problems, or none.
 */
export function checkPlan(plan: Input): Problem[] {
    const result = validateInput(plan);
    if (!result.ok) return result.problems;
    if (planInfo(result.doc) === null)
        return [{ path: "$.ext.plan", message: 'A plan needs `source.kind` "plan" and its title and links.' }];
    return analyse(result.doc)
        .checks.filter((c) => c.level === "error")
        .map((c) => ({ path: "$.items", message: c.message }));
}

/** Stamps a plan as updated now. */
export function touched(plan: Input, now: Date): Input {
    return { ...plan, source: { ...plan.source, asOf: now.toISOString() } };
}

const list = (ids: readonly string[]) => (ids.length === 0 ? "none" : ids.join(", "));

/** One line on where a plan stands: done of all, what's in progress, what's ready. */
export function standing(plan: Input): string {
    const a = analyse(plan);
    const leaves = plan.items.filter((i) => (a.model.children.get(i.id) ?? []).length === 0);
    const done = leaves.filter((i) => a.states.get(i.id) === "done").length;
    return `${done} of ${leaves.length} steps closed; in progress: ${list(a.inFlight)}; ready: ${list(a.ready)}.`;
}
