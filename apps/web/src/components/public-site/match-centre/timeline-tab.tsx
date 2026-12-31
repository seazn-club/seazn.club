// Spectator surface W1, Task 13 — the Timeline tab: one localised line per
// recorded ledger event, newest first, for every sport that is not cricket.
//
// ---------------------------------------------------------------------------
// Not derivable from reading this file
// ---------------------------------------------------------------------------
//
// 1. THE ORDER IS THE DOCUMENT'S, NOT OURS. `buildTimeline` already sorts
//    newest first and puts a DERIVED line (a set won, a period ending)
//    immediately above the event that caused it — an ordering `seq` alone
//    cannot express, because those two lines share a `seq`. Re-sorting here on
//    `seq` would quietly undo it. So this maps and never sorts.
//
// 2. `localiseParams` IS THE FIX FOR A REAL GAP. `buildTimeline` puts engine
//    ENUM TOKENS into params verbatim — a card `colour` of "yellow", a tennis
//    point `kind` of "double_fault" — because its templates are one-per-event-
//    type and cannot branch per enum member. Left alone, a Dutch reader gets
//    "yellow kaart". Here each param value that has a `term.<token>` key is
//    swapped for that key's text, and everything else passes through UNCHANGED:
//    side names, person names and free text must never be mangled by a term
//    lookup. The guard is deliberately narrow — the param NAME must be one the
//    builder fills from an enum, the value must be a bare token, and the key
//    must actually exist — because the alternative failure (a club called
//    "Red" printing as "red", or an official's note saying "HT" becoming
//    "Half-time") is worse than an untranslated token.
//
// 3. ROWS ARE KEYED AND NAMED BY THEIR 1-BASED ARRAY POSITION, NOT BY `seq`.
//    Note 1 already says why `seq` cannot be unique: a DERIVED line sits
//    immediately above the event that caused it and the two SHARE a `seq`. The
//    row testids were named off `seq` anyway, so exactly the pairing note 1
//    describes produced `mc-timeline-line-7` (and `mc-marker-7`, and
//    `mc-side-badge-7`) twice — a duplicate React key, and an e2e selector
//    that silently matched whichever came first. The 1-based array position
//    cannot collide by construction; it is `commentary-tab.tsx`'s note 1b
//    applied to a FLAT list, not a second scheme. The ids stay plain digits so
//    the walkthrough specs' `/^mc-timeline-line-\d+$/` row count still matches.
import type { ReactNode } from "react";
import type { Dict as PublicDict } from "@/lib/i18n-constants";
import { lookup, t } from "@/lib/i18n-runtime";
import { headOf } from "@/lib/public-site";
import type { MatchCentreDocT, SideT } from "@/server/public-site/match-centre-schema";
import type { LiveFixtureData } from "../live-score-data";
import { TabPanel } from "./tab-panel";

type Params = Record<string, string | number>;

export interface TimelineTabProps {
  doc: MatchCentreDocT;
  dict: PublicDict;
  /** Part of the shared panel signature; never read — see CommentaryTab. */
  data: LiveFixtureData;
}

/**
 * The param NAMES whose values are engine enum members.
 *
 * Narrowed from "any value that looks like a token": sniffing the value swept
 * up free text too, so an official's note reading "HT" — or any single
 * uppercase word in `{detail}` or `{text}` — was silently replaced with
 * "Half-time". The producer decides what a param MEANS, and these six are the
 * ones `buildTimeline` fills from an enum (`colour`, `kind`, `phase`, `key`,
 * `method`, `to`). Everything else passes through untouched, which is what
 * protects side names, person names and free text.
 *
 * `elected` — Task 14 (spectator surface W1) — is a seventh: the cricket
 * toss's `matchCentre.toss` Msg (`match-centre.ts`'s `buildCricketView`)
 * fills it from `card.toss.elected`, the engine's own `z.enum(["bat",
 * "bowl"])` (`packages/engine/src/sports/cricket/cricket.ts:242`), the same
 * shape as every other member here. Left out, a French/Spanish/Dutch reader
 * saw the bare English word "bat"/"bowl" inside an otherwise-translated
 * sentence — the 8b review gap this task's dispatch named. `term.bat`/
 * `term.bowl` were added to all four `public.json` files for it.
 *
 * `outcome` (how a shot, a penalty or a set piece ended), `level` (a racket or
 * net sport's sanction) and `class` (an ice hockey penalty) are the same shape.
 */
const ENUM_PARAMS = new Set(["colour", "kind", "phase", "key", "method", "to", "elected", "outcome", "level", "class"]);

/** Bare engine tokens only: letters, digits and underscores. Belt and braces
 *  beside the name check — an enum member never contains a space. */
const TOKEN = /^[A-Za-z0-9_]+$/;

/**
 * Swap any param value that names an engine enum member for its localised
 * term, leaving everything else exactly as delivered. See note 2.
 *
 * Exported for its own unit tests: both branches matter, and the
 * passes-through branch is the one that protects real names.
 */
