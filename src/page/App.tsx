// The placeholder page: loads the local input and shows its counts. The graph comes in #359.
import { useEffect, useState } from "react";
import { formatProblem } from "../core/problems.ts";
import { counts } from "./counts.ts";
import { loadInput, type Loaded } from "./load.ts";

export function App() {
    const [loaded, setLoaded] = useState<Loaded>({ state: "loading" });
    useEffect(() => {
        loadInput().then(setLoaded, (e: unknown) =>
            setLoaded({ state: "refused", problems: [{ path: "$", message: `Couldn't load: ${String(e)}` }] }),
        );
    }, []);

    return (
        <main>
            <h1>Issue Graph</h1>
            <Body loaded={loaded} />
        </main>
    );
}

function Body({ loaded }: { loaded: Loaded }) {
    switch (loaded.state) {
        case "loading":
            return <p>Loading…</p>;
        case "missing":
            return (
                <p>
                    There's no <code>.data/input.json</code> yet. A producer writes it there (an{" "}
                    <code>issue-graph/input@1</code> document); then reload.
                </p>
            );
        case "refused":
            return (
                <section aria-labelledby="problems">
                    <h2 id="problems">
                        The input was refused: {loaded.problems.length} problem{loaded.problems.length === 1 ? "" : "s"}
                    </h2>
                    <pre>{loaded.problems.map(formatProblem).join("\n")}</pre>
                </section>
            );
        case "ready": {
            const { input } = loaded;
            const c = counts(input);
            return (
                <section aria-labelledby="counts">
                    <h2 id="counts">{input.source.name ?? "Input"}</h2>
                    <p>
                        As of <time dateTime={input.source.asOf}>{input.source.asOf}</time>
                        {input.source.producer === undefined ? "" : `, by ${input.source.producer}`}.
                    </p>
                    <dl>
                        <dt>Items</dt>
                        <dd data-count="items">{c.items}</dd>
                        <dt>Open, active, closed</dt>
                        <dd data-count="categories">
                            {c.byCategory.open}, {c.byCategory.active}, {c.byCategory.closed}
                        </dd>
                        <dt>Items with a parent</dt>
                        <dd>{c.withParent}</dd>
                        <dt>Blocked-by links</dt>
                        <dd>{c.links}</dd>
                        <dt>Statuses, types, fields</dt>
                        <dd>
                            {c.meta.statuses}, {c.meta.types}, {c.meta.fields}
                        </dd>
                        <dt>Labels, people, milestones</dt>
                        <dd>
                            {c.meta.labels}, {c.meta.people}, {c.meta.milestones}
                        </dd>
                    </dl>
                </section>
            );
        }
    }
}
