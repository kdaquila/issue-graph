// Fetches a GitHub repository's issues, read-only, through the user's own `gh` login, and writes
// them as an issue-graph/input@1 document. Prints a summary only, never the data.
//
//   node recipes/github/fetch.ts [--repo owner/name] [--out file] [--not-startable <status>]...
//                                [--max-depth n] [--sort-field <field>] [--new-item-body <file>]
//
// Its decisions are in .claude/rules/github-recipe.md; producing an input for any tracker is
// docs/producing-input.md.
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Field, Input, Item, Status, StatusCategory } from "../../schema/input.ts";
import { formatProblem } from "../../src/core/problems.ts";
import { validateInput } from "../../src/core/validate.ts";
import { writeAtomic } from "../../src/plan/cli.ts";
import {
    ISSUES_QUERY,
    LABELS_QUERY,
    MILESTONES_QUERY,
    NODES_QUERY,
    REPO_QUERY,
    USERS_QUERY,
    type Connection,
    type IssueNode,
    type IssueRef,
    type LabelNode,
    type MilestoneNode,
    type PageInfo,
    type RepoNode,
    type UserNode,
} from "./queries.ts";

/** Runs `gh` with these arguments and this standard input; returns its standard output, or throws. */
export type Gh = (args: readonly string[], input?: string) => string;

/** An expected failure, shown as one line without a stack. */
export class Failed extends Error {}

export interface Options {
    repo?: string;
    out: string;
    notStartable: string[];
    maxDepth?: number;
    sortField?: string;
    newItemBody?: string;
}

/** What the run found, for the summary. */
export interface Counts {
    open: number;
    closed: number;
    elsewhere: number;
    inferredStatus: number;
    droppedValues: number;
    unreadable: number;
}

const PRODUCER = "issue-graph/recipes/github/fetch.ts";
/** GitHub's limits: eight levels of sub-issues, 100 per parent, 50 links each way. */
const LIMITS = { maxDepth: 8, maxChildren: 100, maxLinks: 50 };
const CATEGORIES: Record<string, StatusCategory> = {
    backlog: "open",
    planned: "open",
    started: "active",
    completed: "closed",
    not_planned: "closed",
    duplicate: "closed",
};
const KINDS: Record<string, Field["kind"]> = {
    IssueFieldSingleSelect: "single",
    IssueFieldMultiSelect: "multi",
    IssueFieldDate: "date",
    IssueFieldNumber: "number",
    IssueFieldText: "text",
};
const DEFAULT_OUT = fileURLToPath(new URL("../../.data/input.json", import.meta.url));
const USAGE = `Usage: node recipes/github/fetch.ts [options]
  --repo owner/name        the repository (default: the one gh sees from here)
  --out <file>             where to write (default: .data/input.json beside the app)
  --not-startable <status> a status whose issues aren't ready to work on (repeatable)
  --max-depth <n>          the profile's nesting convention
  --sort-field <field>     the single-select field whose option order sorts lists
  --new-item-body <file>   the body a new issue starts from`;

// --- gh -------------------------------------------------------------------------------------------

/** The real `gh`, found on PATH. */
export const realGh: Gh = (args, input) => {
    const done = spawnSync("gh", args, {
        input,
        encoding: "utf8",
        maxBuffer: 1 << 30,
        windowsHide: true,
    });
    if (done.error !== undefined) throw new Failed(`gh can't be run (${done.error.message}). Is it installed?`);
    if (done.status !== 0) throw new Failed(`gh ${args.slice(0, 2).join(" ")} failed: ${done.stderr.trim()}`);
    return done.stdout;
};

/** Runs one GraphQL query; returns its `data`, or throws GitHub's errors. */
function graphql<T>(gh: Gh, query: string, variables: Record<string, unknown>): T {
    const text = gh(["api", "graphql", "--input", "-"], JSON.stringify({ query, variables }));
    const response = JSON.parse(text) as { data?: T; errors?: { message: string }[] };
    if (response.errors !== undefined && response.errors.length > 0) {
        throw new Failed(`GitHub said: ${response.errors.map((e) => e.message).join("; ")}`);
    }
    if (response.data === undefined) throw new Failed("GitHub sent no data.");
    return response.data;
}

