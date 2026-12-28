/// <reference types="vite/client" />
// The page: loads what its address names (snapshot.ts, #140), a repository or the home page, then
// shows the address row (#36; the mark and the name at its left since #103, which removed the header
// row), the bar, the graph with its status bar (the graph's age at its right end, #103) and the side
// panel; with no graph, what there is instead, under the address row.
// Everything sits in the app's one MUI theme (theme.ts, #394), MUI's styles in `@layer mui` so
// style.css's plain rules override them without a fight over specificity.
import Button from "@mui/material/Button";
import CssBaseline from "@mui/material/CssBaseline";
import LinearProgress from "@mui/material/LinearProgress";
import { StyledEngineProvider, ThemeProvider } from "@mui/material/styles";
import Typography from "@mui/material/Typography";
import { QueryClientProvider } from "@tanstack/react-query";
import { useContext, useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from "react";
import { formatProblem, type Problem } from "../core/problems.ts";
import { projectAt, projectName } from "../server/project.ts";
import { AddressRow } from "./AddressBar.tsx";
import { workerEngine } from "./engine.ts";
import { Main } from "./Dock.tsx";
import { FilterChips, FilterNote, Filters } from "./Filters.tsx";
import { Home } from "./Home.tsx";
import type { LayoutEngine } from "./layout.ts";
import type { Loaded } from "./load.ts";
import { barOf, countOf, RefreshLine } from "./RefreshLine.tsx";
import { AnswerContext, useAnswer, useReading } from "./snapshot.ts";
import { createGraphStore, GraphStoreContext, useGraph, type GraphStore } from "./store.ts";
import { theme } from "./theme.ts";
import { Toolbar } from "./Toolbar.tsx";
import { ViewMenu } from "./ViewMenu.tsx";

export interface AppProps {
    /** The layout engine: a Web Worker unless a test passes its own. */
    engine?: LayoutEngine;
    /** The store: a fresh one unless a test passes its own. */
    store?: GraphStore;
    /** How the server is asked (tests pass their own). */
    fetcher?: typeof fetch;
    /** The clock, for the data's age (tests pass their own). */
    now?: () => number;
    /** The page's address, and how it goes to another (tests pass their own). */
    path?: string;
    go?: (path: string) => void;
}

const goTo = (path: string) => location.assign(path);

export function App({ engine, store, fetcher, now = Date.now, path = location.pathname, go = goTo }: AppProps) {
    const graphStore = useMemo(() => store ?? createGraphStore(), [store]);
    const layout = useMemo(() => engine ?? workerEngine(), [engine]);
    return (
        <StyledEngineProvider enableCssLayer>
            <ThemeProvider theme={theme}>
                <CssBaseline />
                <GraphStoreContext.Provider value={graphStore}>
                    <QueryClientProvider client={graphStore.client}>
                        <Page engine={layout} fetcher={fetcher ?? fetch} now={now} path={path} go={go} />
                    </QueryClientProvider>
                </GraphStoreContext.Provider>
            </ThemeProvider>
        </StyledEngineProvider>
    );
}

interface PageProps {
    engine: LayoutEngine;
    fetcher: typeof fetch;
    now: () => number;
    path: string;
    go: (path: string) => void;
}

function Page({ engine, fetcher, now, path, go }: PageProps) {
    const select = useGraph((s) => s.select);
    const { loaded, analysis, again } = useAnswer(fetcher, path);
    const shown = useMemo(() => ({ path, analysis }), [path, analysis]);
    // The graph is drawn fitted to its snapshot already (`seen`): this keeps it so.
    const store = useContext(GraphStoreContext);
    useLayoutEffect(() => {
        if (analysis !== null) store?.adopt(analysis, path);
    }, [store, analysis, path]);

    // The tab says which repository it shows: several can be open at once.
    const project = projectAt(path);
    const name = project === null ? null : projectName(project);
    useEffect(() => {
        document.title = name === null ? "Issue Graph" : `${name} · Issue Graph`;
    }, [name]);

    // Escape clears the selection (an open list or dialog takes it first, and stops it there).
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.key === "Escape") select(null);
        };
        addEventListener("keydown", onKey);
        return () => removeEventListener("keydown", onKey);
    }, [select]);

    return (
        <AnswerContext value={shown}>
            <div className="page">
                <AddressRow refresh={again} />
                {loaded.state === "home" ? (
                    <Home fetcher={fetcher} now={now} go={go} lost={loaded.lost === true} />
                ) : (
                    <Body loaded={loaded} name={name ?? ""} engine={engine} now={now} retry={again} />
                )}
            </div>
        </AnswerContext>
    );
}

