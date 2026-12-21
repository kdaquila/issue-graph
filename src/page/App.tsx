/// <reference types="vite/client" />
// The page: loads the input (the local server's, or one imported from a file or the clipboard, or a
// file dropped), then shows the address row (#36; the mark and the name at its left since #103, which
// removed the header row), the bar, the graph with its status bar (the source and its age at its
// right end, #103) and the side panel (Details and Changes, #103); a refused input shows its
// problems instead, under the address row.
// Everything sits in the app's one MUI theme (theme.ts, #394), MUI's styles in `@layer mui` so
// style.css's plain rules override them without a fight over specificity.
import Button from "@mui/material/Button";
import CssBaseline from "@mui/material/CssBaseline";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import Divider from "@mui/material/Divider";
import { StyledEngineProvider, ThemeProvider } from "@mui/material/styles";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { StoreApi } from "zustand";
import { formatProblem, type Problem } from "../core/problems.ts";
import { AddressRow } from "./AddressBar.tsx";
import { workerEngine } from "./engine.ts";
import { Main } from "./Dock.tsx";
import { useUndoKeys } from "./EditControls.tsx";
import { ClearFilters, FilterNote, Filters } from "./Filters.tsx";
import { CLIP_IN, FILE_IN, Glyph } from "./glyph.tsx";
import type { LayoutEngine } from "./layout.ts";
import { MoreMenu, type Imports } from "./MoreMenu.tsx";
import { loadInput, readInput } from "./load.ts";
import { createGraphStore, GraphStoreContext, useGraph, type GraphState, type Origin } from "./store.ts";
import { theme } from "./theme.ts";
import { Toolbar } from "./Toolbar.tsx";
import { ViewMenu } from "./ViewMenu.tsx";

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

interface PageProps {
    engine: LayoutEngine;
    fetcher: typeof fetch;
    now: () => number;
}

function Page({ engine, fetcher, now }: PageProps) {
    const loaded = useGraph((s) => s.loaded);
    const setLoaded = useGraph((s) => s.setLoaded);
    const select = useGraph((s) => s.select);
    const [dragging, setDragging] = useState(false);
    useUndoKeys();

    // Set once a file is opened, dropped or pasted: the server's answer, if it comes later, is dropped.
    const userLoaded = useRef(false);
    useEffect(() => {
        let stopped = false;
        void loadInput(fetcher).then(
            (got) => {
                if (!stopped && !userLoaded.current) setLoaded(got, { kind: "server" });
            },
            (e: unknown) => {
                if (!stopped && !userLoaded.current)
                    setLoaded(
                        { state: "refused", problems: [{ path: "$", message: `Couldn't load: ${String(e)}` }] },
                        { kind: "server" },
                    );
            },
        );
        return () => {
            stopped = true;
        };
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

    // Importing (#62: the ⋯ menu's, or the buttons under a missing or refused input): a file through
    // the hidden file input, or the clipboard read at once; where the browser won't let the page read
    // it, the paste dialog opens instead, saying why.
    const fileRef = useRef<HTMLInputElement>(null);
    // The paste dialog, while open: null, or why it opened and the text it starts with.
    const [pasting, setPasting] = useState<{ note: string; text: string } | null>(null);
    const askPaste = (note: string, text = "") => setPasting({ note, text });
    const fromClipboard = async () => {
        const clip = globalThis.navigator?.clipboard;
        if (clip === undefined || typeof clip.readText !== "function") {
            askPaste("This browser doesn't let the page read the clipboard: paste the input here.");
            return;
        }
        let text: string;
        try {
            text = await clip.readText();
        } catch {
            askPaste("The browser didn't let the page read the clipboard: paste the input here.");
            return;
        }
        if (text.trim() === "") {
            askPaste("The clipboard holds no text: paste the input here.");
            return;
        }
        // Text that isn't JSON at all (a sentence, a link) isn't loaded over the graph: it's shown in
        // the paste dialog to look at, as Paste… did (found by /code-review).
        try {
            JSON.parse(text);
        } catch {
            askPaste("The clipboard doesn't hold JSON: is this the input?", text);
            return;
        }
        loadText(text, { kind: "paste" });
    };
    const imports: Imports = {
        fromFile: () => fileRef.current?.click(),
        fromClipboard: () => void fromClipboard(),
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
            <AddressRow />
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
                        void file.text().then((t) => loadText(t, { kind: "file", name: file.name }));
                }}
            />
            {pasting === null ? null : (
                <PasteDialog
                    note={pasting.note}
                    initial={pasting.text}
                    onClose={() => setPasting(null)}
                    onLoad={(t) => {
                        setPasting(null);
                        loadText(t, { kind: "paste" });
                    }}
                />
            )}
            <Body loaded={loaded} engine={engine} now={now} imports={imports} />
        </div>
    );
}

function PasteDialog({
    note,
    initial,
    onClose,
    onLoad,
}: {
    note: string;
    initial: string;
    onClose: () => void;
    onLoad: (text: string) => void;
}) {
    const [text, setText] = useState(initial);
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
                {note === "" ? null : (
                    <Typography variant="body2" className="paste-note" role="note">
                        {note}
                    </Typography>
                )}
                <TextField
                    multiline
                    fullWidth
                    rows={12}
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    placeholder='{"schema": "issue-graph/input@2.0", …}'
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

interface BodyProps {
    loaded: GraphState["loaded"];
    engine: LayoutEngine;
    now: () => number;
    imports: Imports;
}

function Body({ loaded, engine, now, imports }: BodyProps) {
    switch (loaded.state) {
        case "loading":
            return (
                <Message>
                    Loading…
                    <ImportButtons imports={imports} />
                </Message>
            );
        case "missing":
            return (
                <Message>
                    There's no <code>.data/input.json</code> on the server yet. A producer writes it there (an{" "}
                    <code>issue-graph/input@2</code> document); then reload. Or import one, or drop a file on the page.
                    <ImportButtons imports={imports} />
                </Message>
            );
        case "refused":
            return (
                <Problems problems={loaded.problems}>
                    <ImportButtons imports={imports} />
                </Problems>
            );
        case "ready":
            return (
                <>
                    <Toolbar>
                        <ViewMenu />
                        <Filters />
                        {/* File Explorer's rule before its ⋯ (#94). */}
                        <Divider orientation="vertical" component="div" className="bar-sep" />
                        <MoreMenu imports={imports} />
                        <ClearFilters />
                        <FilterNote />
                    </Toolbar>
                    <Main engine={engine} now={now} />
                </>
            );
    }
}

/** With no graph on screen there's no bar, so no ⋯ menu: its two imports, as buttons (#62). */
function ImportButtons({ imports }: { imports: Imports }) {
    return (
        <span className="imports">
            <Button startIcon={<Glyph d={FILE_IN} />} onClick={imports.fromFile}>
                Import from file
            </Button>
            <Button startIcon={<Glyph d={CLIP_IN} />} onClick={imports.fromClipboard}>
                Import from clipboard
            </Button>
        </span>
    );
}

function Message({ children }: { children: ReactNode }) {
    return (
        <main className="message">
            <Typography>{children}</Typography>
        </main>
    );
}

/** A refused input: each problem with its JSON path, and a button to copy them all. */
export function Problems({ problems, children }: { problems: readonly Problem[]; children?: ReactNode }) {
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
                {children}
            </section>
        </main>
    );
}
