// What the server answered, in react-query's cache (#167): the raw answer for the page's address, and
// how the reading under way goes. `select` derives from it all that the page shows (`shownOf`: the
// analysis). The store holds the view alone, never an answer (.claude/rules/page.md).
// It's asked for once per page load, a page the browser's Back brings back whole counted as one, and on
// Refresh (#165) and Try again: no timer, and nothing on coming back to the tab or the network.
import {
    notifyManager,
    QueryClient,
    useQuery,
    useQueryClient,
    type QueryFunctionContext,
    type QueryKey,
} from "@tanstack/react-query";
import { createContext, useCallback, useContext, useEffect } from "react";
import { analyse, type Analysis } from "../core/analyse.ts";
import { projectAt } from "../server/project.ts";
import type { Progress } from "../server/source.ts";
import { loadInput, loadSaved, reasonOf, refresh, type Answer, type Loaded } from "./load.ts";

// At once, over a timer: what the cache holds and what's on screen never differ by a frame.
notifyManager.setScheduler((notify) => notify());

/** The page's cache. It asks only when told to: each default that asks by itself is off. */
export function createClient(): QueryClient {
    return new QueryClient({
        defaultOptions: {
            queries: {
                staleTime: Infinity,
                gcTime: Infinity,
                // A failure is said at once, with Try again.
                retry: false,
                retryOnMount: false,
                refetchOnMount: false,
                refetchOnWindowFocus: false,
                refetchOnReconnect: false,
                // The server is this machine's: it's there with no network.
                networkMode: "always",
                // Every snapshot is analysed whole: comparing it with the last, part by part, saves nothing.
                structuralSharing: false,
            },
        },
    });
}

/** The answer for an address: a repository's snapshot, or at `/` the developer's file or the home page. */
export const answerKey = (path: string): QueryKey => ["answer", path];
const readingKey = (path: string): QueryKey => ["reading", path];

/** How the latest reading for an address goes, beside its answer: these come before it (#163). */
export interface Reading {
    /** Which reading it is: an earlier one's news is dropped. */
    readonly run: number;
    /** How many issues are read so far; null until it's known. */
    readonly progress: Progress | null;
    /** Whether it's a first visit: nothing is saved to show meanwhile. */
    readonly first: boolean;
    /** Whether it put a newer snapshot in the place of one on screen. */
    readonly updated: boolean;
}

/** What the page shows of an answer: the transform its query runs (`select`). */
export interface Shown {
    readonly answer: Answer;
    readonly analysis: Analysis | null;
}
const shownMemo = new WeakMap<Answer, Shown>();

/** One per answer, however many components read it: a snapshot is analysed once. */
export function shownOf(answer: Answer): Shown {
    let shown = shownMemo.get(answer);
    if (shown === undefined) {
        shown = { answer, analysis: answer.state === "ready" ? analyse(answer.input) : null };
        shownMemo.set(answer, shown);
    }
    return shown;
}

/** The analysis of an address's cached snapshot, for the store's actions; null without one. */
export function analysisAt(client: QueryClient, path: string): Analysis | null {
    const answer = client.getQueryData<Answer>(answerKey(path));
    return answer === undefined ? null : shownOf(answer).analysis;
}

/**
 * Reads an address's answer. A repository's saved snapshot goes in the cache as soon as it's read, so
 * it shows while the server fetches a fresh one, which is the answer; `anew`, the person asked, so one
 * only seconds old won't do (#165).
 */
function reader(fetcher: typeof fetch, path: string, anew: boolean) {
    return async ({ client }: QueryFunctionContext): Promise<Answer> => {
        const project = projectAt(path);
        if (project === null)
            return loadInput(fetcher).catch((e: unknown) => ({
                state: "refused",
                problems: [{ path: "$", message: `Couldn't load: ${reasonOf(e)}` }],
            }));
        const last = client.getQueryData<Reading>(readingKey(path));
        const run = (last?.run ?? 0) + 1;
        const live = () => client.getQueryData<Reading>(readingKey(path))?.run === run;
        let reading: Reading = { run, progress: null, first: last?.first ?? false, updated: false };
        const say = (news: Partial<Reading>) => {
            reading = { ...reading, ...news };
            client.setQueryData<Reading>(readingKey(path), reading);
        };
        say({});
        const onScreen = () => client.getQueryData<Answer>(answerKey(path));
        try {
            if (onScreen() === undefined) {
                const saved = await loadSaved(fetcher, project);
                if (!live()) throw new Error("Left meanwhile.");
                if (saved === null) say({ first: true });
                else client.setQueryData<Answer>(answerKey(path), { state: "ready", input: saved });
            }
            const input = await refresh(
                fetcher,
                project,
                (progress) => {
                    if (live()) say({ progress });
                },
                anew,
            );
            const before = onScreen();
            // The same snapshot again, under 30 seconds old: what's on screen is it.
            if (before?.state === "ready" && before.input.source.asOf === input.source.asOf) return before;
            if (live()) say({ updated: before !== undefined });
            return { state: "ready", input };
        } catch (e) {
            // Trying again then shows the same page, its focus kept, over a bare "Loading…".
            if (live()) say({ first: true });
            throw e;
        }
    };
}

