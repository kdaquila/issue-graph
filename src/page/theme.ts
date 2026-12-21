// The app's one MUI theme (#394): the lanes page's palette (#349) as MUI's light and dark colour
// schemes, switched by the system's setting (`prefers-color-scheme`), and the type and shapes the
// page used before MUI. With `cssVariables` every value is also a CSS custom property
// (`--mui-palette-…`), which style.css reads for what MUI doesn't draw: the graph's cards, boxes
// and links, kept as plain classes so several hundred of them pan and zoom smoothly.
import { createTheme } from "@mui/material/styles";

/**
 * The status categories' colours, open and active (closed is the ink's), and an open box's fill,
 * beside MUI's own palette: `--mui-palette-ig-…`.
 */
interface GraphColours {
    openBg: string;
    openFg: string;
    activeBg: string;
    activeFg: string;
    box: string;
}

declare module "@mui/material/styles" {
    interface Palette {
        ig: GraphColours;
    }
    interface PaletteOptions {
        ig?: GraphColours;
    }
}

const FONT = 'system-ui, "Segoe UI", Roboto, sans-serif';

/**
 * The chrome is monochrome (#101): the issues' own colours (the status chips, the card chip) are the only
 * colours that mean something, beside red and amber for errors and warnings. So the primary colour,
 * which MUI gives buttons, focus, links and selections, is the text's ink, on the page's background;
 * secondary and info (MUI's info alerts) are the muted ink, a neutral grey.
 */
export const INK = { light: "#1b1a17", dark: "#ece8df" } as const;
export const MUTED = { light: "#6a665d", dark: "#9d978b" } as const;
export const BG = { light: "#e8e5de", dark: "#151412" } as const;

export const theme = createTheme({
    cssVariables: true,
    colorSchemes: {
        light: {
            palette: {
                primary: { main: INK.light, contrastText: BG.light },
                secondary: { main: MUTED.light, contrastText: BG.light },
                info: { main: MUTED.light },
                error: { main: "#b3261e" },
                warning: { main: "#8a6a12" },
                background: { default: BG.light, paper: "#f7f5f0" },
                text: { primary: INK.light, secondary: MUTED.light },
                divider: "#c9c3b6",
                ig: {
                    openBg: "#d6d1c6",
                    openFg: "#1b1a17",
                    activeBg: "#2f5f8a",
                    activeFg: "#fff",
                    box: "rgb(255 255 255 / 0.35)",
                },
            },
        },
        dark: {
            palette: {
                primary: { main: INK.dark, contrastText: BG.dark },
                secondary: { main: MUTED.dark, contrastText: BG.dark },
                info: { main: MUTED.dark },
                error: { main: "#ff6b62" },
                warning: { main: "#d9b45a" },
                background: { default: BG.dark, paper: "#201e1b" },
                text: { primary: INK.dark, secondary: MUTED.dark },
                divider: "#3b3833",
                ig: {
                    openBg: "#3b3833",
                    openFg: "#ece8df",
                    activeBg: "#7fb0dc",
                    activeFg: "#151412",
                    box: "rgb(255 255 255 / 0.035)",
                },
            },
        },
    },
    shape: { borderRadius: 8 },
    typography: {
        fontFamily: FONT,
        // The page's body text was 15px; MUI's default body1 is 16px.
        body1: { fontSize: "0.9375rem", lineHeight: 1.45 },
        button: { textTransform: "none", fontWeight: 500 },
    },
    components: {
        // Buttons are quiet by default (outlined, the ink's colour on the panel), as before MUI;
        // a button that means something passes its own colour.
        MuiButton: {
            defaultProps: { variant: "outlined", color: "inherit", size: "small", disableElevation: true },
            styleOverrides: {
                root: ({ theme: t }) => ({
                    variants: [
                        {
                            props: { variant: "outlined", color: "inherit" },
                            style: {
                                borderColor: t.vars?.palette.divider,
                                backgroundColor: t.vars?.palette.background.paper,
                            },
                        },
                    ],
                }),
            },
        },
        MuiTab: { styleOverrides: { root: { textTransform: "none", minHeight: 36, padding: "6px 12px" } } },
        MuiTabs: { styleOverrides: { root: { minHeight: 36 } } },
        MuiChip: { styleOverrides: { root: { fontWeight: 500 } } },
        MuiTextField: { defaultProps: { size: "small" } },
        MuiAutocomplete: { defaultProps: { size: "small" } },
    },
});
