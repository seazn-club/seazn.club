// W7b PR 2 T5: the Ladders tab of /me: the rungs with who may be challenged, each step of a challenge in words, and what every button sends. The
// deadline and rule behind each is the server's (`myLadders`); these prove that the tab says it and asks for the right thing.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isValidElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const h = vi.hoisted(() => ({ apiV1: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: h.refresh, push: vi.fn(), replace: vi.fn() }) }));
vi.mock("@/lib/client-v1", async (orig) => ({ ...(await orig<typeof import("@/lib/client-v1")>()), apiV1: h.apiV1 }));

import { LAST_RESULT_WORDS } from "@/components/ladder/last-result";
import { propsOf, renderIsland, walk } from "@/components/__tests__/_hook-harness";
import errors from "@/dictionaries/en/errors.json";
import publicDict from "@/dictionaries/en/public.json";
import { ApiV1Error } from "@/lib/client-v1";
import { pickDictPrefixes } from "@/lib/i18n-subset";
import type { MyLadder, MyLadderChallenge } from "@/server/usecases/ladder-selfserve";
import { ChallengeBand } from "../ladders/challenge-band";
import { ChallengeDialog, DisputeDialog } from "../ladders/dialogs";
import { LadderCard } from "../ladders/ladder-card";
import { LaddersTab } from "../ladders/ladders-tab";
import { ScoreForm } from "../ladders/score-form";
import { accepted, block, challenge, ME, myLadder, reach, report, SCORE } from "./_my-ladder-fixture";

const KHAN = "Khan & Ellis";
const FRASER = "Fraser & Sato";
const NONE = { accept: false, report: false, answer: false, change: false };
const publicWords = pickDictPrefixes(publicDict, LAST_RESULT_WORDS);
const NOW = Date.parse("2026-12-28T09:00:00Z");

const words = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const draw = (ladders: MyLadder[], readOnly = false) => renderToStaticMarkup(<LaddersTab ladders={ladders} publicWords={publicWords} readOnly={readOnly} />);
const rung = (html: string, n: number) => words(html.slice(html.indexOf(`data-testid="my-rung-${n}"`)).split("</li>")[0]!.replace(/^[^>]*>/, ""));
const band = (c: MyLadderChallenge, over: Partial<MyLadder> = {}, readOnly = false) => {
  const html = draw([myLadder({ challenges: [c], ...over })], readOnly);
  const at = html.indexOf('data-testid="ladder-band"');
  expect(at, "the challenge is on the card").toBeGreaterThan(0);
  return html.slice(at).split("</section>")[0]!.replace(/^[^>]*>/, "");
};
const buttons = (html: string) => [...html.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/g)].map((m) => words(m[1]!));

beforeEach(() => {
  h.apiV1.mockReset().mockResolvedValue({});
  h.refresh.mockReset();
  // The card looks where the focus is once it has said something.
  vi.stubGlobal("document", { body: {}, activeElement: null });
});
afterEach(() => vi.unstubAllGlobals());

