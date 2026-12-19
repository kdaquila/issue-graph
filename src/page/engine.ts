// The page's layout engine: ELK in a Web Worker (layout.worker.ts). Each request gets its own answer;
// the caller drops answers a newer request has replaced (Graph.tsx keeps only the latest).
import type { ElkNode } from "elkjs/lib/elk-api.js";
import type { LayoutEngine } from "./layout.ts";

type Answer = { seq: number; graph: ElkNode } | { seq: number; error: string };

/** A layout engine backed by a Web Worker, started on first use. */
export function workerEngine(): LayoutEngine {
    let worker: Worker | null = null;
    let seq = 0;
    const waiting = new Map<number, { resolve: (g: ElkNode) => void; reject: (e: Error) => void }>();
    return (graph) => {
        if (worker === null) {
            worker = new Worker(new URL("./layout.worker.ts", import.meta.url), { type: "module" });
            worker.addEventListener("message", (event: MessageEvent<Answer>) => {
                const answer = event.data;
                const w = waiting.get(answer.seq);
                waiting.delete(answer.seq);
                if (w === undefined) return;
                if ("error" in answer) w.reject(new Error(answer.error));
                else w.resolve(answer.graph);
            });
            worker.addEventListener("error", (event) => {
                for (const w of waiting.values()) w.reject(new Error(event.message || "The layout worker failed."));
                waiting.clear();
                // A worker that failed may answer nothing more: the next request starts a fresh one.
                worker?.terminate();
                worker = null;
            });
        }
        const id = ++seq;
        const promise = new Promise<ElkNode>((resolve, reject) => waiting.set(id, { resolve, reject }));
        // A worker has no origin to target.
        // oxlint-disable-next-line unicorn/require-post-message-target-origin
        worker.postMessage({ seq: id, graph });
        return promise;
    };
}
