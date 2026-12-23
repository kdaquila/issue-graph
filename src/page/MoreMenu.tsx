// The ⋯ menu (#62), right after Filters (#72; at the bar's right end before): an icon-only button in
// the bar's command-bar style (Toolbar.tsx), opening Copy changes to clipboard (the Changes view's
// Copy changeset, off with a tooltip saying why when there's nothing to copy or errors block export);
// the two imports beside it went with #140. An
// icon and its whole phrase, drawn glyphs (glyph.tsx). What a copy did shows after the button for
// a few seconds. MUI's.
import Box from "@mui/material/Box";
import IconButton from "@mui/material/IconButton";
import ListItemIcon from "@mui/material/ListItemIcon";
import ListItemText from "@mui/material/ListItemText";
import Menu from "@mui/material/Menu";
import MenuItem from "@mui/material/MenuItem";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import { useEffect, useState } from "react";
import { useCopyChanges } from "./Changes.tsx";
import { COPY, DOTS, Glyph } from "./glyph.tsx";
import { keepEscape } from "./menus.tsx";

/** How long what a copy did stays beside the button. */
export const SAID_MS = 6000;

export function MoreMenu() {
    const { copy, why } = useCopyChanges();
    const [anchor, setAnchor] = useState<HTMLElement | null>(null);
    const [said, setSaid] = useState<string | null>(null);
    useEffect(() => {
        if (said === null) return;
        const timer = setTimeout(() => setSaid(null), SAID_MS);
        return () => clearTimeout(timer);
    }, [said]);
    const run = (action: () => void) => () => {
        setAnchor(null);
        action();
    };
    return (
        <Box className="more" role="group" aria-label="Copy">
            <IconButton
                className={`bar-btn bar-icon more-btn${anchor === null ? "" : " open"}`}
                aria-label="More: copy changes"
                title="More"
                disableFocusRipple
                aria-haspopup="menu"
                aria-expanded={anchor !== null}
                onClick={(e) => setAnchor(e.currentTarget)}
            >
                <Glyph d={DOTS} className="glyph-dots" />
            </IconButton>
            {said === null ? null : (
                <Typography component="span" className="more-said" role="status">
                    {said}
                </Typography>
            )}
            <Menu
                open={anchor !== null}
                anchorEl={anchor}
                onClose={() => setAnchor(null)}
                onKeyDown={keepEscape}
                anchorOrigin={{ vertical: "bottom", horizontal: "left" }}
                slotProps={{
                    paper: { className: "more-menu" },
                    list: { "aria-label": "Copy", disabledItemsFocusable: true },
                }}
            >
                {/*
                 * Off when there's nothing to copy, but still focusable and hovered (aria-disabled
                 * rather than disabled, which drops the pointer), so its tooltip can say why.
                 */}
                <Tooltip title={why ?? ""} placement="left" describeChild>
                    <MenuItem
                        aria-disabled={why !== null}
                        className={why === null ? undefined : "more-off"}
                        onClick={
                            why === null
                                ? run(() => void copy().then(setSaid))
                                : (e) => {
                                      e.preventDefault();
                                  }
                        }
                    >
                        <ListItemIcon>
                            <Glyph d={COPY} />
                        </ListItemIcon>
                        <ListItemText>Copy changes to clipboard</ListItemText>
                    </MenuItem>
                </Tooltip>
            </Menu>
        </Box>
    );
}