interface BodyProps {
    loaded: Exclude<Loaded, { state: "home" }>;
    /** The repository's `owner/name`. */
    name: string;
    engine: LayoutEngine;
    now: () => number;
    retry: () => void;
}

function Body({ loaded, name, engine, now, retry }: BodyProps) {
    const progress = useReading()?.progress ?? null;
    switch (loaded.state) {
        case "loading":
            return <Message>Loading…</Message>;
        case "missing":
            return (
                <Message>
                    The file <code>ISSUE_GRAPH_INPUT</code> names isn't there. A producer writes it (an{" "}
                    <code>issue-graph/input@2</code> document); then reload.
                </Message>
            );
        case "refused":
            return <Problems problems={loaded.problems} />;
        case "reading":
            return (
                <main className="message" tabIndex={-1}>
                    <div role="status">
                        <Typography variant="h6" component="h2">
                            Reading {name}
                        </Typography>
                        <LinearProgress className="reading" aria-label={`Reading ${name}`} {...barOf(progress)} />
                        {/* Out of the live region: each count would be read out. */}
                        <Typography className="reading-count" aria-live="off">
                            {progress === null ? "Counting the issues…" : `Read ${countOf(progress)}`}
                        </Typography>
                        <Typography className="muted">
                            It's the first visit, so there's no graph to show yet. A few hundred issues take about five
                            seconds.
                        </Typography>
                    </div>
                </main>
            );
        case "failed":
            return (
                <main className="message" tabIndex={-1}>
                    <Typography variant="h6" component="h2">
                        Couldn't read {name}
                    </Typography>
                    <Typography role="alert" className="reason">
                        {loaded.reason}
                    </Typography>
                    <Button
                        variant="contained"
                        color="primary"
                        onClick={(e) => {
                            // The button goes as the reading starts; the focus stays on the page's main part.
                            e.currentTarget.closest("main")?.focus();
                            retry();
                        }}
                    >
                        Try again
                    </Button>
                </main>
            );
        case "ready":
            return (
                <>
                    <Toolbar>
                        <ViewMenu />
                        <Filters />
                        <FilterChips />
                        <FilterNote />
                    </Toolbar>
                    <RefreshLine />
                    <Main engine={engine} now={now} retry={retry} />
                </>
            );
    }
}

function Message({ children }: { children: ReactNode }) {
    return (
        <main className="message">
            <Typography>{children}</Typography>
        </main>
    );
}

/** A refused input: each problem with its JSON path, and a button to copy them all. */
export function Problems({ problems }: { problems: readonly Problem[] }) {
    const text = problems.map(formatProblem).join("\n");
    const [copied, setCopied] = useState(false);
    return (
        <main className="message">
            <section aria-labelledby="problems">
                <Typography variant="h6" component="h2" id="problems">
                    The input was refused: {problems.length} problem{problems.length === 1 ? "" : "s"}
                </Typography>
                <ul className="problems">
                    {problems.map((p, i) => (
                        <li key={i}>
                            <code>{p.path}</code> {p.message}
                        </li>
                    ))}
                </ul>
                <Button
                    onClick={() =>
                        void navigator.clipboard?.writeText(text).then(
                            () => setCopied(true),
                            () => setCopied(false),
                        )
                    }
                >
                    Copy the problems
                </Button>
                {copied ? <span role="status"> Copied.</span> : null}
            </section>
        </main>
    );
}
