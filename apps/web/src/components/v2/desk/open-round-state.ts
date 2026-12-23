// T16 (D12) — the Open round presses as one reducer, and the runner that puts them on the network one at a time (used by Match Day's
// round panel through use-open-round.ts). Rules R1–R5 are stated with their tests in
// __tests__/open-round-state.test.ts: one request at a time across the round's Open and its pairings' Resend; the round is opened
// only from its confirmation; an answer lands only if it answers the request in flight; a request in flight holds the dialog; the
// open's answer is the round's notice, a resend's is its pairing's. The round's "+5 min" used to be a third request here; it is the
// panel's own `RoundExtend` now (checkin-extend-ui.ts) and has no part in this state.
//
// Online Chess credits (spec 2026-11-23-online-chess-credits-design.md §7.6, §8.4): an Open on an UNPAID package is answered with the receipt's ask
// (402 ONLINE_CHESS_UNPAID `{ quote, next, invitable }`, `unpaidOf`), and the receipt's confirm is the same open again with `pay` (`payOpen`). Rules:
//   R6 the unpaid answer lands only on the open in flight (R3): it closes the confirmation, sets no notice and stands the receipt up (`pay`);
//   R7 the receipt's confirm is a request in flight too (one at a time, R1), only from a standing receipt; a refusal of it frees the press and
//      leaves the receipt standing (the receipt words it); ITS answer is the round's notice (R5) and closes the receipt;
//   R8 the receipt closes only while nothing is in flight (R4), and while it stands no confirmation or resend is raised.
//
//   R9 the open answers only once its first emails are out, but the round is open, on file, from the moment it commits. When a read has shown the
//      press (`seen`; Match Day's invite progress), its confirmation or its receipt has nothing left to hold and closes, while the request stays the
//      one in flight (R1). Its answer is the round's notice as ever, a refusal included: the press that was seen may have been another organiser's;
//   R10 an answer LOST on the way (`answerLost`: the connection, a gateway) says nothing of the open, which may have committed. The runner settles
//      it with one read of the round's invites before anybody is told: on file (or seen before, R9), the round is open and the press is `landed`;
//      not on file, or no answer to that either, the open failed.
import type { OpenRoundResult } from "@/lib/open-round";
import { ApiV1Error } from "@/lib/client-v1";
import { unpaidOf, type PayBody, type ReceiptQuote } from "@/lib/online-receipt";
import { codeOf } from "../checkin-extend-ui";

/** `landed`: the round is open and its invites are on file, and the open's own answer never came (R10). */
export type OpenRoundNotice = { kind: "answered"; result: OpenRoundResult } | { kind: "failed"; code: string } | { kind: "landed" };
/** `emailed` invites the provider took; `retrying` invites queued and still sending (the mail worker keeps trying). Both zero is the
 *  one true failure: nothing went out and nothing is waiting to. */
export type ResendNotice = { kind: "resent"; emailed: number; retrying: number } | { kind: "failed"; code: string };

/** What an unpaid package asks of the organiser before round 1 opens: the quote for the STORED size and, when that size cannot hold the division,
 *  the smallest size that can. */
export type OpenRoundPayAsk = {
  quote: ReceiptQuote;
  next: ReceiptQuote | null;
  /** How many boards of the round the press would invite (the 402's own count); 0 = nobody can be invited yet, null = the body did not say. */
  invitable: number | null;
};

export type OpenRoundUiState = {
  /** The confirmation is up. */
  confirming: boolean;
  /** The one request in flight. */
  busy: null | { kind: "open"; seen?: true } | { kind: "resend"; fixtureId: string };
  /** The answer to the round's last Open. */
  notice: OpenRoundNotice | null;
  /** The answer to the last Resend, on the pairing it was sent for. */
  rowNotice: { fixtureId: string; notice: ResendNotice } | null;
  /** The receipt is up: the open was answered with an unpaid package (R6). */
  pay: OpenRoundPayAsk | null;
};

type Failed = { ok: false; code: string };
/** `lost`: the answer never came; `landed` is what one read of the round's invites then said (R10). */
type OpenFailed = Failed & { lost?: { landed: boolean } };

