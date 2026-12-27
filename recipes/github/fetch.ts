// Fetches a GitHub repository's issues, read-only, through the user's own `gh` login, and writes
// them as an issue-graph/input@2 document. Prints a summary only, never the data.
//
//   node recipes/github/fetch.ts [--repo owner/name] [--out file]
//
// Its decisions are in .claude/rules/github-recipe.md; producing an input for any tracker is
// docs/producing-input.md.
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExternalLink, Field, Input, Item, Status, StatusCategory } from "../../schema/input.ts";
import { formatProblem } from "../../src/core/problems.ts";
import { validateInput } from "../../src/core/validate.ts";
import type { Listed, Progress } from "../../src/server/source.ts";
import { writeAtomic } from "../../src/server/write.ts";
import { shownAs } from "./statuses.ts";
import {
    ISSUE_LIST_QUERY,
    ISSUES_PAGE,
    ISSUES_QUERY,
    LABELS_QUERY,
    MILESTONES_QUERY,
    REPO_QUERY,
    REPOSITORIES_QUERY,
    USERS_QUERY,
    type Connection,
    type IssueListPage,
    type IssueNode,
    type IssueRef,
    type LabelNode,
    type ListedNode,
    type MilestoneNode,
    type PageInfo,
    type RepoNode,
    type UserNode,
} from "./queries.ts";

/** Runs `gh` with these arguments and this standard input; gives its standard output, or throws. */
export type Gh = (args: readonly string[], input?: string) => string | Promise<string>;

/** An expected failure, shown as one line without a stack. */
export class Failed extends Error {}

export interface Options {
    repo?: string;
    out: string;
}

/** What the run found, for the summary. */
export interface Counts {
    open: number;
    closed: number;
    /** Links to issues in other repositories, kept on their items as text (#24). */
    external: number;
    inferredStatus: number;
    droppedValues: number;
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
  --out <file>             where to write (default: .data/input.json beside the app)`;

// --- gh -------------------------------------------------------------------------------------------

/** How long one call to `gh` may take: a connection that hangs is given up, not waited on for ever. */
const GH_TIMEOUT_MS = 60_000;

/** The real `gh`, found on PATH: run without a shell, and without blocking (the server runs it too). */
export const realGh: Gh = (args, input) =>
    new Promise((done, fail) => {
        const child = spawn("gh", args, { windowsHide: true, timeout: GH_TIMEOUT_MS });
        const out: Buffer[] = [];
        const err: Buffer[] = [];
        child.stdout.on("data", (b: Buffer) => out.push(b));
        child.stderr.on("data", (b: Buffer) => err.push(b));
        child.on("error", (e: NodeJS.ErrnoException) => fail(new Failed(cantRun(e))));
        child.on("close", (code, signal) => {
            if (code === 0) done(Buffer.concat(out).toString("utf8"));
            else if (signal !== null) fail(new Failed(`gh gave no answer in ${GH_TIMEOUT_MS / 1000} seconds.`));
            else fail(new Failed(whyFailed(code, Buffer.concat(err).toString("utf8"))));
        });
        // A `gh` that stops before reading its input closes the pipe: its exit says why.
        child.stdin.on("error", () => {});
        child.stdin.end(input ?? "");
    });

/** Why `gh` didn't start, in plain words. */
export function cantRun(e: { code?: string | undefined; message: string }): string {
    if (e.code === "ENOENT")
        return "The GitHub CLI, gh, isn't installed, or isn't on the PATH the app was started with. It's at https://cli.github.com.";
    return `gh can't be run (${e.message}).`;
}

/** Why `gh` failed, in plain words, from its exit code and what it wrote (gh 2.107.0's wording). */
export function whyFailed(code: number | null, stderr: string): string {
    const said = stderr.trim().replace(/^gh: /, "");
    // gh exits with 4 when it needs a login; a login that's no longer good is GitHub's 401.
    if (code === 4 || /HTTP 401|Bad credentials/i.test(said))
        return "gh isn't signed in to GitHub. Run `gh auth login` in a terminal.";
    if (
        /error connecting to|dial tcp|proxyconnect|no such host|connection (refused|reset)|network is unreachable|TLS handshake|i\/o timeout/i.test(
            said,
        )
    )
        return "GitHub can't be reached. Is this machine online?";
    return noRepository(said) ?? `gh failed: ${said === "" ? `it stopped with ${code}` : said}`;
}