/** Every node of a repository connection, a page at a time. */
function paged<T>(gh: Gh, query: string, key: string, owner: string, name: string, progress?: (n: number) => void) {
    const nodes: T[] = [];
    let after: string | null = null;
    for (;;) {
        const data: { repository: Record<string, { pageInfo: PageInfo; nodes: T[] }> | null } = graphql(gh, query, {
            owner,
            name,
            after,
        });
        if (data.repository === null) throw new Failed(`No repository ${owner}/${name}, or gh can't see it.`);
        const page = data.repository[key];
        if (page === undefined) throw new Failed(`GitHub's answer has no ${key}.`);
        nodes.push(...page.nodes);
        progress?.(nodes.length);
        if (!page.pageInfo.hasNextPage) return nodes;
        after = page.pageInfo.endCursor;
    }
}

/** The repository gh sees from the current folder. */
function currentRepo(gh: Gh): string {
    return gh(["repo", "view", "--json", "nameWithOwner", "--jq", ".nameWithOwner"]).trim();
}

// --- Ids ------------------------------------------------------------------------------------------

function slug(name: string): string {
    return (
        name
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "-")
            .replace(/^-|-$/g, "") || "x"
    );
}

/** Readable ids from names, made unique within one list. */
function slugger(): (name: string) => string {
    const taken = new Set<string>();
    return (name) => {
        const base = slug(name);
        let id = base;
        for (let k = 2; taken.has(id); k++) id = `${base}-${k}`;
        taken.add(id);
        return id;
    };
}

function same(a: string, b: string): boolean {
    return a.toLowerCase() === b.toLowerCase();
}

/** An issue's id: its number in the repository fetched, `owner/name#n` elsewhere. */
function itemId(repo: string, ref: IssueRef): string {
    return same(ref.repository.nameWithOwner, repo)
        ? String(ref.number)
        : `${ref.repository.nameWithOwner}#${ref.number}`;
}

function color(c: string | null | undefined): { color?: string } {
    return c === null || c === undefined || c === "" ? {} : { color: c.toLowerCase() };
}

/** The repository's issues by number, then the others by id. */
function byId(a: Item, b: Item): number {
    const [x, y] = [/^\d+$/.test(a.id), /^\d+$/.test(b.id)];
    if (x !== y) return x ? -1 : 1;
    return x ? Number(a.id) - Number(b.id) : a.id.localeCompare(b.id);
}

function checkComplete(issue: IssueNode, what: string, c: Connection<unknown>): void {
    if (c.totalCount !== undefined && c.totalCount > c.nodes.length) {
        throw new Failed(
            `${issue.repository.nameWithOwner}#${issue.number} has ${c.totalCount} ${what}, more than one read takes (${c.nodes.length}).`,
        );
    }
}

// --- The fetch ------------------------------------------------------------------------------------