describe("the rungs", () => {
  it("no challenge open: the reader's rung, a Challenge button on each in reach, the one below, and the whole ladder a press away", () => {
    const html = draw([myLadder()]);
    expect(words(html)).toContain("Doubles Ladder Winter Badminton, Harbour Vale Sports Club Your rung: 6 of 10");
    expect(words(html)).toContain("Around your rung Win and you take their rung. Otherwise nobody moves.");
    expect([...html.matchAll(/data-testid="my-rung-(\d+)"/g)].map((m) => Number(m[1]))).toEqual([3, 4, 5, 6, 7]);
    expect(rung(html, 3)).toBe("Rung 3 3 Khan & Ellis Free to challenge Challenge");
    expect(html).toContain('aria-label="Challenge Khan &amp; Ellis"');
    expect(rung(html, 6)).toBe("Rung 6 6 Petrov & Dunn You No match yet");
    expect(rung(html, 7)).toBe("Rung 7 7 Fraser & Sato");
    expect(html).toContain('data-testid="my-ladder-whole" aria-expanded="false"');
  });

  it("every reason why not, in words and without a button", () => {
    const reasons = {
      "Mori & Bell": block("LADDER_CHALLENGE_RECEIVED_LIMIT", "opponent", { limit: 1 }),
      "Osei & Lindqvist": block("LADDER_REMATCH_COOLDOWN", null, { until: "2027-01-02T19:30:00.000Z", days: 7 }),
    };
    const mine = [{ ...myLadder().mine[0]!, reach: reach(reasons) }];
    const html = draw([myLadder({ mine, rungs: myLadder().rungs.map((r) => (r.rung === 5 ? { ...r, challenged_by: ["Osei & Lindqvist"] } : r)) })]);
    expect(rung(html, 5)).toBe("Rung 5 5 Mori & Bell Already challenged by Osei & Lindqvist");
    expect(rung(html, 4)).toMatch(/^Rung 4 4 Osei & Lindqvist .*Sat 2 Jan, 19:30/);
    expect(buttons(html)).toEqual(["Challenge", "See the whole ladder"]);
    const away = draw([myLadder({ mine: [{ ...mine[0]!, reach: reach({ [KHAN]: block("LADDER_OPPONENT_AWAY", "opponent") }) }] })]);
    expect(rung(away, 3)).toBe("Rung 3 3 Khan & Ellis Away");
  });

  it("a second ladder with nothing going on is a short card; one that is over shows its final order and no button to challenge", () => {
    const second = myLadder({ stage_id: "s2", division: { name: "Singles Ladder", slug: "singles" } });
    const html = draw([myLadder(), second]);
    expect(html.match(/data-testid="my-ladder"/g)).toHaveLength(2);
    expect(words(html.slice(html.indexOf('data-stage="s2"')))).toContain("3 free to challenge Open");
    expect(draw([myLadder(), { ...second, challenges: [challenge(FRASER, ME)] }])).not.toContain('data-testid="my-ladder-open"');
    const over = draw([myLadder({ state: "finished", mine: [{ ...myLadder().mine[0]!, reach: [] }] })]);
    expect(words(over)).toContain("This ladder has finished");
    expect(over).not.toContain('data-testid="ladder-challenge-');
  });
});

describe("a challenge, step by step", () => {
  it("one sent to the reader waits on them, with its last day; there is no Decline", () => {
    const html = band(challenge(FRASER, ME));
    expect(words(html)).toMatch(/^Fraser & Sato challenges you From rung 7, for your rung 6\. Accept by Wed 30 Dec\b/);
    expect(words(html)).toContain("If you do not accept by Wed 30 Dec, Fraser & Sato wins by walkover and takes your rung.");
    expect(buttons(html)).toEqual(["Accept"]);
  });

  it("one the reader sent waits on the other side; an accepted one is to be played and reported", () => {
    expect(words(band(challenge(ME, KHAN)))).toMatch(/^Waiting for Khan & Ellis to accept Sent on Sun 27 Dec, for rung 3\. .*Wed 30 Dec/);
    expect(buttons(band(challenge(ME, KHAN)))).toEqual([]);
    const play = band(accepted(ME, KHAN));
    expect(words(play)).toMatch(/^Play Khan & Ellis by Fri 9 Jan/);
    expect(buttons(play)).toEqual(["Report the result"]);
    // No form for the sport: the organiser records it.
    const noForm = band(accepted(ME, KHAN, { score_form: null, can: NONE }));
    expect(words(noForm)).toContain("The organiser records the result of this match.");
    expect(buttons(noForm)).toEqual([]);
    // Its date has passed.
    expect(words(band(accepted(ME, KHAN, { play_due_at: "2026-12-01T23:59:59.999Z" })))).toMatch(/^The match against Khan & Ellis was due by Tue 1 Dec/);
  });

  it("not accepted in time, and no walkover to come: the organiser decides, and nobody is told of a date to come or a walkover", () => {
    const late = { reply_due_at: "2026-12-01T23:59:59.999Z", organiser_decides: true };
    const asked = band(challenge(FRASER, ME, late));
    expect(words(asked)).toBe(
      "Fraser & Sato challenges you From rung 7, for your rung 6. Reply was due Tue 1 Dec You can still accept. Otherwise the organiser decides. Accept",
    );
    const waiting = band(challenge(ME, KHAN, late));
    expect(words(waiting)).toBe(
      "Waiting for Khan & Ellis to accept Sent on Sun 27 Dec, for rung 3. Reply was due Tue 1 Dec Khan & Ellis can still accept. Otherwise the organiser decides.",
    );
    expect(buttons(waiting)).toEqual([]);
    // The same date with the walkover still to come within the hour.
    expect(words(band(challenge(ME, KHAN, { ...late, organiser_decides: false })))).toContain("you win by walkover");
  });

  it("a result the other side sent: the table from the reader's side, what it does, when it counts by itself, and two answers", () => {
    const c = accepted(FRASER, ME, { report: report(FRASER, { winner_entrant_id: "fraser-sato" }), can: { ...NONE, answer: true } });
    const html = band(c);
    // The challenger is home: the reader, who was challenged, still reads their own row first.
    expect(words(html.slice(html.indexOf('data-testid="ladder-score"')).split("</table>")[0]!)).toMatch(/You 18 21 19 Fraser & Sato 21 19 21$/);
    expect(words(html)).toContain("Fraser & Sato won and takes rung 6.");
    expect(words(html)).toContain("If you do nothing, it counts on Tue 29 Dec, 10:15.");
    expect(buttons(html)).toEqual(["Yes, confirm", "No, it is wrong"]);
  });

  it("a result the reader sent counts by itself, waits for the organiser when nobody can answer it, and a disputed one says so", () => {
    const sent = (over = {}) => words(band(accepted(ME, KHAN, { report: report(ME, over), can: NONE })));
    expect(sent()).toMatch(/^Waiting for Khan & Ellis to confirm .*If they do nothing, it counts on Tue 29 Dec, 10:15\.$/);
    expect(sent({ counts_at: null })).toMatch(/^Waiting for the organiser to confirm .*Khan & Ellis has no account to answer it, so the organiser confirms this result\.$/);
    const disputed = sent({ counts_at: null, disputed_at: "2026-12-27T12:00:00.000Z", dispute_note: "It was 21-19 to us." });
    expect(disputed).toMatch(/^The organiser is deciding Khan & Ellis says this score is wrong\. .*Note: It was 21-19 to us\.$/);
    expect(buttons(band(accepted(ME, KHAN, { report: report(ME), can: { ...NONE, change: true } })))).toEqual(["Change score"]);
  });

  const LIMIT = "The score of this match has already been changed 3 times, so you cannot change it again.";
  it("a score changed as often as it may be has no Change score button, and the card says why; before that it says nothing of a limit", () => {
    const spent = accepted(ME, KHAN, { report: report(ME), can: NONE, change_limit_reached: true });
    expect(words(band(spent)).endsWith(`it counts on Tue 29 Dec, 10:15. ${LIMIT}`), words(band(spent))).toBe(true);
    expect(buttons(band(spent))).toEqual([]);
    expect(words(band(accepted(ME, KHAN, { report: report(ME), can: { ...NONE, change: true } })))).not.toMatch(/changed|3 times/);
  });

  it("a staff member looking at somebody's page sees the same without a button", () => {
    const html = draw([myLadder({ challenges: [challenge(FRASER, ME)] })], true);
    expect(words(html)).toContain("Fraser & Sato challenges you");
    expect(buttons(html)).toEqual(["See the whole ladder"]);
  });
});

