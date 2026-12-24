// Which port `npm run start` serves on: the first free one of a range (vite.config.ts), over Vite's own
// search, which has no end.
import { createServer } from "node:net";

/** The address the app is served on: this machine only. */
export const HOST = "127.0.0.1";

/** The ports `npm run start` tries, in order, both ends included. */
export const PORTS = { from: 5181, to: 5199 } as const;

/** Why the port can't be listened on at that address, as Node's error code; null when it can. */
function refusal(port: number, host: string): Promise<string | null> {
    return new Promise((done) => {
        const probe = createServer();
        probe.once("error", (e: NodeJS.ErrnoException) => done(e.code ?? "unknown"));
        probe.listen(port, host, () => probe.close(() => done(null)));
    });
}

/**
 * Whether the app can have the port. A program listening on every address holds it too, though Windows
 * would let both have it; any other trouble with those addresses (no IPv6, say) doesn't matter.
 */
async function isFree(port: number): Promise<boolean> {
    if ((await refusal(port, HOST)) !== null) return false;
    for (const every of ["0.0.0.0", "::"]) {
        // One probe at a time: they'd get in each other's way.
        // oxlint-disable-next-line no-await-in-loop
        if ((await refusal(port, every)) === "EADDRINUSE") return false;
    }
    return true;
}

/** The first free port of the range; an error saying what to do when every one is taken. */
export async function freePort({ from, to }: { readonly from: number; readonly to: number } = PORTS): Promise<number> {
    for (let port = from; port <= to; port++) {
        // The first free one is wanted, so one after another.
        // oxlint-disable-next-line no-await-in-loop
        if (await isFree(port)) return port;
    }
    throw new Error(
        `Every port from ${from} to ${to} is busy or reserved. Stop a program using one, or pick another: npm run start -- --port <n>`,
    );
}
