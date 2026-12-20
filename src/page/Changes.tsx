// The Changes dialog (#361, a panel tab until #52, reworked by #70): under its title a line saying what
// it's for, then one list of the pending ops, each its item's chip, what it does and a trash button
// that takes it back; the errors that block export and the warnings that don't; once exported, when
// and Clear exported edits; and a row of Copy changeset, Download and, at its right end, Discard all….
// The app never sorts out what landed: the agent the changeset goes to reports that in conversation
// (the owner, #354's answer 13). The controls are MUI's (#394), their icons the page's `Glyph`s.
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Chip from "@mui/material/Chip";
import Dialog from "@mui/material/Dialog";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import IconButton from "@mui/material/IconButton";
import Typography from "@mui/material/Typography";
import { useEffect, useState } from "react";
import type { Problem } from "../core/problems.ts";
import { label } from "../core/model.ts";
import { ItemChip } from "./chips.tsx";
import { describeChange, describeOp, opKey, toChangeset } from "./edits.ts";
import { COPY, Glyph } from "./glyph.tsx";
import { useGraph } from "./store.ts";

/** Download: an arrow coming down onto a tray (#70). */
const DOWNLOAD = "M8 1.5V10M4.5 6.5 8 10 11.5 6.5M2.5 11V13.5H13.5V11";
/** Undo this edit and Discard all (#70): a bin, its lid and handle, two lines down it. */
const TRASH = "M2.5 4H13.5M6 4V2.5H10V4M3.8 4 4.6 13.5H11.4L12.2 4M6.8 6.5V11.5M9.2 6.5V11.5";

/** The changeset as text, ready to paste or save. */
export function changesetText(json: unknown): string {
    return `${JSON.stringify(json, null, 4)}\n`;
}