/** GraphQL's words for a repository it can't find, made plain; null for anything else. */
function noRepository(message: string): string | null {
    return /Could not resolve to a Repository/i.test(message)
        ? "GitHub has no such repository, or this gh login can't see it."
        : null;
}

/** Runs one GraphQL query; gives its `data`, or throws GitHub's errors. */
async function graphql<T>(gh: Gh, query: string, variables: Record<string, unknown>): Promise<T> {
    const text = await gh(["api", "graphql", "--input", "-"], JSON.stringify({ query, variables }));
    let response: { data?: T; errors?: { message: string }[] };
    try {
        response = JSON.parse(text) as typeof response;
    } catch {
        // Without the parser's words: they quote what was read.
        throw new Failed("GitHub's answer wasn't JSON.");
    }
    if (response.errors !== undefined && response.errors.length > 0) {
        const said = response.errors.map((e) => e.message).join("; ");
        throw new Failed(noRepository(said) ?? `GitHub said: ${said}`);
    }
    if (response.data === undefined) throw new Failed("GitHub sent no data.");
    return response.data;
}

/** Every node of a repository connection, a page at a time. */
async function paged<T>(
    gh: Gh,
    query: string,
    key: string,
    owner: string,
    name: string,
    progress?: (n: number) => void,
): Promise<T[]> {
    const nodes: T[] = [];
    let after: string | null = null;
    for (;;) {
        // Each page's cursor comes from the one before.
        // oxlint-disable-next-line no-await-in-loop
        const data: { repository: Record<string, { pageInfo: PageInfo; nodes: T[] }> | null } = await graphql(
            gh,
            query,
            { owner, name, after },
        );
        if (data.repository === null) throw new Failed(`No repository ${owner}/${name}, or gh can't see it.`);
        const page = data.repository[key];
        if (page === undefined) throw new Failed(`GitHub's answer has no ${key}.`);
        nodes.push(...page.nodes);
        progress?.(nodes.length);
        if (!page.pageInfo.hasNextPage) return nodes;
        after = page.pageInfo.endCursor;
    }
}

/** The repositories the gh login can reach, the latest pushed to first: their names and issue counts only. */
export async function fetchProjects(gh: Gh): Promise<Listed[]> {
    const found: Listed[] = [];
    let after: string | null = null;
    for (;;) {
        // Each page's cursor comes from the one before.
        // oxlint-disable-next-line no-await-in-loop
        const data: { viewer: { repositories: { pageInfo: PageInfo; nodes: ListedNode[] } } } = await graphql(
            gh,
            REPOSITORIES_QUERY,
            { after },
        );
        const { nodes, pageInfo } = data.viewer.repositories;
        for (const r of nodes)
            found.push({
                name: r.nameWithOwner,
                open: r.open.totalCount,
                total: r.all.totalCount,
                archived: r.isArchived,
            });
        if (!pageInfo.hasNextPage) return found;
        after = pageInfo.endCursor;
    }
}

/** How many calls to `gh` run at once: enough to be quick, few enough for GitHub and this machine. */
const GH_AT_ONCE = 8;

/**
 * The same `gh`, `n` calls at a time, the rest waiting their turn. Once one fails, all the others fail
 * with its reason: those waiting never run.
 */
function atMost(n: number, gh: Gh): Gh {
    const waiting: (() => void)[] = [];
    let running = 0;
    let stopped = false;
    const failed = Promise.withResolvers<never>();
    // Every call is told of it; with none left to tell, it's no unhandled one.
    failed.promise.catch(() => {});
    return async (args, input) => {
        // A call that ends hands its place to the next one waiting.
        if (running < n) running++;
        else await new Promise<void>((go) => waiting.push(go));
        try {
            if (stopped) return await failed.promise;
            return await Promise.race([gh(args, input), failed.promise]);
        } catch (e) {
            stopped = true;
            // Only the first is kept.
            failed.reject(e);
            return await failed.promise;
        } finally {
            const next = waiting.shift();
            if (next === undefined) running--;
            else next();
        }
    };
}

