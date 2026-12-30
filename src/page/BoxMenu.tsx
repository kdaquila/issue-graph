// A box's right-click menu (#131): opened on a card or an open box by a right-click, or from the
// keyboard (Shift+F10 or the context-menu key on its focused main button), at the pointer (or under
// the button, from the keyboard). It holds Show only under #n, setting the Under filter (#130) in
// place, Stop showing only under while Under is set, and Hide #n and what depends on it, adding to
// the Not under filter (#171); the same filter state as the Filters menu,
// so its row, its chip (#132) and Clear filters all show and dismiss it. Built as a list of items so
// later ones (other in-context filters) slot in. Right-click on the empty canvas keeps the browser's
// menu. MUI's `Menu`, at a position (`anchorReference="anchorPosition"`, mui.md).
import ListItemIcon from "@mui/material/ListItemIcon";
import ListItemText from "@mui/material/ListItemText";
import Menu from "@mui/material/Menu";
import MenuItem from "@mui/material/MenuItem";
import type { KeyboardEvent } from "react";
import { label } from "../core/model.ts";
import { CROSS, EYE_OFF, FUNNEL, Glyph } from "./glyph.tsx";
import { notUnderOf } from "./filters.ts";
import { keepEscape } from "./menus.tsx";
import { useAnalysis } from "./snapshot.ts";
import { useGraph } from "./store.ts";

/** An open box menu: the item it's for, and where it opens, in the window's coordinates. */
export interface BoxMenuAt {
    readonly id: string;
    readonly x: number;
    readonly y: number;
}

/** A node's main button: what the menu's keys open it from, and where focus goes back to. */
const MAIN = ".card-main, .box-main";

/**
 * Where a box's menu opens for a `contextmenu` event on its node `el`: at the pointer when the event's
 * point lies on the node (a right-click), else under the node's main button (the keyboard, whose
 * event may carry 0, 0 or a point elsewhere, depending on the browser).
 */
export function menuPoint(el: Element, x: number, y: number): { x: number; y: number } {
    const box = el.getBoundingClientRect();
    if (x >= box.left && x <= box.right && y >= box.top && y <= box.bottom && box.width > 0) return { x, y };
    const main = el.querySelector(MAIN)?.getBoundingClientRect() ?? box;
    return { x: main.left + 8, y: main.bottom };
}

/** Whether a key opens a context menu: Shift+F10, or the keyboard's context-menu key. */
export function isMenuKey(e: Pick<KeyboardEvent, "key" | "shiftKey">): boolean {
    return e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey);
}

/**
 * Opens a node's menu from the keyboard: a `contextmenu` event dispatched on its main button, under
 * it, so the keyboard and the pointer take one path (the graph's `onNodeContextMenu`). The key's own
 * default (the browser's menu) is prevented.
 */
export function openFromKey(e: KeyboardEvent<HTMLElement>): void {
    if (!isMenuKey(e)) return;
    e.preventDefault();
    const r = e.currentTarget.getBoundingClientRect();
    e.currentTarget.dispatchEvent(
        new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: r.left + 8, clientY: r.bottom }),
    );
}

/** The node's main button for an item, to focus as the menu opens, so it gets focus back as it closes. */
export function mainOf(node: Element | null): HTMLElement | null {
    return node?.querySelector<HTMLElement>(MAIN) ?? null;
}

export function BoxMenu({ at, onClose }: { readonly at: BoxMenuAt | null; readonly onClose: () => void }) {
    const model = useAnalysis()?.model ?? null;
    const under = useGraph((s) => s.filters.under ?? null);
    const setUnder = useGraph((s) => s.setUnder);
    const aside = useGraph((s) => notUnderOf(s.filters));
    const setNotUnder = useGraph((s) => s.setNotUnder);
    if (model === null || at === null) return null;
    const key = label(model, at.id);
    const parent = (model.children.get(at.id)?.length ?? 0) > 0;
    const run = (f: () => void) => () => {
        onClose();
        f();
    };
    const items = [];
    if (under !== at.id)
        items.push(
            // A leaf offers it disabled (#131): the menu is the same on every box, and says why.
            <MenuItem key="under" disabled={!parent} onClick={run(() => setUnder(at.id))}>
                <ListItemIcon>
                    <Glyph d={FUNNEL} />
                </ListItemIcon>
                <ListItemText primary={`Show only under ${key}`} secondary={parent ? undefined : "Nothing under it"} />
            </MenuItem>,
        );
    if (under !== null)
        items.push(
            <MenuItem key="stop" onClick={run(() => setUnder(null))}>
                <ListItemIcon>
                    <Glyph d={CROSS} />
                </ListItemIcon>
                <ListItemText primary={`Stop showing only under ${label(model, under)}`} />
            </MenuItem>,
        );
    // Not on Under's own item (#171): it would leave nothing on screen.
    if (under !== at.id)
        items.push(
            <MenuItem
                key="hide"
                onClick={run(() => {
                    setNotUnder([...aside, at.id]);
                    // The box goes, and the focus the menu gives back to it would go to the page.
                    requestAnimationFrame(() => document.querySelector<HTMLElement>(".filters-btn")?.focus());
                })}
            >
                <ListItemIcon>
                    <Glyph d={EYE_OFF} />
                </ListItemIcon>
                <ListItemText primary={`Hide ${key} and what depends on it`} />
            </MenuItem>,
        );
    return (
        <Menu
            open
            onClose={onClose}
            onKeyDown={keepEscape}
            // A right-click on the open menu doesn't open the browser's over it.
            onContextMenu={(e) => e.preventDefault()}
            anchorReference="anchorPosition"
            anchorPosition={{ top: at.y, left: at.x }}
            slotProps={{
                paper: { className: "box-menu" },
                list: { "aria-label": `${key}'s menu`, disabledItemsFocusable: true },
            }}
        >
            {items}
        </Menu>
    );
}
