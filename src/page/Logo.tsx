// The mark (#88, replacing #81's): "Gradient flutter", a butterfly on the app's dark tile. The same
// file is the favicon (index.html); docs/logo/ renders it at 16, 32 and 128 px.
import logo from "./logo.svg";

/** The mark beside the name at the address row's left (#103; the header's until then), about its line's height; named "Issue Graph". */
export function Logo() {
    return <img className="logo" src={logo} alt="Issue Graph" width={26} height={26} />;
}
