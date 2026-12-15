// The words `CourtMultiPicker` shows, resolved once for the three screens that mount it (the Courts tab, the Settings
// tab's courts block and the division builder's Schedule section). The picker is copy-free on purpose (see its header),
// so each caller used to spell out a dozen `msg(...)` props; they were identical, and the redesign (2026-12-15) added
// a dozen more. One hook keeps them identical.
//
// The playing-area noun is the SPORT's (a pitch, a table, a rink), in the reader's language, from `venueWords`. The
// word "venue" is the place that holds them and does not change.
import type { CourtMultiPickerProps } from "@/components/v2/shared/court-multi-picker";
import { useMsg, useMsgPlural } from "@/components/i18n/dict-provider";
import { venueWords, type VenueNoun } from "@/lib/venue";

type CopyProps = Pick<
  CourtMultiPickerProps,
  | "label"
  | "description"
  | "emptyTitle"
  | "emptyBody"
  | "directoryLinkLabel"
  | "selectedLabel"
  | "noneSelectedLabel"
  | "pickLabel"
  | "searchLabel"
  | "unknownCourtLabel"
  | "changeOrderLabel"
  | "orderDoneLabel"
  | "venueCountLabel"
  | "pickAllLabel"
  | "removeAllLabel"
  | "limitLabel"
  | "noMatchLabel"
  | "removeLabelFor"
  | "moveEarlierLabelFor"
  | "moveLaterLabelFor"
>;

/** `count` is how many courts are picked now (the "in use" heading); `max` is the plan's limit, when there is one. */
export function useCourtPickerCopy(noun: VenueNoun, { count, max }: { count: number; max?: number }): CopyProps {
  const msg = useMsg();
  const msgPlural = useMsgPlural();
  const words = venueWords(msg, noun);
  return {
    label: msg("boardset.venuesLabel", { venue: words.pluralCap }),
    description: msg("boardset.venuesDesc", { venue: words.plural }),
    emptyTitle: msg("courtPicker.emptyTitle"),
    emptyBody: msg("courtPicker.emptyBody"),
    directoryLinkLabel: msg("courtPicker.directoryLink"),
    selectedLabel: msg("courtPicker.selected", { venues: words.pluralCap, n: count }),
    noneSelectedLabel: msg("courtPicker.noneSelected", { venues: words.plural }),
    pickLabel: msg("courtPicker.pick", { venues: words.plural }),
    searchLabel: msg("courtPicker.search", { venue: words.singular }),
    unknownCourtLabel: msg("courtPicker.unknownCourt"),
    changeOrderLabel: msg("courtPicker.changeOrder"),
    orderDoneLabel: msg("courtPicker.orderDone"),
    venueCountLabel: (picked, total) =>
      picked > 0
        ? msg("courtPicker.venuePicked", { n: picked, total })
        : msgPlural(`divBuilder.places.${noun}`, total, { count: total }),
    pickAllLabel: (n) => msg("courtPicker.pickAll", { n }),
    removeAllLabel: msg("courtPicker.removeAll"),
    limitLabel: max === undefined ? undefined : msg("courtPicker.limit", { n: max }),
    noMatchLabel: (q) => msg("courtPicker.noMatch", { q }),
    removeLabelFor: (court) => msg("courtPicker.remove", { court }),
    moveEarlierLabelFor: (court) => msg("courtPicker.moveEarlier", { court }),
    moveLaterLabelFor: (court) => msg("courtPicker.moveLater", { court }),
  };
}
