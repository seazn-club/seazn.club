// The chromeless layout of a hall TV screen (hall TV court screens, Task 7): no header, no footer, nothing between the board and the
// glass. It hands the TV face (`core/tv-face.ts`, shared with the staff gallery) to everything under it as `--font-tv`.
//
// Like the public kiosk's layout, it renders no `<html>`: the root layout owns that, and the page sets `<html lang>` through
// `HtmlLang` once it knows the screen's locale (a TV has no visitor cookie to correct it from).
import type { ReactNode } from "react";
import { tvFace } from "@/components/tv/core/tv-face";

export default function TvLayout({ children }: { children: ReactNode }) {
  return <div className={tvFace.variable}>{children}</div>;
}