/** Runs `again` when the browser shows this page again as it was left (its back/forward cache): no effect runs then. */
function useRestored(again: () => void): void {
    useEffect(() => {
        const onShow = (e: PageTransitionEvent) => {
            if (e.persisted) again();
        };
        addEventListener("pageshow", onShow);
        return () => removeEventListener("pageshow", onShow);
    }, [again]);
}

/** Cuts off what's being read for `key` as the page is left: its failure is no news to one that may be restored. */
function useLeaving(key: string, path: string): void {
    const client = useQueryClient();
    useEffect(() => {
        const stop = () => {
            client.setQueryData<Reading>(readingKey(path), (r) => r && { ...r, run: r.run + 1 });
            void client.cancelQueries({ queryKey: [key, path] });
        };
        addEventListener("pagehide", stop);
        return () => removeEventListener("pagehide", stop);
    }, [client, key, path]);
}

/** Loads the page's address: what to show for it, its analysis, and what Refresh and Try again run. */
export function useAnswer(fetcher: typeof fetch, path: string) {
    const client = useQueryClient();
    // Neither `/` nor a repository's: the home page, which says so.
    const lost = path !== "/" && projectAt(path) === null;
    const { data, error } = useQuery({
        queryKey: answerKey(path),
        queryFn: reader(fetcher, path, false),
        enabled: !lost,
        select: shownOf,
    });
    const first = useReading(path)?.first ?? false;
    const ask = useCallback(
        (anew: boolean) => {
            if (lost) return;
            // Its failure is the query's, which the page shows.
            client
                .fetchQuery({ queryKey: answerKey(path), queryFn: reader(fetcher, path, anew), staleTime: 0 })
                .catch(() => {});
        },
        [client, fetcher, path, lost],
    );
    useRestored(useCallback(() => ask(false), [ask]));
    useLeaving("answer", path);
    const loaded: Loaded = lost
        ? { state: "home", lost: true }
        : data !== undefined
          ? data.answer
          : error !== null
            ? { state: "failed", reason: reasonOf(error) }
            : { state: first ? "reading" : "loading" };
    return { loaded, analysis: data?.analysis ?? null, again: useCallback(() => ask(true), [ask]) };
}

/** A list from the server, read as the page loads and as the browser's Back brings it back; a failed read keeps the last. */
export function useList<T>(name: string, fetcher: typeof fetch, load: (fetcher: typeof fetch) => Promise<T[]>) {
    const client = useQueryClient();
    const { data, error } = useQuery({ queryKey: ["list", name], queryFn: () => load(fetcher) });
    useRestored(
        useCallback(() => {
            client.fetchQuery({ queryKey: ["list", name], queryFn: () => load(fetcher), staleTime: 0 }).catch(() => {});
        }, [client, name, fetcher, load]),
    );
    useLeaving("list", name);
    return { list: data ?? null, reason: error === null ? null : reasonOf(error) };
}

/** The address on screen and its analysis, handed down by `App.tsx`: one query for the whole graph, not one per card. */
export const AnswerContext = createContext<{ readonly path: string; readonly analysis: Analysis | null }>({
    path: "/",
    analysis: null,
});

/** The analysis of the snapshot on screen, or null without one. */
export const useAnalysis = (): Analysis | null => useContext(AnswerContext).analysis;

/** How the latest reading goes, for the address on screen unless another's given. */
export function useReading(at?: string): Reading | undefined {
    const { path } = useContext(AnswerContext);
    return useQuery<Reading>({ queryKey: readingKey(at ?? path), enabled: false }).data;
}

/**
 * How the graph on screen stands with its source (#140): one `file`, never refreshed; or a
 * repository's snapshot, a newer one being fetched, the newest there was when last asked, or
 * one that couldn't be refreshed, and why.
 */
export type Freshness =
    { readonly state: "file" | "refreshing" | "current" } | { readonly state: "failed"; readonly reason: string };

export function useFreshness(): Freshness {
    const { path } = useContext(AnswerContext);
    const { fetchStatus, error } = useQuery<Answer>({ queryKey: answerKey(path), enabled: false });
    if (projectAt(path) === null) return { state: "file" };
    if (fetchStatus === "fetching") return { state: "refreshing" };
    return error === null ? { state: "current" } : { state: "failed", reason: reasonOf(error) };
}
