// The mark (#81): an open box, a card with a header band whose body holds two linked cards. The
// same file is the favicon (index.html); docs/logo/ keeps the candidates it was picked from.
import logo from "./logo.svg";

/** The mark beside the header's title, about its line's height; named "Issue Graph". */
export function Logo() {
    return <img className="logo" src={logo} alt="Issue Graph" width={26} height={26} />;
}
