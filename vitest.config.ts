// The tests run from this folder, apart from the page's Vite root (vite.config.ts).
import { defineConfig } from "vitest/config";

export default defineConfig({
    test: { include: ["tests/**/*.test.ts"] },
});
