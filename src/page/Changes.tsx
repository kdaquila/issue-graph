// The Changes tab (#361): the pending ops, each with its own undo; the errors that block export and
// the warnings that don't; Copy and Download of the changeset; and, once exported, Clear exported
// edits and Discard all. The app never sorts out what landed: the agent the changeset goes to
// reports that in conversation (the owner, #354's answer 13). The controls are MUI's (#394).
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Chip from "@mui/material/Chip";
import Typography from "@mui/material/Typography";
import { useState } from "react";
import type { Problem } from "../core/problems.ts";
import { label } from "../core/model.ts";
import { ItemChip } from "./chips.tsx";
import { describeOp, opKey, toChangeset } from "./edits.ts";
import { useGraph } from "./store.ts";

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

export function Changes({ now = () => new Date() }: { now?: () => Date }) {
    const base = useGraph((s) => s.base);
    const analysis = useGraph((s) => s.analysis);
    const edits = useGraph((s) => s.edits);
    const verdict = useGraph((s) => s.verdict);
    const applied = useGraph((s) => s.applied);
    const exported = useGraph((s) => s.exported);
    const withdrawEdit = useGraph((s) => s.withdrawEdit);
    const undo = useGraph((s) => s.undo);
    const redo = useGraph((s) => s.redo);
    const canUndo = useGraph((s) => s.past.length > 0);
    const canRedo = useGraph((s) => s.future.length > 0);
    const markExported = useGraph((s) => s.markExported);
    const clearExported = useGraph((s) => s.clearExported);
    const discardAll = useGraph((s) => s.discardAll);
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
    const copy = () => {
        const { at, text } = build();
        void navigator.clipboard?.writeText(text).then(
            () => {
                markExported(at);
                setSaid(`Copied ${edits.length} op${edits.length === 1 ? "" : "s"}: paste it into an AI session.`);
            },
            () => setSaid("Couldn't copy: the browser refused. Use Download instead."),
        );
    };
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
            <Box className="edit-row">
                <Button onClick={undo} disabled={!canUndo}>
                    Undo
                </Button>
                <Button onClick={redo} disabled={!canRedo}>
                    Redo
                </Button>
            </Box>
            {edits.length === 0 ? (
                <Typography className="none">
                    No pending edits. Select an item to edit its title, body, parent or blockers, or make a New item.
                </Typography>
            ) : (
                <>
                    {verdict.errors.length > 0 ? (
                        <ProblemList title="Errors: fix these to export" problems={verdict.errors} level="error" />
                    ) : null}
                    {verdict.warnings.length > 0 ? (
                        <ProblemList title="Warnings" problems={verdict.warnings} level="warning" />
                    ) : null}
                    <section className="psec">
                        <Typography variant="subtitle2" component="h3" className="psec-h">
                            Pending edits<span className="n"> ({edits.length})</span>
                        </Typography>
                        <ol className="ops">
                            {edits.map((e, i) => {
                                const path = `$.ops[${i}]`;
                                const id = e.op.op === "create" ? e.op.ref : e.op.item;
                                const flags = [
                                    failedPaths.has(path) ? "can't apply" : null,
                                    stalePaths.has(path) ? "changed since" : null,
                                    Date.parse(e.asOf) < Date.parse(base.source.asOf) ? "older snapshot" : null,
                                    exportedKeys.has(opKey(e.op)) ? "exported" : null,
                                ].filter((f) => f !== null);
                                return (
                                    <li key={`${i}:${opKey(e.op)}`} data-op={i}>
                                        {analysis.model.items.has(id) ? <ItemChip id={id} /> : null}{" "}
                                        <span className="op-text">{describeOp(e.op, name)}</span>
                                        {flags.map((f) => (
                                            <Chip
                                                key={f}
                                                size="small"
                                                variant="outlined"
                                                color={
                                                    f === "can't apply"
                                                        ? "error"
                                                        : f === "exported"
                                                          ? "default"
                                                          : "warning"
                                                }
                                                className="flag"
                                                label={f}
                                            />
                                        ))}
                                        <Button
                                            onClick={() => withdrawEdit(i)}
                                            title={
                                                e.op.op === "create"
                                                    ? `Takes back ${e.op.ref} and every edit that names it`
                                                    : "Takes back this edit"
                                            }
                                        >
                                            Undo this
                                        </Button>
                                    </li>
                                );
                            })}
                        </ol>
                    </section>
                    <section className="psec export">
                        <Typography variant="subtitle2" component="h3" className="psec-h">
                            Export the changeset
                        </Typography>
                        <Box className="edit-row">
                            <Button variant="contained" color="primary" onClick={copy} disabled={blocked}>
                                Copy changeset
                            </Button>
                            <Button onClick={download} disabled={blocked}>
                                Download
                            </Button>
                        </Box>
                        {blocked ? (
                            <Typography variant="body2" className="muted">
                                Export is off until the errors above are fixed.
                            </Typography>
                        ) : (
                            <Typography variant="body2" className="muted">
                                Paste it into an AI session: the agent checks each op against the tracker, shows you the
                                plan, and carries it out once you say go.
                            </Typography>
                        )}
                        {said === null ? null : (
                            <Typography variant="body2" role="status" className="said">
                                {said}
                            </Typography>
                        )}
                    </section>
                </>
            )}
            {exported !== null || edits.length > 0 ? (
                <section className="psec">
                    {exported !== null ? (
                        <Typography variant="body2" className="muted">
                            Last exported {new Date(exported.at).toLocaleString()}, {exported.keys.length} op
                            {exported.keys.length === 1 ? "" : "s"}. Once the agent has carried it out and the snapshot
                            is fresh, clear what was exported.
                        </Typography>
                    ) : null}
                    <Box className="edit-row">
                        {exported !== null ? (
                            <Button
                                onClick={() => {
                                    clearExported();
                                    setSaid(null);
                                }}
                            >
                                Clear exported edits
                            </Button>
                        ) : null}
                        {edits.length > 0 && !confirming ? (
                            <Button onClick={() => setConfirming(true)}>Discard all…</Button>
                        ) : null}
                    </Box>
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
                            Discard all {edits.length} pending edit{edits.length === 1 ? "" : "s"}? Undo brings them
                            back until you reload.
                        </Alert>
                    ) : null}
                </section>
            ) : null}
        </div>
    );
}

function ProblemList({
    title,
    problems,
    level,
}: {
    title: string;
    problems: readonly Problem[];
    level: "error" | "warning";
}) {
    return (
        <section className="psec" aria-label={title}>
            <Typography variant="subtitle2" component="h3" className="psec-h">
                {title}
                <span className="n"> ({problems.length})</span>
            </Typography>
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
