// Writes the JSON Schema files from their TypeBox sources: `npm run schema`.
// `npm run schema:check` fails instead if a written file doesn't match its source.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { TSchema } from "typebox";
import { Changeset } from "./changeset.ts";
import { Input } from "./input.ts";

const DRAFT = "https://json-schema.org/draft/2020-12/schema";

/** Each generated file, by name, with its source schema. */
export const FILES: Record<string, TSchema> = {
    "input.schema.json": Input,
    "changeset.schema.json": Changeset,
};

/** A schema as the text of its JSON Schema file, draft 2020-12. */
export function render(schema: TSchema): string {
    return JSON.stringify({ $schema: DRAFT, ...schema }, null, 2) + "\n";
}

function main(check: boolean): void {
    const stale: string[] = [];
    for (const [name, schema] of Object.entries(FILES)) {
        const path = fileURLToPath(new URL(name, import.meta.url));
        const text = render(schema);
        if (!check) {
            writeFileSync(path, text);
            console.log(`wrote schema/${name}`);
            continue;
        }
        let current = "";
        try {
            current = readFileSync(path, "utf8").replace(/\r\n/g, "\n");
        } catch {
            // A missing file is stale.
        }
        if (current !== text) stale.push(name);
    }
    if (stale.length > 0) {
        console.error(`schema/${stale.join(", schema/")} doesn't match its source: run \`npm run schema\`.`);
        process.exit(1);
    }
    if (check) console.log("The generated schemas match their source.");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main(process.argv.includes("--check"));
