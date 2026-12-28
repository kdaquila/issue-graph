// Manage fields (#92; Manage filters, #77, before it): which of the input's optional fields the app
// shows, one switch each, governing the Filters menu, the Details panel and Card chip (#107, #110) at once. Opened from the
// View menu, over it (the menu stays open behind); kept per source (filter-store.ts). The core
// (Title, Body, Status, Type, Parent, Blocked by, Blocks, Children) is never listed: it always shows.
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import FormControlLabel from "@mui/material/FormControlLabel";
import FormGroup from "@mui/material/FormGroup";
import Switch from "@mui/material/Switch";
import Typography from "@mui/material/Typography";
import { managedFields } from "./fields.ts";
import { keepEscape } from "./menus.tsx";
import { useAnalysis } from "./snapshot.ts";
import { useGraph } from "./store.ts";

export function ManageFields({ onClose }: { readonly onClose: () => void }) {
    const input = useAnalysis()?.model.input ?? null;
    const filters = useGraph((s) => s.filters);
    const hidden = useGraph((s) => s.hiddenFields);
    const setShown = useGraph((s) => s.setFieldShown);
    const fields = input === null ? [] : managedFields(input);
    // Whether a field's filter is set, so turning it off would clear it.
    const filtered = (id: string) => {
        const r = filters.ranges[id];
        return (filters.picks[id] ?? []).length > 0 || (r !== undefined && (r.from !== null || r.to !== null));
    };
    return (
        <Dialog open onClose={onClose} onKeyDown={keepEscape} aria-labelledby="manage-fields-title" className="mf">
            <DialogTitle id="manage-fields-title">Manage fields</DialogTitle>
            <DialogContent>
                <Typography className="mf-lede">
                    The fields the Filters menu, the Details panel and Card chip show. Title, Status, Type, Parent, the
                    links and the body always show.
                </Typography>
                {fields.length === 0 ? (
                    <Typography className="mf-empty">This input has no other fields.</Typography>
                ) : (
                    <FormGroup>
                        {fields.map((f) => {
                            const on = !hidden.has(f.id);
                            return (
                                <FormControlLabel
                                    key={f.id}
                                    data-field={f.id}
                                    className="mf-row"
                                    control={
                                        <Switch
                                            size="small"
                                            checked={on}
                                            onChange={(e) => setShown(f.id, e.target.checked)}
                                        />
                                    }
                                    label={
                                        <>
                                            <span className="mf-name">{f.name}</span>
                                            {on && filtered(f.id) ? (
                                                <span className="mf-note">
                                                    Filtered: turning it off clears its filter
                                                </span>
                                            ) : null}
                                        </>
                                    }
                                />
                            );
                        })}
                    </FormGroup>
                )}
            </DialogContent>
            <DialogActions>
                <Button variant="contained" color="primary" onClick={onClose}>
                    Done
                </Button>
            </DialogActions>
        </Dialog>
    );
}
