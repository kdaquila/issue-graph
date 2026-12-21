/// <reference types="vite/client" />
// The page: loads the input (the local server's, or one imported from a file or the clipboard, or a
// file dropped), then shows the header (Changes at its top right, #62), the address row (#36), the bar, the graph and the panel; a refused input shows its problems instead.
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
import Link from "@mui/material/Link";
import MenuItem from "@mui/material/MenuItem";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { StoreApi } from "zustand";
import { formatProblem, type Problem } from "../core/problems.ts";
import { planInfo } from "../plan/plan.ts";
import { AddressRow } from "./AddressBar.tsx";
import { age, PLAN_STALE_MS } from "./describe.ts";
import { workerEngine } from "./engine.ts";
import { Main } from "./Dock.tsx";
import { ChangesButton } from "./EditControls.tsx";
import { FilterNote, Filters } from "./Filters.tsx";
import { CLIP_IN, FILE_IN, Glyph } from "./glyph.tsx";
import type { LayoutEngine } from "./layout.ts";
import { Logo } from "./Logo.tsx";
import { MoreMenu, type Imports } from "./MoreMenu.tsx";
import { fetchSource, listPlans, readInput, searchFor, sourceFromSearch, type PageSource } from "./load.ts";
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
    /** How often a plan is read again, in ms (#1); tests pass a short one. */
    pollMs?: number;
}

/** A plan is read again this often while it's shown, so the page follows the agent. */
export const POLL_MS = 2000;

export function App({ engine, store, fetcher, now = Date.now, pollMs = POLL_MS }: AppProps) {
    const graphStore = useMemo(() => store ?? createGraphStore(), [store]);
    const layout = useMemo(() => engine ?? workerEngine(), [engine]);
    return (
        <StyledEngineProvider enableCssLayer>
            <ThemeProvider theme={theme}>
                <CssBaseline />
                <GraphStoreContext.Provider value={graphStore}>
                    <Page engine={layout} fetcher={fetcher ?? fetch} now={now} pollMs={pollMs} />
                </GraphStoreContext.Provider>
            </ThemeProvider>
        </StyledEngineProvider>
    );
}

interface PageProps {
    engine: LayoutEngine;
    fetcher: typeof fetch;
    now: () => number;
    pollMs: number;
}

