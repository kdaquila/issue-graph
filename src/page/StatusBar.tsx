// The status bar (#94): a thin bar along the bottom of the graph's pane, not under the Details panel,
// as File Explorer has its "N items" bar; it holds the filters' match count, left-aligned, and
// nothing else. It sits below the canvas rather than over it, so neither the graph nor its controls
// are ever under it, and the canvas is that much shorter.
import Box from "@mui/material/Box";
import { MatchCount } from "./Filters.tsx";
import { useGraph } from "./store.ts";

export function StatusBar() {
    const ready = useGraph((s) => s.analysis !== null);
    if (!ready) return null;
    return (
        <Box className="status-bar" role="status" aria-label="Status">
            <MatchCount />
        </Box>
    );
}