export function localiseParams(dict: PublicDict, params: Params | undefined): Params | undefined {
  if (params === undefined) return undefined;
  const out: Params = {};
  for (const [name, value] of Object.entries(params)) {
    if (ENUM_PARAMS.has(name) && typeof value === "string" && TOKEN.test(value)) {
      // `lookup`, not `t` — `t` RETURNS THE KEY on a miss, so asking it whether
      // a term exists would answer "yes, it is `term.Red`" for every value.
      // The word for THIS param first: "penalty" is one thing as a sanction and
      // another as a kick, and a card's colour starts its sentence.
      const term = lookup(dict, `term.${name}.${value}`) ?? lookup(dict, `term.${value}`);
      out[name] = typeof term === "string" ? term : value.replaceAll("_", " ");
      continue;
    }
    out[name] = value;
  }
  return out;
}

/** A time with its period in front, "ET_H1 1:05". A minute ("23'") or a set ("S2") has none. */
const PERIOD_STAMP = /^([A-Z0-9_]+)(?= \d+:\d\d$)/;

/** The time column: the period in the Periods tab's short words ("ET1 1:05"), never the engine's name for it. */
function markerText(dict: PublicDict, marker: string): string {
  return marker.replace(PERIOD_STAMP, (phase) => {
    const short = lookup(dict, `term.short.${phase}`);
    return typeof short === "string" ? short : phase.replaceAll("_", " ");
  });
}

const EMPHASIS_CLASS: Record<string, string> = {
  normal: "text-ink",
  score: "font-semibold text-ink",
  strong: "font-semibold text-accent",
};

/**
 * The entrant chip. `min-w-[24px] px-0.5`, never a fixed `w-6`: it stays square for
 * the two- and three-character codes that are the common case, and GROWS for a
 * longer one rather than spilling its glyphs outside the box. R51 (groups 1-2
 * G2b): the chip now carries the side's LABEL — its name itself up to
 * `BOX_NAME_MAX_CHARS` (8) code points, else its code — so the widest chip is
 * eight capitals, about 56px at 10px type. A fixed 24px box is narrower than the
 * widest label (`public-site.ts`'s `BOX_NAME_MAX_CHARS`), and every screenshot
 * this programme took for a long while happened to be cricket, whose team codes
 * are three characters — so the overflow was real and invisible at the same time.
 * Sizing to the CONTENT settles it without depending on anyone's measurement
 * of a font at 10px. `sets-tab.tsx`'s row badge is the same chip and carries
 * the same classes; they are two renderings of one object.
 *
 * `tabular-nums` and the monospace face are not decoration. A content-sized chip
 * is only as wide as its glyphs, and two stacked chips in the Sets table whose
 * labels have the SAME length differ only in their letters or digits — the tie-break
 * codes `HAW1` / `HAW2` (two equal team names, or `ARU1` / `ARU2` for two masked
 * players), or two surnames of eight letters (`ANDERSEN` / `ANDERSON`, which since R51
 * air whole). In a proportional face "2" is wider than "1", and "E" than "O", so the
 * two chips started their names a pixel or two apart (the walkthrough measured 30px
 * and 32px). Tabular figures fix the ordinals, and the Sets row's monospace family
 * the letters.
 *
 * What neither fixes, and is accepted: two sides whose labels differ in LENGTH
 * (`KY` against `ANDERSEN`) still produce different widths. That is inherent to
 * sizing by content, and the alternative — one fixed width wide enough for eight
 * characters — turns every two-character label into a lozenge. The floor keeps
 * the common case square; the ragged case is the rarer one.
 */
function SideBadge({ side, position }: { side: SideT; position: number }): ReactNode {
  return (
    <span
      data-testid={`mc-side-badge-${position}`}
      title={side.name}
      className="inline-flex h-6 min-w-[24px] shrink-0 items-center justify-center rounded-md bg-accent/15 px-0.5 text-[10px] font-bold uppercase tabular-nums"
    >
      {side.short || headOf(side.name, 3)}
    </span>
  );
}

export function TimelineTab({ doc, dict }: TimelineTabProps): ReactNode {
  const lines = doc.timeline ?? [];
  return (
    <TabPanel id="timeline" className="grid gap-1">
      <h2 className="sr-only">{t(dict, "matchCentre.timeline")}</h2>
      {/* See note 1: delivered order, preserved. */}
      {lines.map((line, i) => {
        const side = line.sideIndex === null ? null : doc.header.sides[line.sideIndex];
        // See note 3. The key and the three testids all come from THIS one
        // expression, so a change to it moves them together.
        const position = i + 1;
        return (
          <div
            key={`mc-timeline-line-${position}`}
            data-testid={`mc-timeline-line-${position}`}
            data-emphasis={line.emphasis}
            className="flex items-start gap-2 border-b border-zinc-200/50 px-1 py-1.5 text-[13px] last:border-0"
          >
            {line.marker === null ? null : (
              <span
                data-testid={`mc-marker-${position}`}
                className="w-12 shrink-0 tabular-nums text-[11px] text-ink-muted"
              >
                {markerText(dict, line.marker)}
              </span>
            )}
            <span className={`min-w-0 flex-1 ${EMPHASIS_CLASS[line.emphasis] ?? ""}`}>
              {t(dict, line.text.key, localiseParams(dict, line.text.params))}
            </span>
            {side === null ? null : <SideBadge side={side} position={position} />}
          </div>
        );
      })}
    </TabPanel>
  );
}