describe("what is sent", () => {
  type Node = ReactElement<Record<string, unknown>>;
  const part = <P,>(tree: Node[], type: (props: P) => unknown): P => {
    const found = tree.find((el) => isValidElement(el) && (el.type as unknown) === type);
    expect(found, `${type.name} is drawn`).toBeDefined();
    return found!.props as P;
  };
  /** The tab, its card and one band, each driven by itself: the card's writes go through the tab's, the band's through the card's. */
  function open(c?: MyLadderChallenge) {
    const tab = renderIsland(LaddersTab, { ladders: [myLadder({ challenges: c ? [c] : [] })], publicWords, readOnly: false });
    const card = renderIsland(LadderCard, part(tab.tree() as Node[], LadderCard));
    return { tab, card, band: () => renderIsland(ChallengeBand, part(card.tree() as Node[], ChallengeBand)) };
  }
  const button = (tree: ReactElement[], testId: string) => {
    const found = tree.find((el) => propsOf(el)["data-testid"] === testId);
    expect(found, `the button ${testId}`).toBeDefined();
    return propsOf(found!) as { onClick: () => void };
  };
  const settle = () => new Promise((done) => setTimeout(done, 0));
  const text = (tree: ReactElement[]) => words(renderToStaticMarkup(tree[0]!));

  it("accept and confirm: the challenge's own address, a confirmation with the score that is on the card, then the page is read again and the card says it", async () => {
    let checked = 0;
    for (const [step, c, json, said] of [
      ["accept", challenge(FRASER, ME), undefined, "Challenge accepted."],
      ["confirm", accepted(FRASER, ME, { report: report(FRASER), can: { ...NONE, answer: true } }), { score: SCORE }, "Result confirmed."],
    ] as const) {
      h.apiV1.mockClear();
      h.refresh.mockClear();
      const { card, band: draws } = open(c);
      button(draws().tree(), `ladder-${step}`).onClick();
      await settle();
      expect(h.apiV1.mock.calls).toEqual([[`/api/v1/me/ladder/challenges/${c.fixture_id}/${step}`, { method: "POST", json }]]);
      expect(h.refresh).toHaveBeenCalledTimes(1);
      expect(text(card.tree())).toContain(said);
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("a refusal is said where it was pressed, and the page is read again", async () => {
    h.apiV1.mockRejectedValue(new ApiV1Error("over", 409, "LADDER_CHALLENGE_CLOSED"));
    const c = challenge(FRASER, ME);
    const { card, band: draws } = open(c);
    const it_ = draws();
    button(it_.tree(), "ladder-accept").onClick();
    await settle();
    expect(text(it_.tree())).toContain(errors["ladder.LADDER_CHALLENGE_CLOSED"]);
    expect(h.refresh).toHaveBeenCalledTimes(1);
    expect(text(card.tree())).not.toContain("Challenge accepted.");
  });

  it("a challenge is asked about first, then sent for the reader's own entry", async () => {
    const { card } = open();
    const rows = (card.tree() as Node[]).find((el) => typeof el.props.onChallenge === "function")!.props as { ladder: MyLadder; onChallenge: (m: unknown, r: unknown) => void };
    rows.onChallenge(rows.ladder.mine[0], rows.ladder.rungs[2]);
    expect(h.apiV1).not.toHaveBeenCalled();
    const dialog = part(card.tree() as Node[], ChallengeDialog);
    const asked = words(renderToStaticMarkup(<ChallengeDialog {...dialog} />));
    expect(asked).toContain("Challenge Khan & Ellis");
    expect(asked).toContain("3 days");
    expect(await dialog.onSend()).toBeNull();
    expect(h.apiV1.mock.calls).toEqual([["/api/v1/me/ladder/challenges", { method: "POST", json: { stage_id: "s1", challenger_id: "petrov-dunn", opponent_id: "khan-ellis" } }]]);
    expect(text(card.tree())).toContain("Challenge sent to Khan & Ellis.");
  });

  it("a dispute sends the score on the card and its note, and no note when it is empty", async () => {
    const c = accepted(FRASER, ME, { report: report(FRASER), can: { ...NONE, answer: true } });
    const it_ = open(c).band();
    button(it_.tree(), "ladder-dispute").onClick();
    const dialog = part(it_.tree() as Node[], DisputeDialog);
    await dialog.onSend("It was 21-19 to us.");
    await dialog.onSend("");
    expect(h.apiV1.mock.calls.map(([url, init]) => [url, init.json])).toEqual([
      [`/api/v1/me/ladder/challenges/${c.fixture_id}/dispute`, { score: c.report!.score, note: "It was 21-19 to us." }],
      [`/api/v1/me/ladder/challenges/${c.fixture_id}/dispute`, { score: c.report!.score }],
    ]);
  });

  it("Change score opens the form with the score that was sent, and sends the new one with the one it replaces", async () => {
    // The reader sent the challenge, so they are the home side: 21-18, 19-21, 21-19.
    const c = accepted(ME, KHAN, { report: report(ME), can: { ...NONE, change: true } });
    const { card, band: draws } = open(c);
    const it_ = draws();
    button(it_.tree(), "ladder-change").onClick();
    const form = renderIsland(ScoreForm, part(it_.tree() as Node[], ScoreForm), (node) => walk(node));
    const cells = () => (form.tree() as Node[]).filter((el) => typeof el.props.field === "string");
    expect(cells().map((el) => (el.props.draft as Record<string, string>)[el.props.field as string])).toEqual(["21", "18", "19", "21", "21", "19"]);
    const submit = async () => {
      ((form.tree() as Node[])[0]!.props.onSubmit as (e: unknown) => void)({ preventDefault: () => {} });
      await settle();
    };
    await submit();
    expect(h.apiV1, "nothing was changed").not.toHaveBeenCalled();
    button(it_.tree(), "ladder-change").onClick();
    (cells().at(-1)!.props.onType as (f: string, t: string) => void)("them.2", "17");
    await submit();
    const changed = { kind: "sets", sets: [{ home: 21, away: 18 }, { home: 19, away: 21 }, { home: 21, away: 17 }] };
    expect(h.apiV1.mock.calls).toEqual([[`/api/v1/me/ladder/challenges/${c.fixture_id}/report`, { method: "POST", json: { score: changed, replaces: SCORE } }]]);
    expect(text(card.tree())).toContain("New score sent.");
  });

  it("the other player of the pair made the last change meanwhile: once the page is read again the form is closed, and the card shows theirs and says why", () => {
    const sent = accepted(ME, KHAN, { report: report(ME), can: { ...NONE, change: true } });
    const { card } = open(sent);
    const props = part(card.tree() as Node[], ChallengeBand);
    const it_ = renderIsland(ChallengeBand, props);
    button(it_.tree(), "ladder-change").onClick();
    const forms = () => (it_.tree() as Node[]).filter((el) => el.type === ScoreForm).length;
    expect(forms()).toBe(1);
    const theirs = { kind: "sets" as const, sets: [{ home: 21, away: 5 }, { home: 21, away: 6 }] };
    it_.rerender({ ...props, challenge: { ...sent, report: report(ME, { score: theirs }), can: NONE, change_limit_reached: true } });
    expect(forms()).toBe(0);
    expect(text(it_.tree())).toContain("You 21 21 Khan & Ellis 5 6");
    expect(text(it_.tree())).toContain("The score of this match has already been changed 3 times, so you cannot change it again.");
  });

  it("Change score is closed once the card has moved on: when the card waits for an answer again, it shows the score that was sent then", () => {
    const sent = accepted(ME, KHAN, { report: report(ME), can: { ...NONE, change: true } });
    const { card } = open(sent);
    const props = part(card.tree() as Node[], ChallengeBand);
    const it_ = renderIsland(ChallengeBand, props);
    button(it_.tree(), "ladder-change").onClick();
    const forms = () => (it_.tree() as Node[]).filter((el) => el.type === ScoreForm).length;
    expect(forms()).toBe(1);
    // The organiser changed the match's rules, so the report is gone, and their partner reports it again.
    it_.rerender({ ...props, challenge: accepted(ME, KHAN, { can: { ...NONE, report: true } }) });
    const second = { kind: "sets" as const, sets: [{ home: 21, away: 5 }, { home: 21, away: 6 }] };
    it_.rerender({ ...props, challenge: { ...sent, report: report(ME, { score: second }) } });
    expect(forms()).toBe(0);
    expect(text(it_.tree())).toContain("You 21 21 Khan & Ellis 5 6");
  });

  it("the report form: the reader's numbers first, what the result does before it is sent, and a refused game named", async () => {
    const c = accepted(FRASER, ME);
    const it_ = open(c).band();
    button(it_.tree(), "ladder-report").onClick();
    const form = renderIsland(ScoreForm, part(it_.tree() as Node[], ScoreForm), (node) => walk(node));
    // The form's cells are components of its own: typed through the props the form hands them.
    const type = (field: string, value: string) => {
      const cell = (form.tree() as Node[]).find((el) => el.props.field === field);
      expect(cell, `the field ${field}`).toBeDefined();
      (cell!.props.onType as (f: string, t: string) => void)(field, value);
    };
    const submit = () => ((form.tree() as Node[])[0]!.props.onSubmit as (e: unknown) => void)({ preventDefault: () => {} });
    submit();
    await settle();
    expect(h.apiV1).not.toHaveBeenCalled();
    expect(text(form.tree())).toContain("Fill in the whole score first.");
    // The reader was challenged, so they are the away side: 18-21, 21-19, 19-21 from their own seat.
    for (const [i, me, them] of [[0, "18", "21"], [1, "21", "19"], [2, "19", "21"]] as const) {
      type(`me.${i}`, me);
      type(`them.${i}`, them);
    }
    expect(text(form.tree())).toContain("Fraser & Sato won and takes rung 6. It counts once it is confirmed.");
    h.apiV1.mockRejectedValueOnce(new ApiV1Error("no", 422, "LADDER_SCORE_INVALID", { reason: "impossible_score", at: 1 }));
    submit();
    await settle();
    expect(h.apiV1.mock.calls).toEqual([[`/api/v1/me/ladder/challenges/${c.fixture_id}/report`, { method: "POST", json: { score: SCORE } }]]);
    expect(text(form.tree())).toContain(`Game 2: ${errors["ladder.score.impossible_score"]}`);
  });
});

it("a rung the reader's challenge joins to theirs has its line drawn", () => {
  const html = renderToStaticMarkup(
    <LadderCard ladder={myLadder({ challenges: [challenge(ME, KHAN)] })} short={false} publicWords={publicWords} now={NOW} busy={false} readOnly={false} write={async () => null} />,
  );
  expect(html.match(/data-testid="my-rung-\d+" data-say="yours"/g)).toHaveLength(1);
  expect(html).toContain("--gutter:32px");
});
