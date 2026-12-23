// GitHub as the server's source (src/server/source.ts): a project is a repository, its snapshot what
// fetch.ts reads through the user's own `gh`.
import { SourceError, type Source } from "../../src/server/source.ts";
import { projectName } from "../../src/server/project.ts";
import { Failed, fetchInput, realGh, type Gh } from "./fetch.ts";

export function githubSource(gh: Gh = realGh, now: () => number = Date.now): Source {
    return {
        kind: "github",
        async snapshot(project) {
            try {
                return (await fetchInput(gh, { repo: projectName(project) }, new Date(now()))).input;
            } catch (e) {
                if (e instanceof Failed) throw new SourceError(e.message, { cause: e });
                throw e;
            }
        },
    };
}
