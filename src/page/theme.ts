// The app's one MUI theme (#394): the lanes page's palette (#349) as MUI's light and dark colour
// schemes, switched by the system's setting (`prefers-color-scheme`), and the type and shapes the
// page used before MUI. With `cssVariables` every value is also a CSS custom property
// (`--mui-palette-…`), which style.css reads for what MUI doesn't draw: the graph's cards, boxes
// and links, kept as plain classes so several hundred of them pan and zoom smoothly.
import { createTheme } from "@mui/material/styles";

/** The states' colours (and an open box's fill), beside MUI's own palette: `--mui-palette-ig-…`. */
interface GraphColours {
    readyBg: string;
    readyFg: string;
    progBg: string;
    progFg: string;
    waitBg: string;
    waitFg: string;
    draftBg: string;
    draftFg: string;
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

export const theme = createTheme({
    cssVariables: true,
    colorSchemes: {
        light: {
            palette: {
                primary: { main: "#c8481c", contrastText: "#fff" },
                secondary: { main: "#2f5f8a", contrastText: "#fff" },
                error: { main: "#b3261e" },
                warning: { main: "#8a6a12" },
                background: { default: "#e8e5de", paper: "#f7f5f0" },
                text: { primary: "#1b1a17", secondary: "#6a665d" },
                divider: "#c9c3b6",
                ig: {
                    readyBg: "#c8481c",
                    readyFg: "#fff",
                    progBg: "#2f5f8a",
                    progFg: "#fff",
                    waitBg: "#e2c77e",
                    waitFg: "#1b1a17",
                    draftBg: "#d6d1c6",
                    draftFg: "#4f4b44",
                    box: "rgb(255 255 255 / 0.35)",
                },
            },
        },
        dark: {
            palette: {
                primary: { main: "#f2784a", contrastText: "#151412" },
                secondary: { main: "#7fb0dc", contrastText: "#151412" },
                error: { main: "#ff6b62" },
                warning: { main: "#d9b45a" },
                background: { default: "#151412", paper: "#201e1b" },
                text: { primary: "#ece8df", secondary: "#9d978b" },
                divider: "#3b3833",
                ig: {
                    readyBg: "#f2784a",
                    readyFg: "#151412",
                    progBg: "#7fb0dc",
                    progFg: "#151412",
                    waitBg: "#a88d45",
                    waitFg: "#151412",
                    draftBg: "#3b3833",
                    draftFg: "#b5afa3",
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
