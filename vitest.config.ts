// The tests run from this folder, apart from the page's Vite root (vite.config.ts).
import { defineConfig } from "vitest/config";

export default defineConfig({
    // One file at a time: the timing tests' budgets (tests/timing.test.ts, tests/layout.test.ts) hold
    // only when no other file is laying out or rendering beside them (#359: in parallel, about 2 runs
    // in 5 went past the analysis' 100 ms).
    test: { include: ["tests/**/*.test.ts"], fileParallelism: false },
});
