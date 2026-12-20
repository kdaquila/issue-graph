// The bar over the graph: search and jump, Expand all, Collapse all, Reset View, Highlight, and a
// slot for the filters (#360; Done, now Closed items, is in their menu, #33) and the edit controls
// (#361), passed in as children. MUI's (#394).
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import MenuItem from "@mui/material/MenuItem";
import TextField from "@mui/material/TextField";
import type { ReactNode } from "react";
import { Picker } from "./Editors.tsx";
import { useGraph } from "./store.ts";
import { HIGHLIGHTS, type Highlight } from "./trace.ts";

export function Toolbar({ children }: { children?: ReactNode }) {
    const expandAll = useGraph((s) => s.expandAll);
    const collapseAll = useGraph((s) => s.collapseAll);
    const resetView = useGraph((s) => s.resetView);
    const highlight = useGraph((s) => s.highlight);
    const setHighlight = useGraph((s) => s.setHighlight);
    const paused = useGraph((s) => s.selected !== null && s.highlight !== "none");
    return (
        <Box className="toolbar" role="toolbar" aria-label="The view">
            <Search />
            <Button onClick={expandAll}>Expand all</Button>
            <Button onClick={collapseAll}>Collapse all</Button>
            <Button onClick={resetView} title="Close every box, hide done items, clear the selection and highlight">
                Reset View
            </Button>
            <TextField
                select
                className={`hl${paused ? " paused" : ""}`}
                label={paused ? "Highlight (paused)" : "Highlight"}
                value={highlight}
                onChange={(e) => setHighlight(e.target.value as Highlight)}
                title={paused ? "Paused while an item is selected: Escape brings it back" : undefined}
            >
                {HIGHLIGHTS.map((h) => (
                    <MenuItem key={h.id} value={h.id}>
                        {h.name}
                    </MenuItem>
                ))}
            </TextField>
            {children === undefined ? null : <div className="toolbar-slot">{children}</div>}
        </Box>
    );
}

/** Search by key or title; picking a match jumps to it (opening its ancestors). */
function Search() {
    const analysis = useGraph((s) => s.analysis);
    const jump = useGraph((s) => s.jump);
    if (analysis === null) return null;
    return (
        <Picker
            analysis={analysis}
            className="search"
            label="Search by key or title"
            placeholder="Search #n or title"
            onPick={jump}
        />
    );
}