function Page({ engine, fetcher, now, pollMs }: PageProps) {
    const loaded = useGraph((s) => s.loaded);
    const setLoaded = useGraph((s) => s.setLoaded);
    const refresh = useGraph((s) => s.refresh);
    const select = useGraph((s) => s.select);
    const isPlan = useGraph((s) => s.input !== null && planInfo(s.input) !== null);
    const [dragging, setDragging] = useState(false);
    // The input or a plan, as the address names it (`?plan=<file>`); the plan picker changes it.
    const [source, setSource] = useState<PageSource>(() => sourceFromSearch(globalThis.location?.search ?? ""));
    // Why a newer copy (a plan's, or one Refresh read) was refused, while the last good one stays.
    const [liveProblem, setLiveProblem] = useState<string | null>(null);
    const [refreshing, setRefreshing] = useState(false);
    const graphStore = useContext(GraphStoreContext);
    // The source on screen now, so a Refresh answer for one that's been switched away from is dropped.
    const sourceNow = useRef(source);
    useEffect(() => {
        sourceNow.current = source;
    }, [source]);

    // Set once a file is opened, dropped or pasted: the server's answer, if it comes later, is dropped.
    const userLoaded = useRef(false);
    useEffect(() => {
        userLoaded.current = false;
        let stopped = false;
        let last: string | null = null;
        // Whether a good copy is on screen yet: until one is, each new copy loads as a first one, so a
        // plan that wasn't there (or didn't validate) when the page opened shows once it's written.
        let good = false;
        // One read at a time, so an older answer can never land after a newer one.
        let busy = false;
        const origin: Origin = source.kind === "plan" ? { kind: "plan", file: source.file } : { kind: "server" };
        const read = async (first: boolean) => {
            let got: Awaited<ReturnType<typeof fetchSource>>;
            try {
                got = await fetchSource(fetcher, source);
            } catch (e) {
                if (first && !stopped && !userLoaded.current)
                    setLoaded(
                        { state: "refused", problems: [{ path: "$", message: `Couldn't load: ${String(e)}` }] },
                        origin,
                    );
                return;
            }
            if (stopped || userLoaded.current) return;
            if (!("text" in got)) {
                if (!first) return; // A plan that's gone for a moment keeps its last copy on screen.
                if (got.status === 404 && source.kind === "input") setLoaded({ state: "missing" }, origin);
                else
                    setLoaded(
                        {
                            state: "refused",
                            problems: [
                                {
                                    path: "$",
                                    message:
                                        got.status === 404 && source.kind === "plan"
                                            ? `The server has no plan "${source.file}".`
                                            : `The server answered ${got.status}.`,
                                },
                            ],
                        },
                        origin,
                    );
                return;
            }
            if (got.text === last) return;
            last = got.text;
            const next = readInput(got.text);
            if (!good) {
                setLoaded(next, origin);
                good = next.state === "ready";
            } else if (next.state === "ready") {
                setLiveProblem(null);
                refresh(next.input);
            } else if (next.state === "refused") {
                setLiveProblem(
                    `The plan's latest copy was refused, so the last good one stays: ${next.problems.map(formatProblem).join("\n")}`,
                );
            }
        };
        const tick = (first: boolean) => {
            if (busy) return;
            busy = true;
            void read(first).finally(() => {
                busy = false;
            });
        };
        tick(true);
        // Only a plan is followed live: a tracker's snapshot changes when it's fetched again.
        const timer = source.kind === "plan" ? setInterval(() => tick(false), pollMs) : undefined;
        return () => {
            stopped = true;
            if (timer !== undefined) clearInterval(timer);
        };
    }, [fetcher, setLoaded, refresh, source, pollMs]);

    // Back and Forward move between the sources picked, as the address says.
    useEffect(() => {
        const onPop = () => {
            setLiveProblem(null);
            setSource(sourceFromSearch(globalThis.location?.search ?? ""));
        };
        addEventListener("popstate", onPop);
        return () => removeEventListener("popstate", onPop);
    }, []);

    const pick = (next: PageSource) => {
        globalThis.history?.pushState(null, "", `${globalThis.location?.pathname ?? "/"}${searchFor(next)}`);
        setLiveProblem(null);
        setSource(next);
    };

    // Escape clears the selection (an open list or dialog takes it first, and stops it there).
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.key === "Escape") select(null);
        };
        addEventListener("keydown", onKey);
        return () => removeEventListener("keydown", onKey);
    }, [select]);

    // Refresh (#36): reads the source again from the local server, in place, as a plan's live copy
    // is (`refresh`): what's open, the selection, the filters, the zoom and the pending edits stay.
    // A copy of another source loads as a new one; a refused copy leaves the one on screen.
    const reread = async () => {
        if (graphStore === null) return;
        setRefreshing(true);
        try {
            const got = await fetchSource(fetcher, source);
            if (userLoaded.current || sourceNow.current !== source) return;
            if (!("text" in got)) {
                setLiveProblem(`Refresh: the server answered ${got.status}, so the copy on screen stays.`);
                return;
            }
            const next = readInput(got.text);
            if (next.state !== "ready") {
                setLiveProblem(
                    next.state === "refused"
                        ? `Refresh: the server's copy was refused, so the one on screen stays: ${next.problems.map(formatProblem).join("\n")}`
                        : "Refresh: the server has no input now, so the copy on screen stays.",
                );
                return;
            }
            setLiveProblem(null);
            const { base, origin } = graphStore.getState();
            const same =
                base !== null &&
                base.source.kind === next.input.source.kind &&
                (base.source.name ?? "") === (next.input.source.name ?? "");
            if (same) graphStore.getState().refresh(next.input);
            else setLoaded(next, origin);
        } catch (e) {
            setLiveProblem(`Refresh: couldn't read the server (${String(e)}), so the copy on screen stays.`);
        } finally {
            setRefreshing(false);
        }
    };
    const fromServer = useGraph((s) => s.origin.kind === "server" || s.origin.kind === "plan");

    const loadText = (text: string, origin: Origin) => {
        setLiveProblem(null);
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
            className={isPlan ? "page plan" : "page"}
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
            <Header now={now} fetcher={fetcher} source={source} onPick={pick} />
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
            {liveProblem === null ? null : (
                <p className="live-problem" role="alert">
                    ⚠ {liveProblem}
                </p>
            )}
            <Body
                loaded={loaded}
                engine={engine}
                onRefresh={fromServer ? () => void reread() : null}
                refreshing={refreshing}
                imports={imports}
            />
        </div>
    );
}

