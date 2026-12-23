// Vite serves the page in `npm run dev` and in `npm run start` (a build plus `vite preview`), and,
// ahead of its files, the app's own requests (src/server/http.ts): each repository's snapshot, kept in
// `.data/` beside the app and read again from GitHub as its page loads. `ISSUE_GRAPH_INPUT` names one
// file (relative to the folder npm was run from) for `/` to show instead of the home page, never
// refreshed: the fixtures, the visual checks and another tracker's input (.claude/rules/stack.md). No
// snapshot ever goes into the build.
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { githubSource } from "./recipes/github/source.ts";
import { createHandler } from "./src/server/http.ts";
import { createSnapshots } from "./src/server/snapshots.ts";

const DATA = fileURLToPath(new URL(".data", import.meta.url));
const INPUT_FILE = process.env.ISSUE_GRAPH_INPUT
    ? resolve(process.env.INIT_CWD ?? process.cwd(), process.env.ISSUE_GRAPH_INPUT)
    : null;

function localData(): Plugin {
    const handler = createHandler(createSnapshots(DATA, githubSource()), INPUT_FILE);
    return {
        name: "issue-graph-local-data",
        configureServer(server) {
            server.middlewares.use(handler);
        },
        configurePreviewServer(server) {
            server.middlewares.use(handler);
        },
    };
}

/**
 * Leaves out one warning of the build's, about a file that isn't ours: `react-compiler-runtime` (React
 * Flow's) opens with "use no memo", which the bundler says it may drop. It's a note to React's
 * compiler, which this app doesn't use. Every other warning still shows.
 */
function quietDirective(): Plugin {
    return {
        name: "issue-graph-quiet-directive",
        onLog(_, log) {
            const known =
                log.code === "MODULE_LEVEL_DIRECTIVE" &&
                log.message.includes('"use no memo" in "node_modules/react-compiler-runtime/');
            return known ? false : undefined;
        },
    };
}

/** Vite's own list (8.4.1), which naming one replaces; a test compares them. */
const VITE_DENIES = [".env", ".env.*", "*.{crt,pem,key,p12,pfx,cer,der}", ".npmrc", ".yarnrc.yml", "**/.git/**"];

export default defineConfig({
    root: "src/page",
    // Served from this machine only, so a chunk's size costs no download: ELK alone is 1.5 MB.
    build: { outDir: "../../dist", emptyOutDir: true, chunkSizeWarningLimit: 2000 },
    plugins: [react(), localData(), quietDirective()],
    server: {
        host: "127.0.0.1",
        port: 5180,
        strictPort: false,
        // In dev Vite serves any file under the clone (`/@fs/…`), to every local port's page by default:
        // the snapshots go through the handler's guard alone, and no other page reads anything.
        cors: false,
        fs: { deny: [...VITE_DENIES, "**/.data/**"] },
    },
    // A fixed address: with 5181 taken it says so and stops, rather than moving to another port.
    preview: { host: "127.0.0.1", port: 5181, strictPort: true },
});
