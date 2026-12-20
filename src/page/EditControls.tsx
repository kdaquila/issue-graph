// The edit controls in the toolbar's slot (#361): Undo, Redo and Changes (n), which opens the
// Changes dialog (#52, Changes.tsx), and the keyboard's
// undo and redo (Ctrl or ⌘ with Z, Shift+Z or Y) outside text fields. MUI's (#394). No New item…:
// the app makes no new items (#9).
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import { useEffect } from "react";
import { ChangesDialog } from "./Changes.tsx";
import { useGraph } from "./store.ts";

/** Whether a key goes to a text field, which keeps it. */
export function typing(target: EventTarget | null): boolean {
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
    const setChangesOpen = useGraph((s) => s.setChangesOpen);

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
            <Button onClick={undo} disabled={!canUndo} title="Undo (Ctrl+Z)">
                Undo
            </Button>
            <Button onClick={redo} disabled={!canRedo} title="Redo (Ctrl+Shift+Z)">
                Redo
            </Button>
            <Button
                className="changes-btn"
                color={errors > 0 ? "error" : count > 0 ? "secondary" : "inherit"}
                onClick={() => setChangesOpen(true)}
                aria-haspopup="dialog"
                title={errors > 0 ? `${errors} error${errors === 1 ? "" : "s"} block export` : undefined}
            >
                Changes ({count}){errors > 0 ? " ⚠" : ""}
            </Button>
            <ChangesDialog />
        </Box>
    );
}
