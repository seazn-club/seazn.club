// The public dictionary slice the console's stream panel ships to its client island (`overlayDict`), so the overlay
// PREVIEW reads the same words as the `/overlay` page, which holds the whole public namespace. `getDictionary` is
// server-only, so the island cannot load it; the slice keeps the flight small. One function, shared by the loader
// (server/stream-panel-context.ts) and the preview's render test — never a retyped prefix list.
//
// W2b T13 re-review N-1: the overlay's own `overlay.*` words AND every key the stage's forfeit copy reads
// (`forfeitCopyOf` → the tag and sentence keys). With `overlay.*` alone the preview put the raw key
// "forfeit.sentence.walkover" on air.
import { FORFEIT_SENTENCE_KEYS, FORFEIT_TAG_KEYS } from "@/lib/forfeit-tag";

const FORFEIT_COPY_KEYS: ReadonlySet<string> = new Set<string>([...FORFEIT_TAG_KEYS, ...FORFEIT_SENTENCE_KEYS]);

/** Groups 1-2 G6 review I-5: the match-centre words the groups' cards read. The Result card's draw and no-result headlines
 *  (`designs/shared/scene-card.tsx`) and the set box's ADVANTAGE word (`designs/set/box.tsx`) live in the match centre's namespace; without
 *  them the console preview printed the raw key ("matchCentre.result.no_result") on a football or tennis card. A test derives the list a design
 *  needs from its SOURCE (`overlay-console-preview-dict.test.tsx`), so a new non-`overlay.` key a card reads fails there, not on a stream. */
export const OVERLAY_MATCH_CENTRE_KEYS: readonly string[] = ["matchCentre.result.draw", "matchCentre.result.no_result", "matchCentre.level.advantage"];
const MATCH_CENTRE_KEYS: ReadonlySet<string> = new Set(OVERLAY_MATCH_CENTRE_KEYS);

export function overlayDictOf(dict: Readonly<Record<string, string>>): Record<string, string> {
  return Object.fromEntries(Object.entries(dict).filter(([k]) => k.startsWith("overlay.") || FORFEIT_COPY_KEYS.has(k) || MATCH_CENTRE_KEYS.has(k)));
}
