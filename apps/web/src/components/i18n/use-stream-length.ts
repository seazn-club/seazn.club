import { useMemo } from "react";
import { useDict, useLocaleOrDefault } from "@/components/i18n/dict-provider";
import { streamLength, streamRestartRule, UI_LENGTH_KEYS } from "@/lib/stream-figures";

/**
 * How long one Seazn credit's match may run, in the active locale's words ("3 hours", "1,5 heure", "100 minutes").
 *
 * The figure is `MAX_DURATION_MINUTES` (server/relay/config.ts), said by `streamLength` from the `ui` dictionary's unit plurals. Every
 * in-product sentence that quotes it ("1 credit = 1 match stream, up to {length}", the ended chip's "Reached the limit of {length}")
 * takes this as its `{length}`; none types a number. Outside a provider it falls back to English like `useMsg`, so a bare render works.
 */
export function useStreamLength(): string {
  const dict = useDict();
  const locale = useLocaleOrDefault();
  return useMemo(() => streamLength(dict, locale, UI_LENGTH_KEYS), [dict, locale]);
}

/** The free-restart rule in the active locale's words ("24 hours", 3 times), from the relay's own constants (`streamRestartRule`). */
export function useStreamRestartRule(): { window: string; times: number } {
  const dict = useDict();
  const locale = useLocaleOrDefault();
  return useMemo(() => streamRestartRule(dict, locale, UI_LENGTH_KEYS), [dict, locale]);
}
