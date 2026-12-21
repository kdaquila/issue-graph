// The chrome is monochrome (#101): the theme's primary colour, which MUI gives buttons, focus,
// links and selections, is the text's ink in both schemes, and nothing of the old orange is left.
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { Palette } from "@mui/material/styles";
import { theme } from "../src/page/theme.ts";

// With `cssVariables`, the theme carries both schemes' palettes; MUI's `Theme` type doesn't say so.
const schemes = (theme as unknown as { colorSchemes: Record<"light" | "dark", { palette: Palette }> }).colorSchemes;

describe("the theme", () => {
    it.each(["light", "dark"] as const)("makes primary the ink, on the background, in %s", (scheme) => {
        const p = schemes[scheme].palette;
        expect(p.primary.main).toBe(p.text.primary);
        expect(p.primary.contrastText).toBe(p.background.default);
    });

    it.each(["light", "dark"] as const)("makes secondary and info the muted ink in %s", (scheme) => {
        const p = schemes[scheme].palette;
        expect(p.secondary.main).toBe(p.text.secondary);
        expect(p.info.main).toBe(p.text.secondary);
    });

    it("leaves no orange accent in src/", () => {
        const dir = join(import.meta.dirname, "../src");
        const orange = readdirSync(dir, { recursive: true, encoding: "utf8" })
            .filter((f) => /\.(ts|tsx|css)$/.test(f))
            .filter((f) => /#c8481c|#f2784a/i.test(readFileSync(join(dir, f), "utf8")));
        expect(orange).toEqual([]);
    });
});
