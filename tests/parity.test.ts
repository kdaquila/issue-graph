// Parity with the Python report (the repository's issue_graph.py, retired at #363), on the same
// issues: the `ogp` fixture, and fixtures/ogp/python-report.txt, saved from it. Both are frozen.
//
// Compared where the conventions haven't changed: what's ready and in flight, the critical path, the
// not-ready items holding work up (with their counts and folds), and the cycles.
//
// The differences by design (#354):
// - Ready is compared as a set: Python groups it by the Workstream field, which is gone; here it's
//   sorted by the profile's sort field (Priority), then the file's order.
// - Python's stalled lines name the workstreams held up; here they don't (no Workstream field).
// - Python's lanes, cross-workstream links and convention checks (the one-predecessor chain rule)
//   are retired with the Workstream field; the checks are #354's section 8 (tests/checks.test.ts).
// - The `[Status]` shown for a parent is its stored status, not Python's derived one: the app
//   derives states, not statuses (#354, section 5).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Input } from "../schema/input.ts";
import { analyse } from "../src/core/analyse.ts";
import { label } from "../src/core/model.ts";
import { here, readJson } from "./helpers.ts";

const python = readFileSync(here("fixtures/ogp/python-report.txt"), "utf8");
const a = analyse(readJson("fixtures/ogp/input.json") as Input);
const keys = (ids: readonly string[]) => ids.map((id) => label(a.model, id));

/** A section of the Python report: its lines after the heading, up to the blank line. */
function section(heading: string): string[] {
    const lines = python.split("\n");
    const start = lines.indexOf(`${heading}:`);
    if (start < 0) throw new Error(`no ${heading} section in the Python report`);
    const end = lines.indexOf("", start);
    return lines.slice(start + 1, end < 0 ? undefined : end);
}

const numbers = (lines: string[]) => lines.flatMap((l) => /^\s*(#\d+) \[/.exec(l)?.[1] ?? []);

describe("parity with issue_graph.py on the ogp fixture", () => {
    it("finds the same ready and in-flight items", () => {
        const lines = section("Ready");
        const split = lines.indexOf("  In flight:");
        const ready = numbers(split < 0 ? lines : lines.slice(0, split));
        const flight = split < 0 ? [] : numbers(lines.slice(split));
        expect(ready.length).toBeGreaterThan(0);
        expect(new Set(keys(a.ready))).toEqual(new Set(ready));
        expect(new Set(keys(a.inFlight))).toEqual(new Set(flight));
    });

    it("finds the same critical path", () => {
        const lines = section("Critical path");
        const length = Number(/(\d+) issues/.exec(lines[0] ?? "")?.[1]);
        expect(a.critical.length).toBe(length);
        expect(keys(a.critical.path)).toEqual(numbers(lines.slice(1)));
    });

    it("finds the same not-ready items holding work up, with the same counts and folds", () => {
        const expected = section("Stalled at a Draft").map((l) => {
            const m = /^ {2}(#\d+) .*: holds up (\d+) in [^;]*(?:; so do (\d+) of its Draft sub-issues)?$/.exec(l);
            if (m === null) throw new Error(`can't read ${l}`);
            return [m[1], Number(m[2]), Number(m[3] ?? 0)];
        });
        expect(expected.length).toBeGreaterThan(0);
        expect(a.stalled.map((s) => [label(a.model, s.item), s.held.length, s.folded.length])).toEqual(expected);
    });

    it("finds the same cycles", () => {
        const lines = section("Cycles").filter((l) => l !== "  None");
        expect(a.cycles.map((c) => keys(c))).toEqual(lines.map((l) => numbers(l.split(" <-> "))));
    });
});
