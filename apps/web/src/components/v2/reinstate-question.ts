// What a Reinstate asks before it fires (P2 #256: it moves matches and results back, so it says what it does), on the Entrants tab and on a
// ladder's list of who has left.
import type { useMsg } from "@/components/i18n/dict-provider";

export const reinstateQuestion = (msg: ReturnType<typeof useMsg>, name: string) => ({
  title: msg("confirm.reinstateEntrant.title", { name }),
  body: msg("confirm.reinstateEntrant.body"),
  confirmLabel: msg("confirm.reinstateEntrant.label"),
});