function newId(): string {
    return globalThis.crypto?.randomUUID?.() ?? `cs-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

/** A file name for the download: the source's name and the time, safe on every system. */
function fileName(name: string | undefined, at: string): string {
    const safe = (name ?? "changes").replace(/[^A-Za-z0-9._-]+/g, "-");
    return `changeset-${safe}-${at.slice(0, 19).replace(/[:T]/g, "")}.json`;
}

/**
 * Copies the pending edits to the clipboard as a changeset, as the Changes dialog's Copy changeset
 * and the ⋯ menu's Copy changes to clipboard (#62) do, marking them exported once it lands; it
 * resolves to what to tell the user. `why` says why there's nothing to copy (no edits, or errors
 * blocking export), or is null.
 */
export function useCopyChanges(now: () => Date = () => new Date()): {
    readonly copy: () => Promise<string>;
    readonly why: string | null;
} {
    const base = useGraph((s) => s.base);
    const edits = useGraph((s) => s.edits);
    const errors = useGraph((s) => s.verdict.errors.length);
    const markExported = useGraph((s) => s.markExported);
    const why =
        base === null || edits.length === 0
            ? "No pending edits to copy"
            : errors > 0
              ? `${errors} error${errors === 1 ? "" : "s"} block export: see Changes`
              : null;
    const copy = async (): Promise<string> => {
        if (why !== null || base === null) return why ?? "Nothing to copy.";
        const at = now().toISOString();
        const text = changesetText(toChangeset(base, edits, newId(), at));
        try {
            if (navigator.clipboard === undefined) throw new Error("no clipboard");
            await navigator.clipboard.writeText(text);
        } catch {
            return "Couldn't copy: the browser refused. Use Download in Changes instead.";
        }
        markExported(at);
        return `Copied ${edits.length} op${edits.length === 1 ? "" : "s"}: paste it into an AI session.`;
    };
    return { copy, why };
}

/**
 * The Changes dialog (#52), opened by the header's Changes (n) (#62) and rendered only while open, as Paste…
 * is: the list below, under "Changes (n)". Its ×, Escape or a click outside close it. Opening and
 * closing it change neither the selection nor the view.
 */
export function ChangesDialog() {
    const open = useGraph((s) => s.changesOpen);
    const setOpen = useGraph((s) => s.setChangesOpen);
    const count = useGraph((s) => s.edits.length);
    // The dialog takes Escape wherever the focus is, and it goes no further: not to the selection.
    // Taken on the window before anything else (capture), not by MUI's onKeyDown on the dialog: a
    // button the list drops (Undo this on the last op, Discard, Clear exported edits) leaves the
    // focus on the body, outside the dialog, where MUI never sees the key and the page's Escape would
    // clear the selection (found by hand).
    useEffect(() => {
        if (!open) return;
        // Delete and Backspace stop here too, or a selected arrow's link (#31) would go behind the
        // dialog: it holds no text field to type them in (found by /code-review).
        const onKey = (e: KeyboardEvent) => {
            if (e.key === "Delete" || e.key === "Backspace") {
                e.stopImmediatePropagation();
                return;
            }
            if (e.key !== "Escape") return;
            e.preventDefault();
            e.stopImmediatePropagation();
            setOpen(false);
        };
        addEventListener("keydown", onKey, { capture: true });
        return () => removeEventListener("keydown", onKey, { capture: true });
    }, [open, setOpen]);
    if (!open) return null;
    const close = () => setOpen(false);
    return (
        <Dialog
            open
            fullWidth
            maxWidth="md"
            scroll="paper"
            aria-labelledby="changes-title"
            aria-describedby="changes-sub"
            onClose={close}
            // The panel's background, not an elevated paper's: in dark mode MUI lightens a raised paper (#70).
            slotProps={{ paper: { className: "changes-paper" } }}
        >
            <DialogTitle id="changes-title" className="changes-title">
                <span>Changes ({count})</span>
                <IconButton size="small" aria-label="Close" onClick={close}>
                    ×
                </IconButton>
            </DialogTitle>
            <Typography id="changes-sub" variant="body2" className="changes-sub">
                Give these changes to your AI session to execute
            </Typography>
            <DialogContent dividers>
                <Changes />
            </DialogContent>
        </Dialog>
    );
}

export function Changes({ now = () => new Date() }: { now?: () => Date }) {
    const base = useGraph((s) => s.base);
    const analysis = useGraph((s) => s.analysis);
    const edits = useGraph((s) => s.edits);
    const verdict = useGraph((s) => s.verdict);
    const applied = useGraph((s) => s.applied);
    const exported = useGraph((s) => s.exported);
    const withdrawEdit = useGraph((s) => s.withdrawEdit);
    const markExported = useGraph((s) => s.markExported);
    const clearExported = useGraph((s) => s.clearExported);
    const discardAll = useGraph((s) => s.discardAll);
    const copier = useCopyChanges(now);
    const [said, setSaid] = useState<string | null>(null);
    const [confirming, setConfirming] = useState(false);
    if (base === null || analysis === null) return null;

    const name = (id: string) => label(analysis.model, id);
    const blocked = verdict.errors.length > 0;
    const exportedKeys = new Set(exported?.keys ?? []);
    const stalePaths = new Set((applied?.stale ?? []).map((p) => p.path));
    const failedPaths = new Set((applied?.problems ?? []).map((p) => p.path.replace(/\.[a-z]+$/, "")));

    const build = () => {
        const at = now().toISOString();
        return { at, text: changesetText(toChangeset(base, edits, newId(), at)) };
    };
    const copy = () => void copier.copy().then(setSaid);
    const download = () => {
        const { at, text } = build();
        if (typeof URL.createObjectURL !== "function") {
            setSaid("This browser can't save a file from the page.");
            return;
        }
        const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
        const a = document.createElement("a");
        a.href = url;
        a.download = fileName(base.source.name, at);
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 0);
        markExported(at);
        setSaid(`Saved ${a.download}: hand it to an AI session.`);
    };

    return (
        <div className="changes">
            {edits.length === 0 ? (
                <Typography className="none">
                    No pending edits. Select an item to edit its title, status, type, fields, parent, links, children or
                    body.
                </Typography>
            ) : (
                <ol className="ops">
                    {edits.map((e, i) => {
                        const path = `$.ops[${i}]`;
                        const id = e.op.item;
                        const known = analysis.model.items.has(id);
                        const flags = [
                            failedPaths.has(path) ? "can't apply" : null,
                            stalePaths.has(path) ? "changed since" : null,
                            Date.parse(e.asOf) < Date.parse(base.source.asOf) ? "older snapshot" : null,
                            exportedKeys.has(opKey(e.op)) ? "exported" : null,
                        ].filter((f) => f !== null);
                        return (
                            <li key={`${i}:${opKey(e.op)}`} data-op={i}>
                                {/* The item once: its chip (a jump to it) and the words without its number (#70). */}
                                {known ? <ItemChip id={id} /> : null}
                                <span className="op-text">
                                    {known ? describeChange(e.op, name, base.meta) : describeOp(e.op, name, base.meta)}
                                </span>
                                {flags.map((f) => (
                                    <Chip
                                        key={f}
                                        size="small"
                                        variant="outlined"
                                        color={f === "can't apply" ? "error" : f === "exported" ? "default" : "warning"}
                                        className="flag"
                                        label={f}
                                    />
                                ))}
                                <IconButton
                                    size="small"
                                    className="op-undo"
                                    aria-label="Undo this edit"
                                    title="Undo this edit"
                                    onClick={() => withdrawEdit(i)}
                                >
                                    <Glyph d={TRASH} />
                                </IconButton>
                            </li>
                        );
                    })}
                </ol>
            )}
            {edits.length > 0 && verdict.errors.length > 0 ? (
                <ProblemList label="Errors: fix these to export" problems={verdict.errors} level="error" />
            ) : null}
            {edits.length > 0 && verdict.warnings.length > 0 ? (
                <ProblemList label="Warnings" problems={verdict.warnings} level="warning" />
            ) : null}
            {exported === null ? null : (
                <Box className="exported-row">
                    <Typography variant="body2" className="muted">
                        Last exported {new Date(exported.at).toLocaleString()}, {exported.keys.length} op
                        {exported.keys.length === 1 ? "" : "s"}. Once the agent has carried it out and the snapshot is
                        fresh, clear what was exported.
                    </Typography>
                    <Button
                        onClick={() => {
                            clearExported();
                            setSaid(null);
                        }}
                    >
                        Clear exported edits
                    </Button>
                </Box>
            )}
            {edits.length === 0 ? null : (
                <>
                    <Box className="export-row">
                        <Button
                            variant="contained"
                            color="primary"
                            startIcon={<Glyph d={COPY} />}
                            onClick={copy}
                            disabled={blocked}
                        >
                            Copy changeset
                        </Button>
                        <Button
                            variant="outlined"
                            startIcon={<Glyph d={DOWNLOAD} />}
                            onClick={download}
                            disabled={blocked}
                        >
                            Download
                        </Button>
                        {confirming ? null : (
                            <Button
                                variant="outlined"
                                color="error"
                                className="discard-all"
                                startIcon={<Glyph d={TRASH} />}
                                onClick={() => setConfirming(true)}
                            >
                                Discard all…
                            </Button>
                        )}
                    </Box>
                    {blocked ? (
                        <Typography variant="body2" className="muted said">
                            Export is off until the errors above are fixed.
                        </Typography>
                    ) : null}
                    {said === null ? null : (
                        <Typography variant="body2" role="status" className="said">
                            {said}
                        </Typography>
                    )}
                    {confirming ? (
                        <Alert
                            severity="warning"
                            className="confirm"
                            action={
                                <>
                                    <Button
                                        color="error"
                                        onClick={() => {
                                            discardAll();
                                            setConfirming(false);
                                            setSaid(null);
                                        }}
                                    >
                                        Discard
                                    </Button>
                                    <Button onClick={() => setConfirming(false)}>Keep them</Button>
                                </>
                            }
                        >
                            Discard all {edits.length} pending edit{edits.length === 1 ? "" : "s"}? Ctrl+Z brings them
                            back until you reload.
                        </Alert>
                    ) : null}
                </>
            )}
        </div>
    );
}

/** The errors or the warnings, without a heading (#70): each line says its level; the region is named for screen readers. */
function ProblemList({
    label: name,
    problems,
    level,
}: {
    label: string;
    problems: readonly Problem[];
    level: "error" | "warning";
}) {
    return (
        <section className="psec problems-list" aria-label={name}>
            <ul className="lines">
                {problems.map((p, i) => (
                    <li key={i} className={`check ${level}`}>
                        <span className="lvl">{level}</span> {p.path.startsWith("$") ? <code>{p.path}</code> : null}{" "}
                        {p.message}
                    </li>
                ))}
            </ul>
        </section>
    );
}
