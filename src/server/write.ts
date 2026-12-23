// Writing a file whole or not at all: a snapshot can be read while it's written.
import { rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";

let count = 0;

/** Writes the text to a temporary file beside the target, then renames it over the target. */
export async function writeAtomic(file: string, text: string): Promise<void> {
    const tmp = join(dirname(file), `.${basename(file)}.${process.pid}.${Date.now()}.${count++}.tmp`);
    try {
        await writeFile(tmp, text, "utf8");
        // Windows refuses a rename over a file another process has open for a moment (a server
        // reading it): try again, briefly, before giving up.
        for (let attempt = 0; ; attempt++) {
            try {
                // One attempt after another is the point.
                // oxlint-disable-next-line no-await-in-loop
                await rename(tmp, file);
                return;
            } catch (e) {
                const code = (e as NodeJS.ErrnoException).code;
                if (attempt >= 20 || (code !== "EPERM" && code !== "EBUSY" && code !== "EACCES")) throw e;
                // oxlint-disable-next-line no-await-in-loop
                await wait(25);
            }
        }
    } catch (e) {
        await rm(tmp, { force: true });
        throw e;
    }
}
