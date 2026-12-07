// The chromeless layout of a hall TV screen (hall TV court screens, Task 7): no header, no footer, nothing between the board and the
// glass. It hands the TV face to everything under it as `--font-tv` (Archivo, with its width axis: the boards set their numerals and
// names in a condensed cut so a long pair of names stays one line at any screen shape; `core/tv-stage.css` reads the variable).
//
// Like the public kiosk's layout, it renders no `<html>`: the root layout owns that, and the page sets `<html lang>` through
// `HtmlLang` once it knows the screen's locale (a TV has no visitor cookie to correct it from).
import { Archivo } from "next/font/google";
import type { ReactNode } from "react";

const tvFace = Archivo({ subsets: ["latin", "latin-ext"], axes: ["wdth"], variable: "--font-tv", display: "swap" });

export default function TvLayout({ children }: { children: ReactNode }) {
  return <div className={tvFace.variable}>{children}</div>;
}
