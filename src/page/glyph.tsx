// The page's own glyphs, drawn rather than typed (#45): a font's ↑ and ↻ sit at different heights and
// sizes (↻ often from a fallback font), where a path is centred in its 16 px box in every font. Used by
// the address row (#45, #51) and the panel's dock, float and collapse buttons and its placeholder (#55).
// Drawn in the ink with the `addr-glyph` class (style.css).

export function Glyph({ d, size = 16 }: { d: string; size?: number }) {
    return (
        <svg className="addr-glyph" viewBox="0 0 16 16" width={size} height={size} aria-hidden="true" focusable="false">
            <path d={d} />
        </svg>
    );
}