/** Reads the repository and its issues, and builds the input. `now` is the snapshot's `asOf`. */
export function fetchInput(
    gh: Gh,
    options: Options,
    now: Date,
    progress: (line: string) => void = () => {},
): { input: Input; counts: Counts } {
    const repoName = options.repo ?? currentRepo(gh);
    const [owner, name, extra] = repoName.split("/");
    if (owner === undefined || name === undefined || owner === "" || name === "" || extra !== undefined) {
        throw new Failed(`--repo takes owner/name, not "${repoName}".`);
    }
    const asOf = now.toISOString().replace(/\.\d{3}Z$/, "Z");
    const repoData: { repository: RepoNode | null } = graphql(gh, REPO_QUERY, { owner, name });
    const repo = repoData.repository;
    if (repo === null) throw new Failed(`No repository ${repoName}, or gh can't see it.`);
    const full = repo.nameWithOwner;
    const counts: Counts = { open: 0, closed: 0, elsewhere: 0, inferredStatus: 0, droppedValues: 0, unreadable: 0 };

    // Statuses: GitHub's native ones with their categories, or open and closed without them.
    const statusId = slugger();
    const native = repo.planningStatuses?.nodes ?? [];
    const statuses: (Status & { github?: { id: string; state: string; reason: string | null } })[] =
        native.length > 0
            ? native.map((s) => ({
                  id: statusId(s.name),
                  name: s.name,
                  category: CATEGORIES[s.category?.key ?? ""] ?? (s.category?.state === "CLOSED" ? "closed" : "open"),
                  github: { id: s.id, state: s.category?.state ?? "OPEN", reason: s.category?.stateReason ?? null },
              }))
            : [
                  { id: "open", name: "Open", category: "open", github: { id: "", state: "OPEN", reason: null } },
                  {
                      id: "closed",
                      name: "Closed",
                      category: "closed",
                      github: { id: "", state: "CLOSED", reason: null },
                  },
              ];
    for (const wanted of options.notStartable) {
        const status = statuses.find((s) => same(s.name, wanted));
        if (status === undefined) {
            throw new Failed(
                `--not-startable: no status called "${wanted}". There are: ${statuses.map((s) => s.name).join(", ")}.`,
            );
        }
        status.startable = false;
    }

    // Types and fields, with GitHub's ids kept in ext for whoever writes back.
    const typeId = slugger();
    const types = (repo.issueTypes?.nodes ?? []).map((t) => ({
        id: typeId(t.name),
        name: t.name,
        ...color(t.color),
        ext: { github: { id: t.id } },
    }));
    const typeByGithub = new Map((repo.issueTypes?.nodes ?? []).map((t, k) => [t.id, types[k]!.id]));
    const fieldId = slugger();
    const optionByGithub = new Map<string, string>();
    const fields: Field[] = [];
    const fieldByGithub = new Map<string, Field>();
    for (const node of repo.issueFields?.nodes ?? []) {
        const kind = KINDS[node.__typename];
        if (kind === undefined || node.id === undefined || node.name === undefined) continue;
        const field: Field = { id: fieldId(node.name), name: node.name, kind, ext: { github: { id: node.id } } };
        if (kind === "single" || kind === "multi") {
            const optionId = slugger();
            field.options = (node.options ?? [])
                .toSorted((a, b) => (a.priority ?? 0) - (b.priority ?? 0))
                .map((o) => {
                    const id = optionId(o.name);
                    optionByGithub.set(`${node.id}/${o.id}`, id);
                    return {
                        id,
                        name: o.name,
                        ...color(o.color),
                        ...(o.description === null || o.description === "" ? {} : { description: o.description }),
                    };
                });
        }
        fields.push(field);
        fieldByGithub.set(node.id, field);
    }

    const profile: NonNullable<Input["profile"]> = {};
    if (options.maxDepth !== undefined) profile.maxDepth = options.maxDepth;
    if (options.sortField !== undefined) {
        const field = fields.find((f) => same(f.name, options.sortField!) || f.id === options.sortField);
        if (field?.kind !== "single") {
            const singles = fields.filter((f) => f.kind === "single").map((f) => f.name);
            throw new Failed(
                `--sort-field: no single-select field called "${options.sortField}". There are: ${singles.join(", ") || "none"}.`,
            );
        }
        profile.sortField = field.id;
    }
    if (options.newItemBody !== undefined) profile.newItemBody = options.newItemBody;

    progress("Reading labels, people and milestones…");
    const labels = paged<LabelNode>(gh, LABELS_QUERY, "labels", owner, name).map((l) => ({
        id: l.name,
        name: l.name,
        ...(l.color === null ? {} : { color: `#${l.color.toLowerCase()}` }),
        ...(l.description === null || l.description === "" ? {} : { description: l.description }),
    }));
    const people = new Map<string, { id: string; name: string; url?: string }>();
    // A user who has set no name, or an empty one, goes by their login.
    const person = (u: UserNode | { login: string; url: string; name?: null }) => {
        if (!people.has(u.login)) people.set(u.login, { id: u.login, name: u.name || u.login, url: u.url });
        return u.login;
    };
    for (const u of paged<UserNode>(gh, USERS_QUERY, "assignableUsers", owner, name)) person(u);
    const milestones = paged<MilestoneNode>(gh, MILESTONES_QUERY, "milestones", owner, name).map((m) => ({
        id: String(m.number),
        name: m.title,
        ...(m.dueOn === null ? {} : { dueOn: m.dueOn.slice(0, 10) }),
        closed: m.closed,
    }));

    // The issues, then any issue they point at that lives in another repository.
    const issues = paged<IssueNode>(gh, ISSUES_QUERY, "issues", owner, name, (n) => progress(`Read ${n} issues…`));
    const seen = new Set(issues.map((i) => i.id));
    const unreadable = new Set<string>();
    for (;;) {
        const missing = new Set<string>();
        for (const issue of issues) {
            for (const ref of [issue.parent, ...issue.blockedBy.nodes, ...issue.subIssues.nodes]) {
                if (ref !== null && !seen.has(ref.id) && !unreadable.has(ref.id)) missing.add(ref.id);
            }
        }
        if (missing.size === 0) break;
        const ids = [...missing];
        for (let k = 0; k < ids.length; k += 50) {
            const batch = ids.slice(k, k + 50);
            const data: { nodes: (IssueNode | null)[] } = graphql(gh, NODES_QUERY, { ids: batch });
            batch.forEach((id, j) => {
                const node = data.nodes[j];
                if (node === null || node === undefined) unreadable.add(id);
                else {
                    issues.push(node);
                    seen.add(node.id);
                }
            });
        }
    }
    counts.unreadable = unreadable.size;

    const rank = new Map<string, number>();
    for (const issue of issues) issue.subIssues.nodes.forEach((s, k) => rank.set(s.id, k));
    const readable = (ref: IssueRef) => !unreadable.has(ref.id);

    const items: Item[] = issues.map((issue) => {
        for (const [what, c] of [
            ["labels", issue.labels],
            ["assignees", issue.assignees],
            ["sub-issues", issue.subIssues],
            ["blockers", issue.blockedBy],
            ["field values", issue.issueFieldValues],
        ] as const) {
            checkComplete(issue, what, c);
        }
        const home = same(issue.repository.nameWithOwner, full);
        if (!home) counts.elsewhere++;
        else if (issue.state === "OPEN") counts.open++;
        else counts.closed++;

        // Its status: by GitHub's id, else by name, else inferred from its open or closed state.
        let status =
            issue.status === null
                ? undefined
                : (statuses.find((s) => s.github?.id === issue.status?.id) ??
                  statuses.find((s) => same(s.name, issue.status?.name ?? "")));
        const inferred = status === undefined;
        if (status === undefined) {
            const state = issue.state;
            const candidates = statuses.filter((s) => s.github?.state === state);
            status =
                candidates.find((s) => s.github?.reason !== null && s.github?.reason === issue.stateReason) ??
                candidates.find((s) => s.startable !== false) ??
                candidates[0] ??
                statuses[0]!;
            counts.inferredStatus++;
        }

        const values: Record<string, string | number | string[]> = {};
        for (const v of issue.issueFieldValues.nodes) {
            const field = v.field?.id === undefined ? undefined : fieldByGithub.get(v.field.id);
            const gid = v.field?.id ?? "";
            let value: string | number | string[] | undefined;
            if (field === undefined) value = undefined;
            else if (field.kind === "single") {
                value = v.optionId == null ? undefined : optionByGithub.get(`${gid}/${v.optionId}`);
            } else if (field.kind === "multi") {
                const ids = (v.options ?? []).map((o) => optionByGithub.get(`${gid}/${o.id}`));
                value = ids.every((x) => x !== undefined) ? ids : undefined;
            } else if (field.kind === "number") {
                value = typeof v.value === "number" ? v.value : undefined;
            } else {
                value = typeof v.value === "string" ? v.value : undefined;
            }
            if (field === undefined || value === undefined) counts.droppedValues++;
            else values[field.id] = value;
        }

        const github: Record<string, unknown> = { nodeId: issue.id };
        if (!home) github["repo"] = issue.repository.nameWithOwner;
        if (inferred) github["statusInferred"] = true;
        const item: Item = {
            id: itemId(full, issue),
            key: home ? `#${issue.number}` : `${issue.repository.nameWithOwner}#${issue.number}`,
            title: issue.title,
            body: issue.body,
            url: issue.url,
            status: status.id,
            type: issue.issueType === null ? null : (typeByGithub.get(issue.issueType.id) ?? null),
            parent: issue.parent === null || !readable(issue.parent) ? null : itemId(full, issue.parent),
            blockedBy: issue.blockedBy.nodes.filter(readable).map((b) => itemId(full, b)),
            fields: values,
            labels: home ? issue.labels.nodes.map((l) => l.name) : [],
            assignees: issue.assignees.nodes.map(person),
            milestone: home && issue.milestone !== null ? String(issue.milestone.number) : null,
            author: issue.author === null ? null : person(issue.author),
            createdAt: issue.createdAt,
            updatedAt: issue.updatedAt,
            closedAt: issue.closedAt,
            ext: { github },
        };
        const r = rank.get(issue.id);
        if (r !== undefined) item.rank = r;
        return item;
    });
    items.sort(byId);

    const input: Input = {
        schema: "issue-graph/input@1.0",
        source: { kind: "github", name: full, url: repo.url, asOf, producer: PRODUCER, limits: LIMITS },
        ...(Object.keys(profile).length > 0 ? { profile } : {}),
        meta: {
            statuses: statuses.map(({ github, ...s }) => ({
                ...s,
                ...(github === undefined || github.id === "" ? {} : { ext: { github: { id: github.id } } }),
            })),
            types,
            fields,
            labels,
            people: [...people.values()],
            milestones,
        },
        items,
    };
    return { input, counts };
}

