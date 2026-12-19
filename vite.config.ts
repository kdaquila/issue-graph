// Vite serves the page, and the local input file at /data/input.json, in `npm run dev` and in
// `npm run serve` (a build plus `vite preview`). The file is read on every request, so a new
// snapshot shows on reload, and it never goes into the build. The file is `.data/input.json` beside
// the app unless `ISSUE_GRAPH_INPUT` names another (relative to the folder npm was run from), so a
// project keeps its own snapshot when the app is a plugin's shared copy (.claude/rules/plugin.md).
// Session plans (#1) are served read-only under /data/plans/ from the plans folder: the one
// `ISSUE_GRAPH_PLANS` names, else `plans/` beside the input `ISSUE_GRAPH_INPUT` names, else
// `.issue-graph/plans` in the folder npm was run from.
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Connect, Plugin } from "vite";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { servePlans } from "./src/plan/serve.ts";

/** Where the page asks for the input (src/page/load.ts), and where the file is. */
const INPUT_URL = "/data/input.json";
const INPUT_FILE = process.env.ISSUE_GRAPH_INPUT
    ? resolve(process.env.INIT_CWD ?? process.cwd(), process.env.ISSUE_GRAPH_INPUT)
    : fileURLToPath(new URL(".data/input.json", import.meta.url));

const FROM = process.env.INIT_CWD ?? process.cwd();
const PLANS_DIR = process.env.ISSUE_GRAPH_PLANS
    ? resolve(FROM, process.env.ISSUE_GRAPH_PLANS)
    : process.env.ISSUE_GRAPH_INPUT
      ? resolve(dirname(INPUT_FILE), "plans")
      : resolve(FROM, ".issue-graph/plans");
const plans: Connect.NextHandleFunction = servePlans(PLANS_DIR);

const serveInput: Connect.NextHandleFunction = (req, res, next) => {
    if (req.url?.split("?")[0] !== INPUT_URL) {
        next();
        return;
    }
    readFile(INPUT_FILE)
        .then((bytes) => {
            res.setHeader("Content-Type", "application/json");
            res.setHeader("Cache-Control", "no-store");
            res.end(bytes);
        })
        .catch(() => {
            res.statusCode = 404;
            res.end();
        });
};

function localInput(): Plugin {
    return {
        name: "issue-graph-local-input",
        configureServer(server) {
            server.middlewares.use(serveInput);
            server.middlewares.use(plans);
        },
        configurePreviewServer(server) {
            server.middlewares.use(serveInput);
            server.middlewares.use(plans);
        },
    };
}

export default defineConfig({
    root: "src/page",
    // Served from this machine only, so a chunk's size costs no download: ELK alone is 1.5 MB.
    build: { outDir: "../../dist", emptyOutDir: true, chunkSizeWarningLimit: 2000 },
    plugins: [react(), localInput()],
    server: { host: "127.0.0.1", port: 5180, strictPort: false },
    preview: { host: "127.0.0.1", port: 5181, strictPort: false },
});