export type OpenRoundUiAction =
  | { type: "reset" }
  | { type: "ask" }
  | { type: "cancel" }
  | { type: "open" }
  | { type: "unpaid"; quote: ReceiptQuote; next: ReceiptQuote | null; invitable: number | null }
  | { type: "pay" }
  | { type: "payFailed"; outcome: OpenFailed }
  | { type: "closePay" }
  | { type: "seen" }
  | { type: "resend"; fixtureId: string }
  | { type: "openDone"; outcome: { ok: true; result: OpenRoundResult } | OpenFailed }
  | { type: "resendDone"; fixtureId: string; outcome: { ok: true; emailed: number; retrying: number } | Failed };

export function initialOpenRoundUi(): OpenRoundUiState {
  return { confirming: false, busy: null, notice: null, rowNotice: null, pay: null };
}

/** What a failed open comes to, by whether a read has shown the press (R9, R10). */
function failedNotice(o: OpenFailed, seen: boolean): OpenRoundNotice {
  return o.lost !== undefined && (o.lost.landed || seen) ? { kind: "landed" } : { kind: "failed", code: o.code };
}

export function openRoundUi(s: OpenRoundUiState, a: OpenRoundUiAction): OpenRoundUiState {
  switch (a.type) {
    case "reset":
      // The round on screen changed (use-open-round.ts): nothing asked, held or answered for the old one survives, and an
      // answer still in flight for it finds no request to answer (R3) and is dropped.
      return initialOpenRoundUi();
    case "ask":
      if (s.busy !== null || s.pay !== null) return s; // R4, R8
      return s.confirming ? s : { ...s, confirming: true };
    case "cancel":
      if (s.busy !== null) return s; // R4
      return s.confirming ? { ...s, confirming: false } : s;
    case "open":
      if (s.busy !== null || !s.confirming) return s; // R1, R2
      return { ...s, busy: { kind: "open" }, notice: null };
    case "unpaid":
      if (s.busy?.kind !== "open") return s; // R3
      return { ...s, busy: null, confirming: false, notice: null, pay: { quote: a.quote, next: a.next, invitable: a.invitable } }; // R6
    case "pay":
      if (s.busy !== null || s.pay === null) return s; // R1, R7
      return { ...s, busy: { kind: "open" } };
    case "payFailed":
      if (s.busy?.kind !== "open" || (s.pay === null && s.busy.seen !== true)) return s; // R3
      // R7: the receipt that stands words its refusal. One a seen press closed cannot, so it is the round's notice (R9).
      return { ...s, busy: null, notice: s.pay === null ? failedNotice(a.outcome, true) : s.notice };
    case "closePay":
      if (s.busy !== null || s.pay === null) return s; // R8
      return { ...s, pay: null };
    case "seen":
      if (s.busy?.kind !== "open" || s.busy.seen === true) return s; // R3
      return { ...s, busy: { kind: "open", seen: true }, confirming: false, pay: null }; // R9
    case "resend":
      if (s.busy !== null || s.confirming || s.pay !== null) return s; // R1 (the dialog is modal), R8
      return { ...s, busy: { kind: "resend", fixtureId: a.fixtureId }, rowNotice: null };
    case "openDone":
      if (s.busy?.kind !== "open") return s; // R3
      return {
        ...s,
        busy: null,
        confirming: false,
        pay: null, // R7: the pay's answer closes the receipt
        notice: a.outcome.ok ? { kind: "answered", result: a.outcome.result } : failedNotice(a.outcome, s.busy.seen === true),
      };
    case "resendDone":
      if (s.busy?.kind !== "resend" || s.busy.fixtureId !== a.fixtureId) return s; // R3
      return {
        ...s,
        busy: null,
        rowNotice: {
          fixtureId: a.fixtureId,
          notice: a.outcome.ok
            ? { kind: "resent", emailed: a.outcome.emailed, retrying: a.outcome.retrying }
            : { kind: "failed", code: a.outcome.code },
        },
      };
  }
}

