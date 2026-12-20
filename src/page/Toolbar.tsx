// The bar over the graph (#62): the View menu (Expand all, Collapse all, Reset view, Color by), the
// Filters menu with its match count and note, then, at its right end, the ⋯ menu (import and copy),
// passed in as children by App.tsx. Undo and Redo are gone from it (the keyboard and the Changes
// dialog keep them), and Changes sits in the header. MUI's (#394).
import Box from "@mui/material/Box";
import type { ReactNode } from "react";

export function Toolbar({ children }: { children?: ReactNode }) {
    return (
        <Box className="toolbar" role="toolbar" aria-label="The view">
            {children}
        </Box>
    );
}
