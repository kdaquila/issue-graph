// The home page (#140, #147), at `/`: a box to search the person's repositories, or to type any
// owner/name, and a list of them. Those opened before come from the server's saved snapshots, at
// once; the rest from the source, a second or two later. What's in them is home-list.ts's.
import Autocomplete from "@mui/material/Autocomplete";
import Button from "@mui/material/Button";
import List from "@mui/material/List";
import ListItem from "@mui/material/ListItem";
import ListItemButton from "@mui/material/ListItemButton";
import ListItemText from "@mui/material/ListItemText";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { useCallback, useEffect, useRef, useState } from "react";
import { age } from "./describe.ts";
import { choices, noteOf, rowsOf, type Choice } from "./home-list.ts";
import { loadMine, loadOpened, reasonOf } from "./load.ts";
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
    const opened = useList(fetcher, loadOpened);
    const mine = useList(fetcher, loadMine);
    const rows = rowsOf(opened.list ?? [], mine.list ?? []);
    const reading = opened.list === null || (mine.list === null && mine.reason === null);
    return (
        <main className="message home">
            {lost ? (
                <Typography role="alert" className="home-lost">
                    There's no page at this address: a repository's is <code>/owner/name</code>.
                </Typography>
            ) : null}
            <OpenBox
                choicesFor={(text) => choices(text, opened.list ?? [], mine.list ?? [])}
                reading={reading}
                go={go}
            />
            {opened.reason === null ? null : (
                <Typography role="alert">The repositories opened before can't be listed. {opened.reason}</Typography>
            )}
            {rows.length === 0 ? null : (
                <section aria-labelledby="repositories">
                    <Typography variant="h6" component="h2" id="repositories">
                        Your repositories
                    </Typography>
                    <List className="home-list" aria-labelledby="repositories">
                        {rows.map((r) => (
                            <ListItem key={r.name.toLowerCase()} disablePadding>
                                <ListItemButton component="a" href={`/${r.name}`}>
                                    <ListItemText primary={r.name} />
                                    {r.open === undefined ? null : (
                                        <Typography component="span" className="home-note">
                                            {r.open} open
                                        </Typography>
                                    )}
                                    {r.asOf === undefined ? null : (
                                        <Typography component="span" className="home-note">
                                            read{" "}
                                            <time dateTime={r.asOf} title={r.asOf}>
                                                {age(r.asOf, now()).text}
                                            </time>
                                        </Typography>
                                    )}
                                </ListItemButton>
                            </ListItem>
                        ))}
                    </List>
                </section>
            )}
            {/* The same reason twice (the app's own server stopped) is said once, above. */}
            {mine.reason === null || mine.reason === opened.reason ? null : (
                <Typography role="alert">Your repositories can't be listed. {mine.reason}</Typography>
            )}
            <Typography role="status" className="muted">
                {opened.reason === null && mine.reason === null
                    ? reading
                        ? LOOKING
                        : rows.length === 0
                          ? "None of your repositories has issues, leaving out the archived ones. The box above finds them all."
                          : null
                    : null}
            </Typography>
        </main>
    );
}

/** The box: what's typed narrows the choices; Enter or Open takes the first, or the one the arrows reach. */
interface OpenBoxProps {
    readonly choicesFor: (text: string) => Choice[];
    /** Whether more choices may still come. */
    readonly reading: boolean;
    readonly go: (path: string) => void;
}

