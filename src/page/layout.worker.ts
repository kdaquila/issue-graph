// The layout's Web Worker: ELK runs here, so laying out a few hundred items never blocks the page.
// It answers each request with its `seq`, so the page can match an answer to its request.
import ELK from "elkjs/lib/elk.bundled.js";
import type { ElkNode } from "elkjs/lib/elk-api.js";
import { layOut } from "./layout.ts";

const elk = new ELK();

self.addEventListener("message", (event: MessageEvent<{ seq: number; graph: ElkNode }>) => {
    const { seq, graph } = event.data;
    layOut((g) => elk.layout(g), graph).then(
        // A worker posts to the page that started it: there's no target origin to give.
        // oxlint-disable-next-line unicorn/require-post-message-target-origin
        (laid) => self.postMessage({ seq, graph: laid }),
        // oxlint-disable-next-line unicorn/require-post-message-target-origin
        (error: unknown) => self.postMessage({ seq, error: String(error) }),
    );
});
