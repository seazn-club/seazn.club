// What the pad's own list of entries says about one of them, for a page around the pad that has to name it as well ("This voids entry 5: ..."). It is put
// together by the list's own builder from the skin's own words, so the two cannot say it differently.
import type { SideInfo } from "@/components/v2/fixture-console";
import { lineupPairFrom, entrantNamesFrom, personNamesFrom } from "./registry";
import { orderedActivity, priorActivityEvents, type ActivityEvent } from "./v3/activity";
import type { TFn } from "./v3/context-strip";
import { squadStateOf } from "./v3/pad-host";
import { resolvePad } from "./v3/registry";
import { buildRibbon } from "./v3/ribbon";
import { shirtNumbersOf } from "./v3/shirt-numbers";
import { sideWordsFrom, withSideWords } from "./v3/side-words";
import type { ActivityDetailContext } from "./v3/types";

interface LedgerLineOf {
  readonly sportKey: string;
  readonly home: SideInfo;
  readonly away: SideInfo;
  /** The match as it is folded now, and its rules. */
  readonly state: unknown;
  readonly cfg: unknown;
  readonly t: TFn;
  readonly plural: ActivityDetailContext["plural"];
}

/** Null: this entry is not in the ledger, or the sport has no pad or no words to say it. */
export function ledgerLine(events: readonly ActivityEvent[], id: string, { sportKey, home, away, state, cfg, t: words, plural }: LedgerLineOf): string | null {
  const rows = orderedActivity(events);
  const index = rows.findIndex((row) => row.id === id);
  if (index < 0) return null;
  const { type: eventType, payload: raw } = rows[index]!;
  const payload = (raw ?? {}) as Record<string, unknown>;
  const t = withSideWords(words, sideWordsFrom(entrantNamesFrom(home, away)));
  const personNames = personNamesFrom(home, away);
  try {
    const shirtNumbers = shirtNumbersOf(squadStateOf(state, lineupPairFrom(home, away)));
    const detail = resolvePad(sportKey, t).activityDetail?.({ t, plural, eventType, payload, history: priorActivityEvents(rows, index), cfg, state, personNames, shirtNumbers });
    const { text } = buildRibbon(eventType, payload, (person) => personNames[person] ?? person, t, detail);
    return text === t("pad.ribbon.fallback", { event: eventType }) ? null : text;
  } catch {
    // A payload or a state the skin cannot read must not take the page down over a caption.
    return null;
  }
}
