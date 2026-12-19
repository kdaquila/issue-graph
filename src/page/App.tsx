/// <reference types="vite/client" />
// The page: loads the input (the local server's, or a file picked, dropped or pasted), then shows
// the header, the toolbar, the graph and the panel; a refused input shows its problems instead.
// Everything sits in the app's one MUI theme (theme.ts, #394), MUI's styles in `@layer mui` so
// style.css's plain rules override them without a fight over specificity.
import Button from "@mui/material/Button";
import CssBaseline from "@mui/material/CssBaseline";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import { StyledEngineProvider, ThemeProvider } from "@mui/material/styles";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { StoreApi } from "zustand";
import { formatProblem, type Problem } from "../core/problems.ts";
import { age } from "./describe.ts";
import { workerEngine } from "./engine.ts";
import { EditControls } from "./EditControls.tsx";
import { Filters } from "./Filters.tsx";
import { Graph } from "./Graph.tsx";
import type { LayoutEngine } from "./layout.ts";
import { loadInput, readInput } from "./load.ts";
import { Panel } from "./Panel.tsx";
import { createGraphStore, GraphStoreContext, useGraph, type GraphState, type Origin } from "./store.ts";
import { theme } from "./theme.ts";
import { Toolbar } from "./Toolbar.tsx";

export interface AppProps {
    /** The layout engine: a Web Worker unless a test passes its own. */
    engine?: LayoutEngine;
    /** The store: a fresh one unless a test passes its own. */
    store?: StoreApi<GraphState>;
    /** How the server's input is fetched (tests pass their own). */
    fetcher?: typeof fetch;
    /** The clock, for the data's age (tests pass their own). */
    now?: () => number;
}

export function App({ engine, store, fetcher, now = Date.now }: AppProps) {
    const graphStore = useMemo(() => store ?? createGraphStore(), [store]);
    const layout = useMemo(() => engine ?? workerEngine(), [engine]);
    return (
        <StyledEngineProvider enableCssLayer>
            <ThemeProvider theme={theme}>
                <CssBaseline />
                <GraphStoreContext.Provider value={graphStore}>
                    <Page engine={layout} fetcher={fetcher ?? fetch} now={now} />
                </GraphStoreContext.Provider>
            </ThemeProvider>
        </StyledEngineProvider>
    );
}

function Page({ engine, fetcher, now }: { engine: LayoutEngine; fetcher: typeof fetch; now: () => number }) {
    const loaded = useGraph((s) => s.loaded);
    const setLoaded = useGraph((s) => s.setLoaded);
    const select = useGraph((s) => s.select);
    const [dragging, setDragging] = useState(false);

    // Set once a file is opened, dropped or pasted: the server's answer, if it comes later, is dropped.
    const userLoaded = useRef(false);
    useEffect(() => {
        const fromServer = (l: GraphState["loaded"]) => {
            if (!userLoaded.current) setLoaded(l, { kind: "server" });
        };
        loadInput(fetcher).then(fromServer, (e: unknown) =>
            fromServer({ state: "refused", problems: [{ path: "$", message: `Couldn't load: ${String(e)}` }] }),
        );
    }, [fetcher, setLoaded]);

    // Escape clears the selection (an open list or dialog takes it first, and stops it there).
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.key === "Escape") select(null);
        };
        addEventListener("keydown", onKey);
        return () => removeEventListener("keydown", onKey);
    }, [select]);

    const loadText = (text: string, origin: Origin) => {
        userLoaded.current = true;
        setLoaded(readInput(text), origin);
    };
    return (
        <div
            className="page"
            data-dragging={dragging ? "" : undefined}
            onDragOver={(e) => {
                if (e.dataTransfer.types.includes("Files")) {
                    e.preventDefault();
                    setDragging(true);
                }
            }}
            onDragLeave={(e) => {
                if (e.currentTarget === e.target) setDragging(false);
            }}
            onDrop={(e) => {
                const file = e.dataTransfer.files[0];
                setDragging(false);
                if (file === undefined) return;
                e.preventDefault();
                void file.text().then((t) => loadText(t, { kind: "file", name: file.name }));
            }}
        >
            <Header now={now} onText={loadText} />
            <Body loaded={loaded} engine={engine} />
        </div>
    );
}

