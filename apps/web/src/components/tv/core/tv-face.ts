// The TV face (hall TV court screens): Archivo with its width axis, as `--font-tv`. The boards set their numerals and names in a
// condensed cut so a long pair of names stays one line at any screen shape; `core/tv-stage.css` and the designs' sheets read the
// variable. One definition (Next's font definitions file), so the `/tv` route and the staff gallery draw the same face.
import { Archivo } from "next/font/google";

export const tvFace = Archivo({ subsets: ["latin", "latin-ext"], axes: ["wdth"], variable: "--font-tv", display: "swap" });