interface HeaderProps {
    now: () => number;
    fetcher: typeof fetch;
    source: PageSource;
    onPick: (source: PageSource) => void;
}

function Header({ now, fetcher, source, onPick }: HeaderProps) {
    const input = useGraph((s) => s.input);
    const origin = useGraph((s) => s.origin);
    const plan = input === null ? null : planInfo(input);
    // A plan's age is shown live, so it ticks while nothing changes.
    const [, tick] = useState(0);
    useEffect(() => {
        if (plan === null) return;
        const timer = setInterval(() => tick((n) => n + 1), 30_000);
        return () => clearInterval(timer);
    }, [plan]);
    const a = input === null ? null : age(input.source.asOf, now(), plan === null ? undefined : PLAN_STALE_MS);
    const from =
        origin.kind === "server" || origin.kind === "plan"
            ? "the local server"
            : origin.kind === "file"
              ? origin.name
              : "pasted text";
    return (
        <header className="top">
            <div className="brand">
                <Logo />
                <Typography variant="h6" component="h1">
                    Issue Graph
                </Typography>
            </div>
            <PlanPicker fetcher={fetcher} source={source} onPick={onPick} />
            {input === null ? null : plan !== null ? (
                <p className="source plan-head">
                    Plan: <strong>{plan.title}</strong>
                    {plan.links.map((l) => (
                        <Link
                            key={l.rel}
                            className="plan-link"
                            href={l.url}
                            target="_blank"
                            rel="noreferrer"
                            title={l.rel === "pr" ? "The pull request" : "The issue it serves"}
                        >
                            {l.label}
                        </Link>
                    ))}{" "}
                    · updated{" "}
                    <time dateTime={input.source.asOf} title={input.source.asOf}>
                        {a?.text}
                    </time>
                    {a?.stale === true ? (
                        <span className="stale" role="note">
                            {" "}
                            ⚠ no change for over {Math.round(PLAN_STALE_MS / 60000)} min: is the session still working?
                        </span>
                    ) : null}
                </p>
            ) : (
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
            {/* Changes at the top right (#62), while an input is on screen. */}
            {input === null ? null : (
                <div className="top-end">
                    <ChangesButton />
                </div>
            )}
        </header>
    );
}

/**
 * Switches between the server's input and its session plans (#1), newest first. Shown only when the
 * server has a plan; the list is read again whenever the picker opens, so a new plan shows up.
 */
function PlanPicker({
    fetcher,
    source,
    onPick,
}: {
    fetcher: typeof fetch;
    source: PageSource;
    onPick: (s: PageSource) => void;
}) {
    const [plans, setPlans] = useState<readonly string[]>([]);
    const refreshList = () => void listPlans(fetcher).then((list) => setPlans(list.map((p) => p.file)));
    useEffect(refreshList, [fetcher]);
    const current = source.kind === "plan" ? source.file : "";
    const files = current !== "" && !plans.includes(current) ? [current, ...plans] : plans;
    if (files.length === 0) return null;
    return (
        <TextField
            select
            className="plan-pick"
            label="Showing"
            value={current}
            onChange={(e) => onPick(e.target.value === "" ? { kind: "input" } : { kind: "plan", file: e.target.value })}
            slotProps={{ select: { onOpen: refreshList } }}
        >
            <MenuItem value="">The issues</MenuItem>
            {files.map((f) => (
                <MenuItem key={f} value={f}>
                    Plan: {f.replace(/\.json$/i, "")}
                </MenuItem>
            ))}
        </TextField>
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
    onRefresh: (() => void) | null;
    refreshing: boolean;
    imports: Imports;
}

function Body({ loaded, engine, onRefresh, refreshing, imports }: BodyProps) {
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
                    <AddressRow onRefresh={onRefresh} refreshing={refreshing} />
                    <Toolbar>
                        <ViewMenu />
                        <Filters />
                        {/* File Explorer's rule before its ⋯ (#94). */}
                        <Divider orientation="vertical" component="div" className="bar-sep" />
                        <MoreMenu imports={imports} />
                        <FilterNote />
                    </Toolbar>
                    <Main engine={engine} />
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