/**
 * Tells `say` how far the reading has got (#163), once the total is known. Issues read again don't
 * take it back, and ones added meanwhile don't take it past the total, the first one given.
 */
function counter(say: (at: Progress) => void): { total(n: number): void; read(n: number): void } {
    let total: number | null = null;
    let read = 0;
    let said = -1;
    const tell = () => {
        // A repository without issues has nothing to count.
        if (total === null || total === 0) return;
        const at = Math.min(read, total);
        if (at > said) say({ read: (said = at), total });
    };
    return {
        total(n) {
            total ??= n;
            tell();
        },
        read(n) {
            read = Math.max(read, n);
            tell();
        },
    };
}

/**
 * Every issue of the repository, its pages read side by side: a page starts after the last issue of
 * the one before, so the issues' cursors are listed first (`ISSUE_LIST_QUERY`), each page asked for
 * as soon as the list reaches its start. An issue deleted meanwhile, or moved in from elsewhere, can
 * leave one listed that no page brought: then they're all read again, one page after another.
 */
async function readIssues(gh: Gh, owner: string, name: string, progress: (at: Progress) => void): Promise<IssueNode[]> {
    const count = counter(progress);
    let read = 0;
    const page = (after: string | null): Promise<IssueNode[]> => {
        const run = graphql<{ repository: { issues: { nodes: IssueNode[] } } | null }>(gh, ISSUES_QUERY, {
            owner,
            name,
            after,
        }).then((data) => {
            const nodes = data.repository?.issues.nodes ?? [];
            count.read((read += nodes.length));
            return nodes;
        });
        // Its failure is thrown where the pages are gathered, below; until then it's no unhandled one.
        run.catch(() => {});
        return run;
    };
    const pages = [page(null)];
    const listed: string[] = [];
    let after: string | null = null;
    for (;;) {
        // Each page's cursor comes from the one before.
        // oxlint-disable-next-line no-await-in-loop
        const data: { repository: { issues: IssueListPage } | null } = await graphql(gh, ISSUE_LIST_QUERY, {
            owner,
            name,
            after,
        });
        if (data.repository === null) throw new Failed(`No repository ${owner}/${name}, or gh can't see it.`);
        const { edges, pageInfo, totalCount } = data.repository.issues;
        count.total(totalCount);
        edges.forEach(({ cursor, node }, k) => {
            listed.push(node.id);
            const more = k < edges.length - 1 || pageInfo.hasNextPage;
            if (more && listed.length % ISSUES_PAGE === 0) pages.push(page(cursor));
        });
        if (!pageInfo.hasNextPage) break;
        after = pageInfo.endCursor;
    }
    const issues = new Map((await Promise.all(pages)).flat().map((i) => [i.id, i]));
    if (listed.every((id) => issues.has(id))) return [...issues.values()];
    return paged<IssueNode>(gh, ISSUES_QUERY, "issues", owner, name, count.read);
}

