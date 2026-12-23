// The "alternative to <tool>" pages' facts (/<lang>/alternative/<tool>): which tools have a page, and what each part of it lists, in order.
// Isomorphic and free of I/O. The words live in the dictionaries (`alternative.<tool>.*`); an id here says which ones. Another tool is one
// more entry and its copy.
//
// What a page says about the other product must come from that product's own public pages. For Challonge that is its help centre and API
// docs, read on 23 December 2026; a point those pages do not settle is left off the page, never guessed.
import { ALTERNATIVE_PATH } from "./marketing/part4-pages.ts";

export type AlternativeTool = "challonge";

/** A screen of the phone app. `id` names its caption and its alt text; the sizes are the file's own (checked by the page's test). */
export interface AlternativeShot {
  id: string;
  src: string;
  width: number;
  height: number;
}

export interface Alternative {
  tool: AlternativeTool;
  /** The other product's name, as it writes it. Never translated. */
  name: string;
  /** The table's rows: `row.<id>.label`, `.us` and `.them`. */
  rows: string[];
  /** The sports shown on a phone, each with its pictures and its points (`screen.<id>.point.1` onwards). */
  screens: { id: string; points: number; shots: AlternativeShot[] }[];
  /** The situations a typed score does not cover: `hard.<id>.title` and `.body`. */
  hard: string[];
  /** Where the other product is the better pick: `stronger.<id>.title` and `.body`. */
  stronger: string[];
  /** The questions: `faq.<id>.q` and `.a`. */
  faq: string[];
}

// Under /media, not /alternative: /alternative/ is a locale-prefixed route, so a file under it would be rewritten to a page.
const shot = (id: string, file: string): AlternativeShot => ({ id, src: `/media/alternative/${file}.webp`, width: 1080, height: 2157 });

export const ALTERNATIVES: Record<AlternativeTool, Alternative> = {
  challonge: {
    tool: "challonge",
    name: "Challonge",
    rows: ["for", "rules", "live", "formats", "standings", "schedule", "signup", "players", "streaming", "api", "checkin"],
    screens: [
      { id: "badminton", points: 3, shots: [shot("rally", "badminton-2-during"), shot("matchpoint", "badminton-2b-match-point")] },
      { id: "cricket", points: 3, shots: [shot("chase", "cricket-2-during"), shot("result", "cricket-3-after")] },
    ],
    hard: ["rain", "superover", "shootout", "hockey"],
    stronger: ["predictions", "racing", "gaming", "api", "bracket"],
    faq: ["free", "formats", "sports", "generator", "accounts", "move"],
  },
};

/** The page at /alternative/<slug>, or undefined: an unknown tool is a 404. */
export function alternativeBySlug(slug: string): Alternative | undefined {
  return Object.values(ALTERNATIVES).find((a) => a.tool === slug);
}

export function alternativePath(tool: AlternativeTool): string {
  return `${ALTERNATIVE_PATH}/${tool}`;
}

/** The sign-up link, tagged like the pilot pages' (lib/pilot.ts): the campaign names the page a sign-up came from. */
export function alternativeSignupHref(tool: AlternativeTool): string {
  return `/login?tab=signup&utm_source=alternative&utm_medium=landing&utm_campaign=alternative-${tool}`;
}
