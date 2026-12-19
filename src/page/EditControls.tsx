// The edit controls in the toolbar's slot (#361): New item…, Undo, Redo and Changes (n), and the
// keyboard's undo and redo (Ctrl or ⌘ with Z, Shift+Z or Y) outside text fields.
import { useEffect, useRef, useState } from "react";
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
        <span className="edit-controls" role="group" aria-label="Edits">
            <button type="button" onClick={() => setCreating(true)}>
                New item…
            </button>
            <button type="button" onClick={undo} disabled={!canUndo} title="Undo (Ctrl+Z)">
                Undo
            </button>
            <button type="button" onClick={redo} disabled={!canRedo} title="Redo (Ctrl+Shift+Z)">
                Redo
            </button>
            <button
                type="button"
                className={`changes-btn${errors > 0 ? " bad" : count > 0 ? " some" : ""}`}
                onClick={() => setPanelTab("changes")}
                title={errors > 0 ? `${errors} error${errors === 1 ? "" : "s"} block export` : undefined}
            >
                Changes ({count}){errors > 0 ? " ⚠" : ""}
            </button>
            {creating ? <NewItemDialog onClose={() => setCreating(false)} /> : null}
        </span>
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
    const ref = useRef<HTMLDialogElement>(null);
    useEffect(() => {
        const d = ref.current;
        if (d === null || d.open) return;
        if (typeof d.showModal === "function") d.showModal();
        else d.setAttribute("open", ""); // where dialogs aren't modal (jsdom)
    }, []);
    if (analysis === null || input === null) return null;
    const create = () => {
        if (title.trim() === "") return;
        const id = createItem(title.trim(), input.profile?.newItemBody ?? "", parent);
        onClose();
        if (id !== undefined) jump(id);
    };
    const parentItem = parent === null ? undefined : analysis.model.items.get(parent);
    return (
        <dialog
            ref={ref}
            className="paste new-item"
            aria-labelledby="new-item-title"
            onCancel={(e) => {
                e.preventDefault();
                onClose();
            }}
            onKeyDown={(e) => {
                if (e.key === "Escape") {
                    e.stopPropagation();
                    e.nativeEvent.stopImmediatePropagation();
                    onClose();
                }
            }}
        >
            <h2 id="new-item-title">New item</h2>
            <form
                onSubmit={(e) => {
                    e.preventDefault();
                    create();
                }}
            >
                <label className="field">
                    Title
                    <input type="text" value={title} autoFocus onChange={(e) => setTitle(e.target.value)} />
                </label>
                <div className="field">
                    Parent:{" "}
                    {parentItem === undefined ? (
                        <span className="muted">none (top level)</span>
                    ) : (
                        <>
                            <strong>{parentItem.key ?? parentItem.id}</strong> {parentItem.title}{" "}
                            <button type="button" className="small" onClick={() => setParent(null)}>
                                Top level
                            </button>
                        </>
                    )}
                    <Picker
                        analysis={analysis}
                        label="The new item's parent"
                        placeholder="Parent: #n or title"
                        allow={(id) => id !== parent}
                        onPick={setParent}
                    />
                </div>
                <p className="muted">
                    {input.profile?.newItemBody === undefined
                        ? "Its body starts empty; edit it once it's made."
                        : "Its body starts from the profile's template; edit it once it's made."}
                </p>
                <p className="actions">
                    <button type="button" onClick={onClose}>
                        Cancel
                    </button>
                    <button type="submit" disabled={title.trim() === ""}>
                        Create
                    </button>
                </p>
            </form>
        </dialog>
    );
}
