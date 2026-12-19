// The edit controls in the toolbar's slot (#361): New item…, Undo, Redo and Changes (n), and the
// keyboard's undo and redo (Ctrl or ⌘ with Z, Shift+Z or Y) outside text fields. MUI's (#394).
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { useEffect, useState } from "react";
import { Picker } from "./Editors.tsx";
import { useGraph } from "./store.ts";

function typing(target: EventTarget | null): boolean {
    return (
        target instanceof HTMLElement &&
        (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))
    );
}

export function EditControls() {
    const undo = useGraph((s) => s.undo);
    const redo = useGraph((s) => s.redo);
    const canUndo = useGraph((s) => s.past.length > 0);
    const canRedo = useGraph((s) => s.future.length > 0);
    const count = useGraph((s) => s.edits.length);
    const errors = useGraph((s) => s.verdict.errors.length);
    const setPanelTab = useGraph((s) => s.setPanelTab);
    const [creating, setCreating] = useState(false);

    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (!(e.ctrlKey || e.metaKey) || e.altKey || typing(e.target)) return;
            const k = e.key.toLowerCase();
            if (k === "z" && !e.shiftKey) {
                e.preventDefault();
                undo();
            } else if ((k === "z" && e.shiftKey) || k === "y") {
                e.preventDefault();
                redo();
            }
        };
        addEventListener("keydown", onKey);
        return () => removeEventListener("keydown", onKey);
    }, [undo, redo]);

    return (
        <Box component="span" className="edit-controls" role="group" aria-label="Edits">
            <Button onClick={() => setCreating(true)}>New item…</Button>
            <Button onClick={undo} disabled={!canUndo} title="Undo (Ctrl+Z)">
                Undo
            </Button>
            <Button onClick={redo} disabled={!canRedo} title="Redo (Ctrl+Shift+Z)">
                Redo
            </Button>
            <Button
                className="changes-btn"
                color={errors > 0 ? "error" : count > 0 ? "secondary" : "inherit"}
                onClick={() => setPanelTab("changes")}
                title={errors > 0 ? `${errors} error${errors === 1 ? "" : "s"} block export` : undefined}
            >
                Changes ({count}){errors > 0 ? " ⚠" : ""}
            </Button>
            {creating ? <NewItemDialog onClose={() => setCreating(false)} /> : null}
        </Box>
    );
}

/** A new item: its title, and its parent (the selection to start with); its body starts from the profile's. */
function NewItemDialog({ onClose }: { onClose: () => void }) {
    const analysis = useGraph((s) => s.analysis);
    const input = useGraph((s) => s.input);
    const selected = useGraph((s) => s.selected);
    const createItem = useGraph((s) => s.createItem);
    const jump = useGraph((s) => s.jump);
    const [title, setTitle] = useState("");
    const [parent, setParent] = useState<string | null>(selected);
    if (analysis === null || input === null) return null;
    const create = () => {
        if (title.trim() === "") return;
        const id = createItem(title.trim(), input.profile?.newItemBody ?? "", parent);
        onClose();
        if (id !== undefined) jump(id);
    };
    const parentItem = parent === null ? undefined : analysis.model.items.get(parent);
    return (
        <Dialog
            open
            fullWidth
            maxWidth="sm"
            aria-labelledby="new-item-title"
            onClose={onClose}
            onKeyDown={(e) => {
                // The dialog takes Escape (onClose), and it goes no further: not to the selection.
                if (e.key === "Escape") {
                    e.stopPropagation();
                    e.nativeEvent.stopImmediatePropagation();
                }
            }}
        >
            <form
                onSubmit={(e) => {
                    e.preventDefault();
                    create();
                }}
            >
                <DialogTitle id="new-item-title">New item</DialogTitle>
                <DialogContent className="new-item">
                    <TextField
                        label="Title"
                        fullWidth
                        margin="dense"
                        value={title}
                        autoFocus
                        onChange={(e) => setTitle(e.target.value)}
                    />
                    <Box className="field">
                        <Typography component="span">Parent: </Typography>
                        {parentItem === undefined ? (
                            <span className="muted">none (top level)</span>
                        ) : (
                            <>
                                <strong>{parentItem.key ?? parentItem.id}</strong> {parentItem.title}{" "}
                                <Button onClick={() => setParent(null)}>Top level</Button>
                            </>
                        )}
                        <Picker
                            analysis={analysis}
                            label="The new item's parent"
                            placeholder="Parent: #n or title"
                            allow={(id) => id !== parent}
                            onPick={setParent}
                        />
                    </Box>
                    <Typography variant="body2" className="muted">
                        {input.profile?.newItemBody === undefined
                            ? "Its body starts empty; edit it once it's made."
                            : "Its body starts from the profile's template; edit it once it's made."}
                    </Typography>
                </DialogContent>
                <DialogActions>
                    <Button onClick={onClose}>Cancel</Button>
                    <Button type="submit" variant="contained" color="primary" disabled={title.trim() === ""}>
                        Create
                    </Button>
                </DialogActions>
            </form>
        </Dialog>
    );
}
