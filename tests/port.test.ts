// The port `npm run start` serves on (src/server/port.ts, vite.config.ts).
import type { AddressInfo, Server } from "node:net";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { resolveConfig } from "vite";
import { afterEach, describe, expect, it } from "vitest";
import { HOST, PORTS, freePort } from "../src/server/port.ts";

const held: Server[] = [];

/** Another program, listening on a port (0: any free one); its port. */
function hold(port: number, host: string): Promise<number> {
    return new Promise((up, failed) => {
        const server = createServer();
        held.push(server);
        server.once("error", failed);
        server.listen(port, host, () => up((server.address() as AddressInfo).port));
    });
}

afterEach(async () => {
    await Promise.all(held.splice(0).map((s) => new Promise((down) => s.close(down))));
});

/** The settings `vite preview` would run with, given a port on its command line or none. */
function previewSettings(port?: number) {
    const configFile = fileURLToPath(new URL("../vite.config.ts", import.meta.url));
    const inline = { configFile, logLevel: "silent", preview: port === undefined ? {} : { port } } as const;
    return resolveConfig(inline, "serve", "production", "production", true);
}

describe("the port", () => {
    it("is the range's first, or the next one when a program holds it, on this address or on every one", async () => {
        for (const host of [HOST, "0.0.0.0"]) {
            // oxlint-disable-next-line no-await-in-loop
            const busy = await hold(0, host);
            // oxlint-disable-next-line no-await-in-loop
            const found = await freePort({ from: busy, to: busy + 20 });
            expect(found).toBeGreaterThan(busy);
            expect(found).toBeLessThanOrEqual(busy + 20);
        }
        const free = await hold(0, HOST);
        await new Promise((down) => held.pop()!.close(down));
        expect(await freePort({ from: free, to: free })).toBe(free);
    });

    it("says so when the whole range is taken, and how to pick another", async () => {
        const busy = await hold(0, HOST);
        await expect(freePort({ from: busy, to: busy })).rejects.toThrow(/busy or reserved\..*--port <n>/);
    });

    it("comes from the app's range for `npm run start`, unless one is asked for, which is never swapped", async () => {
        const { preview } = await previewSettings();
        expect(preview.port).toBeGreaterThanOrEqual(PORTS.from);
        expect(preview.port).toBeLessThanOrEqual(PORTS.to);
        expect(preview).toMatchObject({ host: HOST, strictPort: true });
        expect((await previewSettings(6123)).preview).toMatchObject({ port: 6123, strictPort: true });
    });
});