// --- The command line -----------------------------------------------------------------------------

/** The options from a command line (without `node` and the script); throws Failed on a bad one. */
export function parseArgs(argv: readonly string[], readFile: (path: string) => string): Options | "help" {
    const options: Options = { out: DEFAULT_OUT, notStartable: [] };
    for (let k = 0; k < argv.length; k++) {
        const flag = argv[k]!;
        if (flag === "--help" || flag === "-h") return "help";
        const value = argv[++k];
        if (value === undefined || value.startsWith("--")) throw new Failed(`${flag} needs a value.\n${USAGE}`);
        switch (flag) {
            case "--repo":
                options.repo = value;
                break;
            case "--out":
                options.out = resolve(value);
                break;
            case "--not-startable":
                options.notStartable.push(value);
                break;
            case "--max-depth": {
                const n = Number(value);
                if (!Number.isInteger(n) || n < 1) throw new Failed(`--max-depth takes a whole number from 1.`);
                options.maxDepth = n;
                break;
            }
            case "--sort-field":
                options.sortField = value;
                break;
            case "--new-item-body":
                try {
                    options.newItemBody = readFile(value);
                } catch (e) {
                    throw new Failed(`--new-item-body: ${value} can't be read (${(e as Error).message}).`);
                }
                break;
            default:
                throw new Failed(`Unknown option ${flag}.\n${USAGE}`);
        }
    }
    return options;
}

