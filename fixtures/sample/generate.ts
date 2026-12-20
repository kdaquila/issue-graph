// The `sample` fixture: a made-up GitHub project's issues, generated from a seed so it can be
// regenerated and checked (tests/fixtures.test.ts holds the file to this script's output). Nothing in
// it is real: the repository, the people, the titles and the bodies are invented.
//
//     node fixtures/sample/generate.ts         writes fixtures/sample/input.json, formatted by Prettier
//
// Its shape is a GitHub snapshot's, at about the scale of a real project's: six epics (one per
// workstream) of features and tasks two and three levels deep, one with ten unlinked sub-issues; a
// closed branch and an open one four levels deep; and a long tail of loose top-level issues, most features among them
// split into steps. Every native status, blocked-by links within and across parents, single, multi,
// date and number fields, labels, people and milestones. Its links are kept clean for the checks:
// none implied by another, none between an item and its own ancestor, none that closes a cycle (the
// analysis' tests have their own fixtures for those), so `issue-graph check` finds notes only.
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Input, Item } from "../../schema/input.ts";

/** A seeded random number generator (mulberry32), so the fixture is the same every run. */
function random(seed: number): () => number {
    let s = seed >>> 0;
    return () => {
        s = (s + 0x6d2b79f5) >>> 0;
        let t = s;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

const REPO = "example-org/sample-app";
const URL_BASE = `https://github.com/${REPO}`;

const STATUSES = [
    { id: "draft", name: "Draft", category: "open" },
    { id: "backlog", name: "Backlog", category: "open" },
    { id: "todo", name: "Todo", category: "open" },
    { id: "in-progress", name: "In progress", category: "active" },
    { id: "in-review", name: "In review", category: "active" },
    { id: "done", name: "Done", category: "closed" },
    { id: "not-planned", name: "Not planned", category: "closed" },
    { id: "duplicate", name: "Duplicate", category: "closed" },
] as const;
type StatusId = (typeof STATUSES)[number]["id"];
const CLOSED = new Set<string>(["done", "not-planned", "duplicate"]);

const PEOPLE = ["avery-q", "blake-r", "casey-s", "devon-t"];

interface Stream {
    readonly id: string;
    readonly name: string;
    readonly components: readonly string[];
    /** The epic's title, then its children's, each with its sub-issues' titles. */
    readonly epic: string;
    readonly children: readonly (readonly [string, readonly string[]])[];
}

/** The six workstreams, each an epic of made-up work on a made-up recipe-sharing app. */
const STREAMS: readonly Stream[] = [
    {
        id: "accounts",
        name: "Accounts",
        components: ["web", "api"],
        epic: "Accounts: sign-up, sign-in and profiles",
        children: [
            [
                "Email sign-up with a confirmation link",
                ["Send the confirmation email", "Expire unused links after a day", "Resend from the sign-in page"],
            ],
            [
                "Sign in with a passkey",
                ["Register a passkey from settings", "Sign in without a password", "Fall back to the email link"],
            ],
            [
                "Profile page",
                ["Show a cook's public recipes", "Edit the display name and avatar", "Hide a profile from search"],
            ],
            ["Delete an account and its data", []],
            ["Rate-limit sign-in attempts", []],
        ],
    },
    {
        id: "recipes",
        name: "Recipes",
        components: ["web", "api", "database"],
        epic: "Recipes: write, import and share them",
        children: [
            [
                "The recipe editor",
                [
                    "Steps as a numbered list",
                    "Ingredients with quantities and units",
                    "Drag a step to reorder it",
                    "Autosave a draft every few seconds",
                ],
            ],
            [
                "Import a recipe from a web page",
                [
                    "Read schema.org recipe markup",
                    "Read the title and the hero image",
                    "Guess the servings from the text",
                    "Split ingredient lines into quantity, unit and name",
                    "Keep a link back to the source",
                    "Strip tracking parameters from the link",
                    "Import from a pasted block of text",
                    "Show what was imported before saving",
                    "Refuse pages that need a sign-in",
                    "Log the sites that fail to import",
                ],
            ],
            ["Scale a recipe to more or fewer servings", ["Scale the quantities", "Round to sensible kitchen units"]],
            ["Share a recipe by link", []],
            ["Print a recipe on one page", []],
        ],
    },
    {
        id: "search",
        name: "Search",
        components: ["api", "database"],
        epic: "Search: find a recipe by what's in the cupboard",
        children: [
            [
                "A search index of recipes",
                ["Index titles and ingredients", "Reindex a recipe when it changes", "Rebuild the index from scratch"],
            ],
            ["Search by ingredients on hand", ["Match ingredient names loosely", "Rank by how few items are missing"]],
            ["Filters for diet and cooking time", ["Vegetarian and vegan filters", "A cooking-time slider"]],
            ["Typo-tolerant search", []],
        ],
    },
    {
        id: "sync",
        name: "Sync",
        components: ["api", "mobile", "database"],
        epic: "Sync: the same cookbook on every device",
        children: [
            [
                "Offline edits on the phone",
                ["Queue edits while offline", "Replay the queue on reconnect", "Show what's not synced yet"],
            ],
            ["Resolve conflicting edits", ["Last write wins per field", "Keep both versions of a step"]],
            ["Sync shopping lists", ["Tick items off on any device", "Clear the ticked items"]],
            ["Background sync on Android", []],
        ],
    },
    {
        id: "mobile",
        name: "Mobile",
        components: ["mobile"],
        epic: "Mobile: the app on phones and tablets",
        children: [
            [
                "Cooking mode",
                ["Keep the screen awake", "One step per screen, large text", "Timers from the times in a step"],
            ],
            ["Tablet layout", ["Ingredients beside the steps", "Landscape on the kitchen stand"]],
            ["Share sheet: save a recipe from the browser", []],
            ["Dark theme", []],
        ],
    },
    {
        id: "docs",
        name: "Docs",
        components: ["docs"],
        epic: "Docs: help pages and the public API's reference",
        children: [
            ["The help centre", ["Getting started", "Importing recipes", "Sharing and privacy"]],
            ["API reference", ["Generate it from the OpenAPI file", "Examples for every endpoint"]],
            ["Contributor guide", []],
        ],
    },
];

/** The loose top-level issues: a project's long tail of bugs and chores, by title. */
const LOOSE: readonly (readonly [type: "bug" | "task" | "feature", title: string])[] = [
    ["bug", "Recipe photos upload sideways from some phones"],
    ["bug", "Search returns nothing for a trailing space"],
    ["bug", "Servings field accepts negative numbers"],
    ["bug", "The share link 404s for private recipes"],
    ["bug", "Timer keeps ringing after the app is closed"],
    ["bug", "Fractions show as decimals in the editor"],
    ["bug", "Dark theme: the ingredient list is unreadable"],
    ["bug", "Imported titles keep HTML entities"],
    ["bug", "Sign-in email lands in spam for some providers"],
    ["bug", "Shopping list duplicates an item on sync"],
    ["bug", "Printing cuts off the last step"],
    ["bug", "Avatar upload fails over 2 MB with no message"],
    ["bug", "The tablet layout overlaps the keyboard"],
    ["bug", "Search ranking ignores the cooking time"],
    ["bug", "Deleted recipes still show in search for a minute"],
    ["bug", "Scaling a recipe by 3 rounds eggs to zero"],
    ["bug", "Help centre links open in the same tab"],
    ["bug", "The offline banner flickers on reconnect"],
    ["task", "Upgrade the web build to the new bundler"],
    ["task", "Move the CI to the hosted runners"],
    ["task", "Nightly database backups, tested by a restore"],
    ["task", "Add a staging environment"],
    ["task", "Error tracking on the API"],
    ["task", "Error tracking on the mobile app"],
    ["task", "A load test for search"],
    ["task", "Rotate the API's signing keys"],
    ["task", "Write the privacy policy"],
    ["task", "Write the terms of use"],
    ["task", "Set up the status page"],
    ["task", "A changelog generated from merged pull requests"],
    ["task", "Pin the mobile app's dependencies"],
    ["task", "Remove the old image resizer"],
    ["task", "Audit the colour contrast across the web app"],
    ["task", "Screen-reader labels on the recipe editor"],
    ["task", "Translate the app into Spanish"],
    ["task", "Translate the app into German"],
    ["task", "Add the translation workflow"],
    ["task", "A seed script with fifty sample recipes"],
    ["task", "Speed up the test suite"],
    ["task", "Split the API's monolith route file"],
    ["task", "Cache recipe pages at the edge"],
    ["task", "Compress uploaded photos on the server"],
    ["task", "Measure the app's start-up time"],
    ["task", "Review the database indexes"],
    ["task", "Clean up unused feature flags"],
    ["task", "Document the release checklist"],
    ["task", "Accessibility statement page"],
    ["task", "Cookie banner for the web app"],
    ["task", "Usage analytics, opt-in only"],
    ["task", "A weekly digest email"],
    ["task", "Unsubscribe link in every email"],
    ["task", "Retire the beta sign-up form"],
    ["task", "Archive the old marketing site"],
    ["task", "Monitor the import job's queue length"],
    ["task", "Alert when the backup is late"],
    ["task", "Upgrade the database to the next major version"],
    ["task", "Run the API on two regions"],
    ["task", "A read replica for search"],
    ["task", "Move photos to cheaper storage after a year"],
    ["task", "Code owners for each folder"],
    ["task", "Template for bug reports"],
    ["task", "Template for feature requests"],
    ["task", "Label the good first issues"],
    ["task", "Branch protection on main"],
    ["task", "Dependency update bot"],
    ["task", "Licence scan of the dependencies"],
    ["task", "Security headers on the web app"],
    ["task", "A threat model for sharing links"],
    ["task", "Penetration test before launch"],
    ["task", "App store screenshots"],
    ["task", "App store descriptions"],
    ["task", "Launch blog post"],
    ["task", "Press kit page"],
    ["task", "Pricing page"],
    ["task", "A support inbox and its auto-reply"],
    ["task", "FAQ for the launch"],
    ["feature", "Meal planner for the week"],
    ["feature", "Shopping list from a week's plan"],
    ["feature", "Nutrition facts per serving"],
    ["feature", "Comments on shared recipes"],
    ["feature", "Collections of recipes"],
    ["feature", "Follow other cooks"],
    ["feature", "Recipe of the day"],
    ["feature", "Voice control in cooking mode"],
    ["feature", "Unit conversion between metric and US"],
    ["feature", "Pantry inventory"],
    ["feature", "Expiry reminders for pantry items"],
    ["feature", "Export a cookbook as a PDF"],
    ["feature", "Import from a photo of a printed recipe"],
    ["feature", "Ratings and reviews"],
    ["feature", "A web widget to embed a recipe"],
    ["feature", "Household accounts that share a cookbook"],
    ["feature", "Substitutions for missing ingredients"],
    ["feature", "Cost per serving from shop prices"],
    ["feature", "Seasonal produce highlights"],
    ["feature", "A smart-speaker skill"],
    ["feature", "Watch app timers"],
    ["feature", "Recipe version history"],
    ["feature", "Duplicate a recipe as a starting point"],
    ["feature", "Tags on recipes"],
    ["feature", "Private notes on someone else's recipe"],
    ["feature", "Kitchen equipment list per recipe"],
    ["feature", "Step photos"],
    ["feature", "Video steps"],
    ["feature", "A public API for partners"],
    ["feature", "Webhooks for partners"],
    ["feature", "Bulk import from a spreadsheet"],
    ["feature", "Two-factor sign-in"],
    ["feature", "Single sign-on for teams"],
    ["feature", "A teams plan for cooking schools"],
    ["feature", "Class mode: a teacher shares a recipe live"],
    ["feature", "Allergen warnings"],
    ["feature", "High-contrast theme"],
    ["feature", "Larger text setting"],
    ["feature", "Right-to-left languages"],
    ["feature", "Grocery delivery hand-off"],
    ["feature", "A browser extension to clip recipes"],
    ["feature", "Print a shopping list"],
    ["feature", "Suggested recipes from history"],
    ["feature", "Holiday menus"],
    ["feature", "Party mode: scale for a crowd"],
    ["feature", "Leftovers: recipes from what's left"],
    ["feature", "A kids' cooking section"],
    ["feature", "Wine pairings"],
    ["feature", "Recipe challenges"],
    ["feature", "Badges for cooking streaks"],
    ["feature", "Offline search"],
    ["feature", "Recently viewed recipes"],
    ["feature", "Undo in the recipe editor"],
];

/** The steps a loose feature is split into, in order. */
const STEPS = ["design it", "build it", "test it", "write its help page"];

const GOALS = [
    "A cook can do this without leaving the page they are on.",
    "It works the same on the web and on the phone.",
    "Nothing a cook typed is lost, even offline.",
    "It is fast enough that nobody notices it.",
    "It is clear what happened when it fails.",
];
const CHECKS = [
    "a test covers the happy path",
    "a test covers the failure it names",
    "it reads well with a screen reader",
    "it is in the help centre",
    "it is behind a flag until launch",
];

/** A date `offset` days after 2026-11-01. */
const day = (offset: number) => new Date(Date.UTC(2026, 10, 1) + offset * 86_400_000).toISOString().slice(0, 10);

function generate(seed = 7): Input {
    const rand = random(seed);
    const pick = <T>(list: readonly T[]): T => list[Math.floor(rand() * list.length)] as T;
    const chance = (p: number) => rand() < p;

    const items: Item[] = [];
    const byId = new Map<string, Item>();
    const ranks = new Map<string, number>();

    const leafStatus = (): StatusId => {
        const r = rand();
        if (r < 0.32) return "draft";
        if (r < 0.5) return "backlog";
        if (r < 0.62) return "todo";
        if (r < 0.68) return "in-progress";
        if (r < 0.72) return "in-review";
        if (r < 0.88) return "done";
        if (r < 0.95) return "not-planned";
        return "duplicate";
    };

    const add = (title: string, type: string, parent: string | null, status: StatusId, stream: Stream | null): Item => {
        const n = items.length + 1;
        const id = String(n);
        const closed = CLOSED.has(status);
        const created = Math.floor(rand() * 30);
        const item: Item = {
            id,
            key: `#${n}`,
            title,
            url: `${URL_BASE}/issues/${n}`,
            status,
            type,
            parent,
            blockedBy: [],
        };
        if (parent !== null) {
            // Its place among its parent's sub-issues, as GitHub orders them.
            item.rank = ranks.get(parent) ?? 0;
            ranks.set(parent, item.rank + 1);
        }
        if (chance(0.6)) {
            item.body = [
                "## Goal",
                "",
                pick(GOALS),
                "",
                "## Acceptance checks",
                "",
                `- ${pick(CHECKS)}`,
                `- ${pick(CHECKS)}`,
                "",
            ].join("\n");
        }
        const fields: Record<string, string | number | string[]> = {};
        const components = stream?.components ?? [pick(["web", "api", "mobile", "database", "docs"])];
        fields["component"] = chance(0.3) && components.length > 1 ? components.slice(0, 2) : [components[0] as string];
        if (stream !== null && chance(0.8)) fields["workstream"] = stream.id;
        if (chance(0.55)) fields["priority"] = pick(["high", "medium", "medium", "low"]);
        if (chance(0.35)) {
            const start = 20 + Math.floor(rand() * 70);
            fields["start-date"] = day(start);
            if (chance(0.7)) fields["target-date"] = day(start + 1 + Math.floor(rand() * 20));
        }
        if (chance(0.4)) fields["estimate"] = pick([1, 2, 3, 5, 8]);
        item.fields = fields;
        if (chance(0.3)) item.labels = [pick(["documentation", "performance", "accessibility", "good-first-issue"])];
        if (type === "bug") item.labels = ["bug", ...(item.labels ?? [])];
        if (chance(0.5)) item.assignees = chance(0.2) ? [PEOPLE[0] as string, PEOPLE[2] as string] : [pick(PEOPLE)];
        if (chance(0.5)) item.milestone = closed && chance(0.6) ? "1" : pick(["2", "3"]);
        item.author = pick(PEOPLE);
        item.createdAt = `${day(created)}T09:00:00Z`;
        item.updatedAt = `${day(created + 1 + Math.floor(rand() * 18))}T16:30:00Z`;
        if (closed) item.closedAt = item.updatedAt;
        item.ext = { github: { nodeId: `I_sample${String(n).padStart(5, "0")}` } };
        items.push(item);
        byId.set(id, item);
        return item;
    };

    // The epics, their children and their sub-issues; siblings mostly in a chain.
    const leaves: Item[] = [];
    const epics: Item[] = [];
    for (const stream of STREAMS) {
        const epic = add(stream.epic, "feature", null, "backlog", stream);
        epics.push(epic);
        let prevChild: Item | null = null;
        for (const [title, subs] of stream.children) {
            const child = add(title, subs.length > 0 ? "feature" : "task", epic.id, leafStatus(), stream);
            if (prevChild !== null && chance(0.5)) child.blockedBy.push(prevChild.id);
            prevChild = child;
            if (subs.length === 0) {
                leaves.push(child);
                continue;
            }
            const unlinked = subs.length >= 10;
            let prev: Item | null = null;
            for (const sub of subs) {
                const leaf = add(sub, chance(0.15) ? "bug" : "task", child.id, leafStatus(), stream);
                if (!unlinked && prev !== null && chance(0.6)) leaf.blockedBy.push(prev.id);
                prev = leaf;
                if (!unlinked) leaves.push(leaf); // the ten stay unlinked, for the grid
            }
        }
    }

    // A closed branch four levels deep.
    const legacy = add("Retire the first prototype", "feature", null, "done", null);
    const legacyApp = add("Move its users to the new app", "task", legacy.id, "done", null);
    const legacyExport = add("Export their recipes", "task", legacyApp.id, "done", null);
    add("Export the photos too", "task", legacyExport.id, "done", null);
    add("Email each user their export", "task", legacyApp.id, "not-planned", null);

    // The loose issues, some blocked by an earlier one or by an epic's work.
    const loose: Item[] = [];
    for (const [type, title] of LOOSE) {
        const item = add(title, type, null, leafStatus(), null);
        if (loose.length > 0 && chance(0.25)) item.blockedBy.push(pick(loose).id);
        if (chance(0.12)) item.blockedBy.push(pick(leaves).id);
        loose.push(item);
        // Most loose features are split into a few steps of their own, in order.
        if (type !== "feature" || !chance(0.75)) continue;
        let prev: Item | null = null;
        for (const step of STEPS.slice(0, 2 + Math.floor(rand() * (STEPS.length - 1)))) {
            const sub = add(`${title}: ${step}`, "task", item.id, leafStatus(), null);
            if (prev !== null && chance(0.7)) sub.blockedBy.push(prev.id);
            prev = sub;
            leaves.push(sub);
        }
    }

    // Links across parents: a sub-issue waiting on another tree's, always on an earlier issue.
    for (const leaf of leaves) {
        if (!chance(0.18)) continue;
        const earlier = leaves.filter((l) => Number(l.id) < Number(leaf.id) && topOf(l) !== topOf(leaf));
        if (earlier.length > 0) leaf.blockedBy.push(pick(earlier).id);
    }
    // And two epics in order.
    (epics[3] as Item).blockedBy.push((epics[0] as Item).id);

    // An open branch four levels deep too: GitHub nests up to eight, and the app takes any depth (#8).
    const importer = add("Import recipes from other apps", "feature", null, "todo", null);
    const importFile = add("Import from a file", "feature", importer.id, "todo", null);
    const formats = add("Read each file format", "task", importFile.id, "todo", null);
    const csv = add("Read the CSV export", "task", formats.id, "in-progress", null);
    add("Read the JSON export", "task", formats.id, "todo", null).blockedBy.push(csv.id);
    add("Import from a link", "task", importer.id, "draft", null).blockedBy.push(importFile.id);

    function topOf(item: Item): string {
        let at = item;
        while (at.parent !== null) at = byId.get(at.parent) as Item;
        return at.id;
    }

    // An open parent's status follows its children's, as a project's sync would keep it.
    for (const item of items.toReversed()) {
        const kids = items.filter((i) => i.parent === item.id);
        if (kids.length === 0 || item.id === legacy.id || item.id === legacyApp.id) continue;
        const has = (s: string) => kids.some((k) => k.status === s);
        if (kids.every((k) => CLOSED.has(k.status))) item.status = "done";
        else if (has("in-progress") || has("in-review")) item.status = "in-progress";
        else if (has("todo")) item.status = "todo";
        else if (has("backlog")) item.status = "backlog";
        else item.status = "draft";
    }

    for (const item of items) {
        item.blockedBy = [...new Set(item.blockedBy)].filter((b) => b !== item.id && !related(item.id, b));
    }
    dropImplied();

    function ancestorsOrSelf(id: string): string[] {
        const out: string[] = [];
        for (let at: string | null = id; at !== null; at = byId.get(at)?.parent ?? null) out.push(at);
        return out;
    }
    function related(a: string, b: string): boolean {
        return ancestorsOrSelf(a).includes(b) || ancestorsOrSelf(b).includes(a);
    }
    /** Drops each link another link already implies (an ancestor-or-self blocked by an ancestor-or-self). */
    function dropImplied(): void {
        for (const item of items) {
            item.blockedBy = item.blockedBy.filter((blocker) => {
                const ups = ancestorsOrSelf(item.id);
                const downs = ancestorsOrSelf(blocker);
                return !ups.some((a) =>
                    (byId.get(a)?.blockedBy ?? []).some((b) => !(a === item.id && b === blocker) && downs.includes(b)),
                );
            });
        }
    }

    return {
        schema: "issue-graph/input@2.0",
        source: {
            kind: "github",
            name: REPO,
            url: URL_BASE,
            asOf: "2026-12-19T12:00:00Z",
            producer: "fixtures/sample/generate.ts",
            limits: { maxDepth: 8, maxChildren: 100, maxLinks: 50 },
        },
        profile: {
            newItemBody: "## Goal\n\n## Approach\n\n## Acceptance checks\n\n## Open questions\n\n## Out of scope\n\n",
        },
        meta: {
            statuses: STATUSES.map((s) => ({ ...s })),
            types: [
                { id: "bug", name: "Bug" },
                { id: "feature", name: "Feature" },
                { id: "task", name: "Task" },
            ],
            fields: [
                {
                    id: "component",
                    name: "Component",
                    kind: "multi",
                    options: [
                        { id: "web", name: "Web" },
                        { id: "api", name: "API" },
                        { id: "mobile", name: "Mobile" },
                        { id: "database", name: "Database" },
                        { id: "docs", name: "Docs" },
                    ],
                },
                {
                    id: "priority",
                    name: "Priority",
                    kind: "single",
                    options: [
                        { id: "high", name: "High", color: "RED" },
                        { id: "medium", name: "Medium", color: "YELLOW" },
                        { id: "low", name: "Low", color: "GRAY" },
                    ],
                },
                { id: "start-date", name: "Start date", kind: "date" },
                { id: "target-date", name: "Target date", kind: "date" },
                { id: "estimate", name: "Estimate", kind: "number" },
                {
                    id: "workstream",
                    name: "Workstream",
                    kind: "single",
                    options: STREAMS.map((s) => ({ id: s.id, name: s.name })),
                },
            ],
            labels: [
                { id: "bug", name: "bug", color: "d73a4a" },
                { id: "documentation", name: "documentation", color: "0075ca" },
                { id: "performance", name: "performance" },
                { id: "accessibility", name: "accessibility" },
                { id: "good-first-issue", name: "good first issue", color: "7057ff" },
            ],
            people: PEOPLE.map((login) => ({ id: login, name: login, url: `https://github.com/${login}` })),
            milestones: [
                { id: "1", name: "Beta", dueOn: "2026-11-30", closed: true },
                { id: "2", name: "Launch", dueOn: "2027-01-31" },
                { id: "3", name: "After launch", dueOn: "2027-04-30" },
            ],
        },
        items,
    };
}

export { generate };

if (import.meta.main) {
    const { format, resolveConfig } = await import("prettier");
    const path = fileURLToPath(new URL("input.json", import.meta.url));
    const options = (await resolveConfig(path, { editorconfig: true })) ?? {};
    writeFileSync(path, await format(JSON.stringify(generate()), { ...options, filepath: path }));
}