function OpenBox({ choicesFor, reading, go }: OpenBoxProps) {
    const [text, setText] = useState("");
    const [refused, setRefused] = useState(false);
    const typed = text.trim() !== "";
    const options = choicesFor(text);
    // What Enter would take, for Open to take the same. Not what the pointer merely crossed on its way.
    const highlighted = useRef<string | null>(null);
    const wrong = refused && !(typed && options.length > 0);
    const open = (choice: Choice) => {
        // Empty again if the browser's Back brings this page back.
        setText("");
        go(`/${choice.name}`);
    };
    return (
        <form
            className="home-open"
            onSubmit={(e) => {
                e.preventDefault();
                const pick = options.find((c) => c.name === highlighted.current) ?? (typed ? options[0] : undefined);
                if (pick === undefined) setRefused(true);
                else open(pick);
            }}
        >
            <Autocomplete<Choice, false, false, false>
                fullWidth
                options={options}
                value={null}
                inputValue={text}
                onInputChange={(_, v, reason) => {
                    if (reason !== "input") return;
                    highlighted.current = null;
                    setText(v);
                    setRefused(false);
                }}
                onHighlightChange={(_, choice, reason) => {
                    // The list closing, as the focus moves to Open, highlights nothing: the last one stands.
                    if (choice !== null && reason !== "mouse") highlighted.current = choice.name;
                }}
                onChange={(_, choice) => {
                    if (choice !== null) open(choice);
                }}
                filterOptions={(all) => all}
                getOptionLabel={(c) => c.name}
                getOptionKey={(c) => c.name.toLowerCase()}
                // Only once something's typed: Enter in a box just clicked opens nothing by chance.
                autoHighlight={typed}
                clearOnBlur={false}
                // The arrow's names: MUI's "Open" is the button's here.
                openText="Show the repositories"
                closeText="Hide the repositories"
                noOptionsText={reading ? LOOKING : "No match. Type another's as owner/name."}
                renderOption={({ key, ...props }, c) => (
                    <li key={key} {...props} className={`${props.className ?? ""} home-choice`}>
                        <span className="ti">{c.name}</span>
                        <span className="home-note">{noteOf(c)}</span>
                    </li>
                )}
                // MUI names the list after the field, which would win over its own name.
                slotProps={{ listbox: { "aria-label": "Repositories", "aria-labelledby": undefined } }}
                renderInput={(params) => (
                    <TextField
                        {...params}
                        autoFocus
                        label="Open a repository"
                        placeholder="Search yours, or type owner/name"
                        error={wrong}
                        helperText={
                            !wrong
                                ? " "
                                : typed && reading
                                  ? "Still looking: wait, or type owner/name."
                                  : "Type it as owner/name."
                        }
                        slotProps={{
                            ...params.slotProps,
                            inputLabel: { ...params.slotProps.inputLabel, shrink: true },
                            htmlInput: {
                                ...params.slotProps.htmlInput,
                                autoCapitalize: "off",
                                autoComplete: "off",
                                spellCheck: false,
                                ...NO_PASSWORDS,
                            },
                        }}
                    />
                )}
            />
            <Button type="submit" variant="contained" color="primary">
                Open
            </Button>
        </form>
    );
}

const LOOKING = "Looking for your repositories…";

/** What tells 1Password, LastPass, Bitwarden and Dashlane that a field isn't theirs to fill. */
const NO_PASSWORDS = {
    "data-1p-ignore": "",
    "data-lpignore": "true",
    "data-bwignore": "",
    "data-form-type": "other",
};

/** A list from the server, read as the page loads and as the browser's Back brings it back; a failed read keeps the last. */
function useList<T>(fetcher: typeof fetch, load: (fetcher: typeof fetch) => Promise<T[]>) {
    const [got, setGot] = useState<{ list: T[] | null; reason: string | null }>({ list: null, reason: null });
    // The latest reading: an earlier one's answer is dropped.
    const run = useRef(0);
    const read = useCallback(() => {
        const mine = ++run.current;
        const live = () => run.current === mine;
        load(fetcher).then(
            (list) => live() && setGot({ list, reason: null }),
            (e: unknown) => live() && setGot(({ list }) => ({ list, reason: reasonOf(e) })),
        );
    }, [fetcher, load]);
    const stop = useCallback(() => {
        run.current++;
    }, []);
    useEffect(() => {
        read();
        // Leaving cuts off a request under way: its failure is no news to a page that may be restored.
        addEventListener("pagehide", stop);
        return () => {
            removeEventListener("pagehide", stop);
            stop();
        };
    }, [read, stop]);
    useRestored(read);
    return got;
}
