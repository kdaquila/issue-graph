// The home page (#140), at `/`: a box to type a repository's owner/name, and the repositories opened
// before, the latest first, from the server's saved snapshots (nothing is fetched for the list).
import Button from "@mui/material/Button";
import List from "@mui/material/List";
import ListItem from "@mui/material/ListItem";
import ListItemButton from "@mui/material/ListItemButton";
import ListItemText from "@mui/material/ListItemText";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { useCallback, useEffect, useRef, useState } from "react";
import { parseProject, projectName } from "../server/project.ts";
import type { Opened } from "../server/snapshots.ts";
import { age } from "./describe.ts";
import { loadOpened, reasonOf } from "./load.ts";
import { useRestored } from "./useLoad.ts";

interface HomeProps {
    readonly fetcher: typeof fetch;
    readonly now: () => number;
    /** Goes to an address. */
    readonly go: (path: string) => void;
    /** Whether the address was neither this page's nor a repository's. */
    readonly lost: boolean;
}

export function Home({ fetcher, now, go, lost }: HomeProps) {
    const [text, setText] = useState("");
    const [refused, setRefused] = useState(false);
    return (
        <main className="message home">
            {lost ? (
                <Typography role="alert" className="home-lost">
                    There's no page at this address: a repository's is <code>/owner/name</code>.
                </Typography>
            ) : null}
            <form
                className="home-open"
                onSubmit={(e) => {
                    e.preventDefault();
                    const project = parseProject(text);
                    if (project === null) setRefused(true);
                    else go(`/${projectName(project)}`);
                }}
            >
                <TextField
                    size="small"
                    fullWidth
                    autoFocus
                    label="Open a repository"
                    placeholder="owner/name"
                    value={text}
                    onChange={(e) => {
                        setText(e.target.value);
                        setRefused(false);
                    }}
                    error={refused}
                    helperText={refused ? "Type it as owner/name." : " "}
                    slotProps={{
                        inputLabel: { shrink: true },
                        htmlInput: { autoCapitalize: "off", autoComplete: "off", spellCheck: false },
                    }}
                />
                <Button type="submit" variant="contained" color="primary">
                    Open
                </Button>
            </form>
            <Recent fetcher={fetcher} now={now} />
        </main>
    );
}

function Recent({ fetcher, now }: Pick<HomeProps, "fetcher" | "now">) {
    const [got, setGot] = useState<{ opened: Opened[] } | { reason: string } | null>(null);
    // The latest reading: an earlier one's answer is dropped.
    const run = useRef(0);
    const read = useCallback(() => {
        const mine = ++run.current;
        const live = () => run.current === mine;
        loadOpened(fetcher).then(
            (opened) => live() && setGot({ opened }),
            (e: unknown) => live() && setGot({ reason: reasonOf(e) }),
        );
    }, [fetcher]);
    const stop = useCallback(() => {
        run.current++;
    }, []);
    useEffect(() => {
        read();
        return stop;
    }, [read, stop]);
    // Back from a repository opened since, the list is read again.
    useRestored(read);
    if (got === null) return null;
    if ("reason" in got)
        return <Typography role="alert">The repositories opened before can't be listed. {got.reason}</Typography>;
    if (got.opened.length === 0)
        return <Typography className="muted">The repositories you open are listed here.</Typography>;
    return (
        <section aria-labelledby="opened">
            <Typography variant="h6" component="h2" id="opened">
                Opened before
            </Typography>
            <List className="home-list" aria-labelledby="opened">
                {got.opened.map((o) => (
                    <ListItem key={o.name} disablePadding>
                        <ListItemButton component="a" href={`/${o.name}`}>
                            <ListItemText primary={o.name} />
                            <Typography component="span" className="home-age">
                                <time dateTime={o.asOf} title={o.asOf}>
                                    {age(o.asOf, now()).text}
                                </time>
                            </Typography>
                        </ListItemButton>
                    </ListItem>
                ))}
            </List>
        </section>
    );
}
