// GitHub as the server's source (src/server/source.ts): a project is a repository, its snapshot what
// fetch.ts reads through the user's own `gh`, and theirs are the repositories that login can reach.
import { SourceError, type Source } from "../../src/server/source.ts";
import { projectName } from "../../src/server/project.ts";
import { Failed, fetchInput, fetchProjects, realGh, type Gh } from "./fetch.ts";

export function githubSource(gh: Gh = realGh, now: () => number = Date.now): Source {
    return {
        kind: "github",
        async snapshot(project, progress) {
            const read = fetchInput(gh, { repo: projectName(project) }, new Date(now()), progress);
            return (await read.catch(inPlainWords)).input;
        },
        async projects() {
            return fetchProjects(gh).catch(inPlainWords);
        },
    };
}

function inPlainWords(e: unknown): never {
    if (e instanceof Failed) throw new SourceError(e.message, { cause: e });
    throw e;
}
