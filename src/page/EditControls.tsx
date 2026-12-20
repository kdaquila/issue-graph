// Changes (n), at the header's top right since #62 (it was in the bar's edit controls, #361): a solid
// button opening the Changes dialog (#52, Changes.tsx), rendered beside it; and the keyboard's undo
// and redo (Ctrl or ⌘ with Z, Shift+Z or Y) outside text fields. The bar's Undo and Redo buttons are
// gone (#62, taking in #60); the dialog keeps its own. MUI's (#394). No New item…: the app makes no
// new items (#9).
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

/** Ctrl or ⌘ with Z undoes, with Shift+Z or Y redoes, outside a text field. */
function useUndoKeys() {
    const undo = useGraph((s) => s.undo);
    const redo = useGraph((s) => s.redo);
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
}

/**
 * The header's Changes (n): solid, in the accent, or the error colour with ⚠ when errors block
 * export; it opens the dialog with nothing pending too, which says so.
 */
export function ChangesButton() {
    const count = useGraph((s) => s.edits.length);
    const errors = useGraph((s) => s.verdict.errors.length);
    const setChangesOpen = useGraph((s) => s.setChangesOpen);
    useUndoKeys();
    return (
        <>
            <Button
                className="changes-btn"
                variant="contained"
                color={errors > 0 ? "error" : "primary"}
                onClick={() => setChangesOpen(true)}
                aria-haspopup="dialog"
                title={errors > 0 ? `${errors} error${errors === 1 ? "" : "s"} block export` : undefined}
            >
                Changes ({count}){errors > 0 ? " ⚠" : ""}
            </Button>
            <ChangesDialog />
        </>
    );
}
