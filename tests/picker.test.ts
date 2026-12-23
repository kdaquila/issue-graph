// @vitest-environment jsdom
// The item picker on its own (#93): its list opens on focus with nothing typed, narrows as you type,
// and is virtualized, so a large input draws far fewer options than it has items.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { analyse } from "../src/core/analyse.ts";
import { Picker } from "../src/page/Picker.tsx";
import { makeInput, type Short } from "./build.ts";

const N = 2000;
const big = analyse(makeInput(Array.from({ length: N }, (_, i): Short => [String(i + 1), "todo", null])));

beforeAll(() => {
    // react-window sizes its list by a ResizeObserver, which jsdom lacks: say the list is 300 px tall.
    globalThis.ResizeObserver ??= class {
        readonly callback: ResizeObserverCallback;
        constructor(callback: ResizeObserverCallback) {
            this.callback = callback;
        }
        observe(target: Element) {
            const size = [{ inlineSize: 320, blockSize: 300 }];
            const entry = {
                target,
                contentRect: { width: 320, height: 300 },
                borderBoxSize: size,
                contentBoxSize: size,
            } as unknown as ResizeObserverEntry;
            this.callback([entry], this as unknown as ResizeObserver);
        }
        unobserve() {}
        disconnect() {}
    } as unknown as typeof ResizeObserver;
});

afterEach(cleanup);

function setup() {
    const onPick = vi.fn<(id: string) => void>();
    render(
        createElement(Picker, {
            analysis: big,
            label: "Find an item",
            placeholder: "Find an item",
            onPick,
        }),
    );
    const box = screen.getByRole<HTMLInputElement>("combobox", { name: "Find an item" });
    return { box, onPick };
}

const options = () => within(screen.getByRole("listbox", { name: "Find an item: matches" })).getAllByRole("option");
const keys = () => options().map((o) => o.querySelector(".key")?.textContent);

describe("the item picker (#93)", () => {
    it("opens its whole list on focus, with nothing typed, in the model's order", () => {
        const { box } = setup();
        expect(box.placeholder).toBe("Find an item");
        expect(screen.queryByRole("listbox")).toBeNull();
        act(() => box.focus());
        expect(box.getAttribute("aria-expanded")).toBe("true");
        expect(keys().slice(0, 3)).toEqual(["#1", "#2", "#3"]);
        // Each option says where it sits in the whole list.
        expect(options()[0]!.getAttribute("aria-setsize")).toBe(String(N));
        expect(options()[0]!.getAttribute("aria-posinset")).toBe("1");
        // Nothing's highlighted until something's typed: Enter in a field just clicked picks nothing.
        expect(box.getAttribute("aria-activedescendant")).toBeNull();
    });

    it("is virtualized: far fewer options drawn than the input has items", () => {
        const { box } = setup();
        act(() => box.focus());
        const drawn = options().length;
        expect(drawn).toBeGreaterThan(5);
        expect(drawn).toBeLessThan(40);
        expect(document.querySelectorAll("[role=option]").length).toBe(drawn);
    });

    it("opens on a click too, after a pick closed it", () => {
        const { box, onPick } = setup();
        act(() => box.focus());
        fireEvent.click(options()[1]!);
        expect(onPick).toHaveBeenCalledWith("2");
        expect(screen.queryByRole("listbox")).toBeNull();
        fireEvent.mouseDown(box);
        expect(keys()[0]).toBe("#1");
    });

    it("narrows as you type, ranked as search ranks, the first match highlighted for Enter", () => {
        const { box, onPick } = setup();
        act(() => box.focus());
        fireEvent.change(box, { target: { value: "#19" } });
        // The exact key first, then the keys it starts.
        expect(keys().slice(0, 3)).toEqual(["#19", "#190", "#191"]);
        expect(options()[0]!.getAttribute("aria-setsize")).toBe("111");
        fireEvent.change(box, { target: { value: "Item 1999" } });
        expect(keys()).toEqual(["#1999"]);
        fireEvent.keyDown(box, { key: "Enter" });
        expect(onPick).toHaveBeenCalledWith("1999");
        fireEvent.change(box, { target: { value: "nothing like it" } });
        expect(screen.getByText("No match")).toBeTruthy();
    });

    it("brings a row the arrows reach into view, drawing it, past the rows first drawn", async () => {
        // jsdom has no scrollTo: give elements one that sets the offset and fires the scroll event, as
        // a browser's does, on which react-window draws the rows for the new offset.
        Element.prototype.scrollTo = function (this: Element, to?: ScrollToOptions | number) {
            if (typeof to === "object" && to.top !== undefined) this.scrollTop = to.top;
            this.dispatchEvent(new Event("scroll"));
        } as Element["scrollTo"];
        try {
            const { box } = setup();
            act(() => box.focus());
            const first = options().length;
            for (let i = 0; i < first + 10; i++) {
                await act(async () => {
                    fireEvent.keyDown(box, { key: "ArrowDown" });
                });
            }
            const row = document.getElementById(box.getAttribute("aria-activedescendant") ?? "");
            expect(row?.querySelector(".key")?.textContent).toBe(`#${first + 10}`);
            expect(row?.classList.contains("Mui-focused")).toBe(true);
        } finally {
            delete (Element.prototype as Partial<Element>).scrollTo;
        }
    });

    it("takes End, Home and a wrap round the ends to rows not drawn yet", () => {
        Element.prototype.scrollTo = function (this: Element, to?: ScrollToOptions | number) {
            if (typeof to === "object" && to.top !== undefined) this.scrollTop = to.top;
        } as Element["scrollTo"];
        try {
            const { box } = setup();
            act(() => box.focus());
            const active = () =>
                document.getElementById(box.getAttribute("aria-activedescendant") ?? "")?.querySelector(".key")
                    ?.textContent;
            fireEvent.keyDown(box, { key: "End" });
            expect(active()).toBe(`#${N}`);
            fireEvent.keyDown(box, { key: "Home" });
            expect(active()).toBe("#1");
            fireEvent.keyDown(box, { key: "ArrowUp" });
            expect(active()).toBe(`#${N}`);
            fireEvent.keyDown(box, { key: "ArrowDown" });
            expect(active()).toBe("#1");
            fireEvent.keyDown(box, { key: "End" });
            fireEvent.keyDown(box, { key: "PageUp" });
            expect(active()).toBe(`#${N - 5}`);
        } finally {
            delete (Element.prototype as Partial<Element>).scrollTo;
        }
    });
});