function plural(n: number, one: string, many: string): string {
    return `${n} ${n === 1 ? one : many}`;
}

/** The summary: counts only, never titles or bodies. */
export function summary(input: Input, counts: Counts, out: string, bytes: number): string[] {
    const m = input.meta;
    const lines = [
        `Fetched ${input.source.name} as of ${input.source.asOf}: ${counts.open + counts.closed} issues ` +
            `(${counts.open} open, ${counts.closed} closed), plus ${counts.elsewhere} from other repositories; ` +
            `${m.statuses.length} statuses, ${m.types?.length ?? 0} types, ${m.fields?.length ?? 0} fields, ` +
            `${m.labels?.length ?? 0} labels, ${plural(m.people?.length ?? 0, "person", "people")}, ${m.milestones?.length ?? 0} milestones.`,
        `Wrote ${out} (${(bytes / 1e6).toFixed(1)} MB), a valid ${input.schema}.`,
    ];
    if (counts.inferredStatus > 0) {
        lines.push(
            `${plural(counts.inferredStatus, "issue", "issues")} had no status; it was inferred from open or closed.`,
        );
    }
    if (counts.droppedValues > 0)
        lines.push(`${plural(counts.droppedValues, "field value", "field values")} of unknown fields left out.`);
    if (counts.unreadable > 0)
        lines.push(`${plural(counts.unreadable, "linked issue", "linked issues")} gh can't read left out.`);
    return lines;
}

/** Runs the command line; returns the exit code. */
export function main(argv: readonly string[], gh: Gh = realGh, now = new Date()): number {
    try {
        const options = parseArgs(argv, (p) => readFileSync(p, "utf8"));
        if (options === "help") {
            console.log(USAGE);
            return 0;
        }
        const { input, counts } = fetchInput(gh, options, now, (line) => console.error(line));
        const result = validateInput(input);
        if (!result.ok) {
            console.error(`The input built isn't valid, so nothing was written:`);
            for (const p of result.problems) console.error(formatProblem(p));
            return 1;
        }
        const text = JSON.stringify(input) + "\n";
        mkdirSync(dirname(options.out), { recursive: true });
        // Whole or not at all: the worktrees of a repository share one snapshot, and a server or
        // another session may read it while it's written (.claude/rules/plugin.md).
        writeAtomic(options.out, text);
        // Relative when it's under the folder it's run from, else whole (the plugin's data folder).
        const rel = relative(process.cwd(), options.out);
        const shown = rel === "" || rel.startsWith("..") || isAbsolute(rel) ? options.out : rel;
        for (const line of summary(input, counts, shown, Buffer.byteLength(text))) console.log(line);
        return 0;
    } catch (e) {
        if (e instanceof Failed) {
            console.error(e.message);
            return e.message.includes("Usage:") ? 2 : 1;
        }
        throw e;
    }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
