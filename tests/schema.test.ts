import { readFileSync } from "node:fs";
import { Value } from "typebox/value";
import { describe, expect, it } from "vitest";
import { FILES, render } from "../schema/generate.ts";
import { here, readJson } from "./helpers.ts";

describe("the generated schemas", () => {
    it.each(Object.keys(FILES))("%s matches its source", (name) => {
        const schema = FILES[name];
        if (schema === undefined) throw new Error(name);
        expect(readFileSync(here(`schema/${name}`), "utf8").replace(/\r\n/g, "\n")).toBe(render(schema));
    });

    it("are draft 2020-12, and the fixtures pass the generated files themselves", () => {
        const input = readJson("schema/input.schema.json") as Record<string, unknown>;
        const changeset = readJson("schema/changeset.schema.json") as Record<string, unknown>;
        expect(input["$schema"]).toBe("https://json-schema.org/draft/2020-12/schema");
        expect(Value.Check(input, readJson("fixtures/sample/input.json"))).toBe(true);
        expect(Value.Check(input, readJson("fixtures/other/input.json"))).toBe(true);
        expect(Value.Check(changeset, readJson("fixtures/changesets/example.json"))).toBe(true);
        expect(Value.Check(input, readJson("fixtures/broken/unknown-key.json"))).toBe(false);
    });
});
