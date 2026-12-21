// The keyboard's undo and redo (Ctrl or ⌘ with Z, Shift+Z or Y) outside text fields, for the whole
// page (`Page` in App.tsx). Changes (n) was a header button opening a dialog (#62, #52) until #103
// moved the pending edits into the side panel's Changes view (Panel.tsx). No Undo or Redo buttons
// (#62, taking in #60). MUI's (#394). No New item…: the app makes no new items (#9).
import { useEffect } from "react";
import { useGraph } from "./store.ts";

/** Whether a key goes to a text field, which keeps it. */
export function typing(target: EventTarget | null): boolean {
    return (
        target instanceof HTMLElement &&
        (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))
    );
}

/** Ctrl or ⌘ with Z undoes, with Shift+Z or Y redoes, outside a text field. */
export function useUndoKeys() {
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
