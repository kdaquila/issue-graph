// The bar over the graph: Expand all, Collapse all, Reset View, and a slot for the filters (#360;
// Done, now Closed items, is in their menu, #33) and the edit controls (#361), passed in as
// children. MUI's (#394). The Highlight field is gone (#46), and the
// overview's Longest chain with it (#54): the CLI's report keeps the critical path.
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import type { ReactNode } from "react";
import { useGraph } from "./store.ts";

export function Toolbar({ children }: { children?: ReactNode }) {
    const expandAll = useGraph((s) => s.expandAll);
    const collapseAll = useGraph((s) => s.collapseAll);
    const resetView = useGraph((s) => s.resetView);
    return (
        <Box className="toolbar" role="toolbar" aria-label="The view">
            <Button onClick={expandAll}>Expand all</Button>
            <Button onClick={collapseAll}>Collapse all</Button>
            <Button
                onClick={resetView}
                title="Close every box, hide done items, clear the selection, the filters and Color by"
            >
                Reset View
            </Button>
            {children === undefined ? null : <div className="toolbar-slot">{children}</div>}
        </Box>
    );
}