function Header({ now, onText }: { now: () => number; onText: (text: string, origin: Origin) => void }) {
    const input = useGraph((s) => s.input);
    const origin = useGraph((s) => s.origin);
    const fileRef = useRef<HTMLInputElement>(null);
    const [pasting, setPasting] = useState(false);
    const a = input === null ? null : age(input.source.asOf, now());
    const from = origin.kind === "server" ? "the local server" : origin.kind === "file" ? origin.name : "pasted text";
    return (
        <header className="top">
            <Typography variant="h6" component="h1">
                Issue Graph
            </Typography>
            {input === null ? null : (
                <p className="source">
                    <strong>{input.source.name ?? input.source.kind ?? "Input"}</strong>, from {from}, as of{" "}
                    <time dateTime={input.source.asOf} title={input.source.asOf}>
                        {a?.text}
                    </time>
                    {a?.stale === true ? (
                        <span className="stale" role="note">
                            {" "}
                            ⚠ more than a day old: fetch a fresh snapshot
                        </span>
                    ) : null}
                </p>
            )}
            <div className="load">
                <Button onClick={() => fileRef.current?.click()}>Open file…</Button>
                <input
                    ref={fileRef}
                    type="file"
                    accept=".json,application/json"
                    hidden
                    aria-label="Open an input file"
                    onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.target.value = "";
                        if (file !== undefined)
                            void file.text().then((t) => onText(t, { kind: "file", name: file.name }));
                    }}
                />
                <Button onClick={() => setPasting(true)}>Paste…</Button>
            </div>
            {pasting ? (
                <PasteDialog
                    onClose={() => setPasting(false)}
                    onLoad={(t) => {
                        setPasting(false);
                        onText(t, { kind: "paste" });
                    }}
                />
            ) : null}
        </header>
    );
}

function PasteDialog({ onClose, onLoad }: { onClose: () => void; onLoad: (text: string) => void }) {
    const [text, setText] = useState("");
    return (
        <Dialog
            open
            fullWidth
            maxWidth="md"
            aria-labelledby="paste-title"
            onClose={onClose}
            onKeyDown={(e) => {
                // The dialog takes Escape (onClose), and it goes no further: not to the selection.
                if (e.key === "Escape") {
                    e.stopPropagation();
                    e.nativeEvent.stopImmediatePropagation();
                }
            }}
        >
            <DialogTitle id="paste-title">Paste an input</DialogTitle>
            <DialogContent>
                <TextField
                    multiline
                    fullWidth
                    rows={12}
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    placeholder='{"schema": "issue-graph/input@1.0", …}'
                    className="mono"
                    slotProps={{ htmlInput: { "aria-label": "The input's JSON" } }}
                />
            </DialogContent>
            <DialogActions>
                <Button onClick={onClose}>Cancel</Button>
                <Button variant="contained" color="primary" disabled={text.trim() === ""} onClick={() => onLoad(text)}>
                    Load
                </Button>
            </DialogActions>
        </Dialog>
    );
}

function Body({ loaded, engine }: { loaded: GraphState["loaded"]; engine: LayoutEngine }) {
    switch (loaded.state) {
        case "loading":
            return <Message>Loading…</Message>;
        case "missing":
            return (
                <Message>
                    There's no <code>.data/input.json</code> on the server yet. A producer writes it there (an{" "}
                    <code>issue-graph/input@1</code> document); then reload. Or open, drop or paste a file.
                </Message>
            );
        case "refused":
            return <Problems problems={loaded.problems} />;
        case "ready":
            return (
                <>
                    <Toolbar>
                        <EditControls />
                        <Filters />
                    </Toolbar>
                    <main className="main">
                        <Graph engine={engine} />
                        <Panel />
                    </main>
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