/** The repository gh sees from the current folder. */
async function currentRepo(gh: Gh): Promise<string> {
    return (await gh(["repo", "view", "--json", "nameWithOwner", "--jq", ".nameWithOwner"])).trim();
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

/** An issue's id: its number in the repository fetched, the only one an input holds. */
function itemId(ref: IssueRef): string {
    return String(ref.number);
}

/** A link to an issue the input doesn't hold (another repository's): text, never an item (#24). */
function externalLink(rel: ExternalLink["rel"], ref: IssueRef): ExternalLink {
    return {
        rel,
        key: `${ref.repository.nameWithOwner}#${ref.number}`,
        ...(ref.url === undefined || ref.url === "" ? {} : { url: ref.url }),
    };
}

function color(c: string | null | undefined): { color?: string } {
    return c === null || c === undefined || c === "" ? {} : { color: c.toLowerCase() };
}

/** The issues by number. */
function byId(a: Item, b: Item): number {
    return Number(a.id) - Number(b.id);
}

function checkComplete(issue: IssueNode, what: string, c: Connection<unknown>): void {
    if (c.totalCount !== undefined && c.totalCount > c.nodes.length) {
        throw new Failed(
            `${issue.repository.nameWithOwner}#${issue.number} has ${c.totalCount} ${what}, more than one read takes (${c.nodes.length}).`,
        );
    }
}

// --- The fetch ------------------------------------------------------------------------------------

/** Reads the repository and its issues, and builds the input. `now` is the snapshot's `asOf`; `progress` hears the count of issues as they're read. */
export async function fetchInput(
    run: Gh,
    options: Pick<Options, "repo">,
    now: Date,
    progress: (at: Progress) => void = () => {},
): Promise<{ input: Input; counts: Counts }> {
    const gh = atMost(GH_AT_ONCE, run);
    const repoName = options.repo ?? (await currentRepo(gh));
    const [owner, name, extra] = repoName.split("/");
    if (owner === undefined || name === undefined || owner === "" || name === "" || extra !== undefined) {
        throw new Failed(`--repo takes owner/name, not "${repoName}".`);
    }
    const asOf = now.toISOString().replace(/\.\d{3}Z$/, "Z");
    const [repoData, labelNodes, userNodes, milestoneNodes, issues] = await Promise.all([
        graphql<{ repository: RepoNode | null }>(gh, REPO_QUERY, { owner, name }),
        paged<LabelNode>(gh, LABELS_QUERY, "labels", owner, name),
        paged<UserNode>(gh, USERS_QUERY, "assignableUsers", owner, name),
        paged<MilestoneNode>(gh, MILESTONES_QUERY, "milestones", owner, name),
        readIssues(gh, owner, name, progress),
    ]);
    const repo = repoData.repository;
    if (repo === null) throw new Failed(`No repository ${repoName}, or gh can't see it.`);
    const full = repo.nameWithOwner;
    const counts: Counts = { open: 0, closed: 0, external: 0, inferredStatus: 0, droppedValues: 0 };

    // Statuses: GitHub's native ones, its defaults grouped into the app's own four (statuses.ts), or
    // open and closed without them. Each native one knows the status it's shown as.
    const statusId = slugger();
    const native = repo.planningStatuses?.nodes ?? [];
    const statuses: Status[] = [];
    const natives = native.map((s) => {
        const category =
            CATEGORIES[s.category?.key ?? ""] ?? (s.category?.state === "CLOSED" ? "closed" : ("open" as const));
        const label = shownAs(s.name, category);
        let shown = statuses.find((x) => x.name === label && x.category === category);
        if (shown === undefined) {
            shown = { id: statusId(label), name: label, category, ext: { github: { statuses: [] } } };
            statuses.push(shown);
        }
        (shown.ext!["github"] as { statuses: unknown[] }).statuses.push({ id: s.id, name: s.name });
        return {
            id: s.id,
            name: s.name,
            state: s.category?.state ?? "OPEN",
            reason: s.category?.stateReason ?? null,
            shown: shown.id,
        };
    });
    if (natives.length === 0) {
        statuses.push(
            { id: "open", name: "Open", category: "open" },
            { id: "closed", name: "Closed", category: "closed" },
        );
        natives.push(
            { id: "", name: "Open", state: "OPEN", reason: null, shown: "open" },
            { id: "", name: "Closed", state: "CLOSED", reason: null, shown: "closed" },
        );
    }

    // Types and fields, with GitHub's ids kept in ext, which nothing in the app reads.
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

    const labels = labelNodes.map((l) => ({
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
    for (const u of userNodes) person(u);
    const milestones = milestoneNodes.map((m) => ({
        id: String(m.number),
        name: m.title,
        ...(m.dueOn === null ? {} : { dueOn: m.dueOn.slice(0, 10) }),
        closed: m.closed,
    }));

    // The repository's issues, and nothing else: one repository at a time (#24). An issue it points
    // at that isn't one of them (another repository's) stays a link, kept on the item as text.
    const own = new Set(issues.map((i) => i.id));
    const ours = (ref: IssueRef) => own.has(ref.id);

    const rank = new Map<string, number>();
    for (const issue of issues) issue.subIssues.nodes.filter(ours).forEach((s, k) => rank.set(s.id, k));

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
        if (issue.state === "OPEN") counts.open++;
        else counts.closed++;

        // Its status: by GitHub's id, else by name, else inferred from its open or closed state.
        let status =
            issue.status === null
                ? undefined
                : (natives.find((s) => s.id === issue.status?.id) ??
                  natives.find((s) => same(s.name, issue.status?.name ?? "")));
        const inferred = status === undefined;
        if (status === undefined) {
            const state = issue.state;
            const candidates = natives.filter((s) => s.state === state);
            status =
                candidates.find((s) => s.reason !== null && s.reason === issue.stateReason) ??
                candidates[0] ??
                natives[0]!;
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
        if (issue.status !== null) github["status"] = issue.status.name;
        if (inferred) github["statusInferred"] = true;
        const item: Item = {
            id: itemId(issue),
            key: `#${issue.number}`,
            title: issue.title,
            body: issue.body,
            url: issue.url,
            status: status.shown,
            type: issue.issueType === null ? null : (typeByGithub.get(issue.issueType.id) ?? null),
            parent: issue.parent === null || !ours(issue.parent) ? null : itemId(issue.parent),
            blockedBy: issue.blockedBy.nodes.filter(ours).map(itemId),
            fields: values,
            labels: issue.labels.nodes.map((l) => l.name),
            assignees: issue.assignees.nodes.map(person),
            milestone: issue.milestone === null ? null : String(issue.milestone.number),
            author: issue.author === null ? null : person(issue.author),
            createdAt: issue.createdAt,
            updatedAt: issue.updatedAt,
            closedAt: issue.closedAt,
            ext: { github },
        };
        const external = [
            ...(issue.parent === null || ours(issue.parent) ? [] : [externalLink("parent", issue.parent)]),
            ...issue.subIssues.nodes.filter((c) => !ours(c)).map((c) => externalLink("child", c)),
            ...issue.blockedBy.nodes.filter((b) => !ours(b)).map((b) => externalLink("blockedBy", b)),
        ];
        if (external.length > 0) {
            item.external = external;
            counts.external += external.length;
        }
        const r = rank.get(issue.id);
        if (r !== undefined) item.rank = r;
        return item;
    });
    items.sort(byId);

    const input: Input = {
        schema: "issue-graph/input@2.1",
        source: { kind: "github", name: full, url: repo.url, asOf, producer: PRODUCER, limits: LIMITS },
        meta: {
            statuses,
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
export function parseArgs(argv: readonly string[]): Options | "help" {
    const options: Options = { out: DEFAULT_OUT };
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
            `(${counts.open} open, ${counts.closed} closed); ` +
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
    if (counts.external > 0) {
        lines.push(
            `${plural(counts.external, "link", "links")} to issues in other repositories kept as text, not fetched.`,
        );
    }
    return lines;
}

/** Runs the command line; gives the exit code. */
export async function main(argv: readonly string[], gh: Gh = realGh, now = new Date()): Promise<number> {
    try {
        const options = parseArgs(argv);
        if (options === "help") {
            console.log(USAGE);
            return 0;
        }
        const { input, counts } = await fetchInput(gh, options, now, ({ read, total }) =>
            console.error(`Read ${read} of ${total} issues…`),
        );
        const result = validateInput(input);
        if (!result.ok) {
            console.error(`The input built isn't valid, so nothing was written:`);
            for (const p of result.problems) console.error(formatProblem(p));
            return 1;
        }
        const text = JSON.stringify(input) + "\n";
        await mkdir(dirname(options.out), { recursive: true });
        // Whole or not at all: a server or another program may read it while it's written.
        await writeAtomic(options.out, text);
        // Relative when it's under the folder it's run from, else whole.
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

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