/** Whether a request's answer was lost rather than given: nothing came back, or a gateway answered in the server's place. */
export function answerLost(err: unknown): boolean {
  return !(err instanceof ApiV1Error) || (err.code === "UNKNOWN" && [502, 503, 504].includes(err.status));
}

/** The requests behind the control, at most one at a time. The reducer refuses
 *  a second press too, but a double tap lands before the re-render that
 *  disables the button — this flag keeps the second request off the network. */
export function openRoundRunner(deps: {
  dispatch: (a: OpenRoundUiAction) => void;
  post: (path: string, body?: unknown) => Promise<unknown>;
  refresh: () => void;
  /** One read of the round's invites: is the press sent at `sentAt` (this screen's clock) on file? False when that has no answer either. */
  landed: (stageId: string, roundNo: number, sentAt: number) => Promise<boolean>;
}) {
  let inflight = false;
  const failure = async (err: unknown, stageId: string, roundNo: number, sentAt: number): Promise<OpenFailed> => ({
    ok: false,
    code: codeOf(err),
    ...(answerLost(err) ? { lost: { landed: await deps.landed(stageId, roundNo, sentAt) } } : {}),
  });
  return {
    open: async (stageId: string, roundNo: number): Promise<boolean> => {
      if (inflight) return false;
      inflight = true;
      deps.dispatch({ type: "open" });
      const sentAt = Date.now();
      try {
        const result = (await deps.post(`/api/v1/stages/${encodeURIComponent(stageId)}/open-round`, { roundNo })) as OpenRoundResult;
        deps.dispatch({ type: "openDone", outcome: { ok: true, result } });
        deps.refresh();
      } catch (err) {
        // An unpaid package is not a failure: it is the receipt's ask (R6). A 402 whose quote does not parse is an ordinary failure by its code.
        const unpaid = unpaidOf(err);
        if (unpaid !== null) deps.dispatch({ type: "unpaid", quote: unpaid.quote, next: unpaid.next, invitable: unpaid.invitable });
        else {
          const outcome = await failure(err, stageId, roundNo, sentAt);
          deps.dispatch({ type: "openDone", outcome });
          if (outcome.lost?.landed === true) deps.refresh();
        }
      } finally {
        inflight = false;
      }
      return true;
    },
    /** The receipt's confirm: the open again, with the body the receipt showed. Resolves when the open answered (the answer is the round's notice)
     *  or its answer was lost and the round turned out open (R10);
     *  REJECTS with whatever the door threw (409 changed, 402 short, ...) after freeing the press, so the receipt words it (R7). */
    payOpen: async (stageId: string, roundNo: number, pay: PayBody): Promise<void> => {
      if (inflight) throw new Error("OPEN_ROUND_BUSY");
      inflight = true;
      deps.dispatch({ type: "pay" });
      const sentAt = Date.now();
      try {
        const result = (await deps.post(`/api/v1/stages/${encodeURIComponent(stageId)}/open-round`, { roundNo, pay })) as OpenRoundResult;
        deps.dispatch({ type: "openDone", outcome: { ok: true, result } });
        deps.refresh();
      } catch (err) {
        const outcome = await failure(err, stageId, roundNo, sentAt);
        if (outcome.lost?.landed === true) {
          deps.dispatch({ type: "openDone", outcome });
          deps.refresh();
          return;
        }
        deps.dispatch({ type: "payFailed", outcome });
        throw err;
      } finally {
        inflight = false;
      }
    },
    resend: async (fixtureId: string): Promise<boolean> => {
      if (inflight) return false;
      inflight = true;
      deps.dispatch({ type: "resend", fixtureId });
      try {
        const r = (await deps.post(`/api/v1/fixtures/${encodeURIComponent(fixtureId)}/external-play/resend`, undefined)) as {
          emailed: number;
          retrying: number;
        };
        deps.dispatch({ type: "resendDone", fixtureId, outcome: { ok: true, emailed: r.emailed, retrying: r.retrying } });
        deps.refresh();
      } catch (err) {
        deps.dispatch({ type: "resendDone", fixtureId, outcome: { ok: false, code: codeOf(err) } });
      } finally {
        inflight = false;
      }
      return true;
    },
  };
}
