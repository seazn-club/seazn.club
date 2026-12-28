// W7b T7 (RB7-D27, ST-G19): what a spectator reads on the public ladder, state by state. Rendered to markup with the real dictionaries;
// the words are typed here by hand. The words must carry it alone: the lines are decoration, hidden from a screen reader.
// Single sport (none): the view is handed a finished read model and no sport module takes part.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { getDictionary } from "@/lib/i18n";
import type { Locale } from "@/lib/i18n-constants";
import type { ShownLadder } from "@/server/public-site/ladder";
import { LadderView } from "../ladder-view";

const SETTINGS = { challengeRange: 3, maxOpenSent: 1, maxOpenReceived: 1, replyDays: 3, playDays: 14, rematchCooldownDays: 7 };
type Rung = ShownLadder["rungs"][number];
type Last = NonNullable<Rung["last"]>;
const NAMES = ["Mia", "Zed", "Ana", "Tom", "Bea", "Kai"];
// A date is written against today: without a year in this one, with it in another.
beforeAll(() => void vi.setSystemTime(new Date("2026-12-25T12:00:00Z")));
afterAll(() => void vi.useRealTimers());

const player = (rung: number, name = NAMES[rung - 1]!) => ({ entrant_id: `e${rung}`, name, rung });
const last = (result: Last["result"], opponent: string | null, score: string | null, moved: number, walkover = false): Last => ({
  fixture_id: "f",
  result,
  walkover,
  opponent: opponent === null ? null : { entrant_id: "x", name: opponent },
  score,
  at: "2026-12-07T19:30:00.000Z",
  moved,
});
const ladder = (over: Partial<ShownLadder> = {}): ShownLadder => ({
  stage_id: "s",
  finished: false,
  settings: SETTINGS,
  rungs: NAMES.map((_, i) => ({ ...player(i + 1), away: false, last: null })),
  challenges: [],
  draws: false,
  starting: false,
  ...over,
});
const challenge = (challenger: number, opponent: number, in_play = false): ShownLadder["challenges"][number] => ({
  fixture_id: `f${challenger}${opponent}`,
  challenger: player(challenger),
  opponent: player(opponent),
  issued_at: "2026-12-20T10:00:00.000Z",
  in_play,
});

async function view(l: ShownLadder, locale: Locale = "en") {
  const html = renderToStaticMarkup(<LadderView ladder={l} noun="player" dict={await getDictionary(locale, "public")} locale={locale} tz="UTC" />);
  // What is read out: the hidden parts go first, then the tags.
  const read = html.replace(/<svg[\s\S]*?<\/svg>/g, "").replace(/<(\w+)[^>]*aria-hidden="true"[^>]*>(?:(?!<\1)[\s\S])*?<\/\1>/g, "");
  // A score and a date are pieces of their sentence, each kept on one line.
  const words = (part: string) => part.replace(/<span class="inline-block max-w-full">([^<]*)<\/span>/g, "$1").replace(/<[^>]+>/g, "|").replace(/\|+/g, "|").replace(/^\||\|$/g, "");
  return { html, text: words(read), rows: [...read.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/g)].map((m) => words(m[1]!)) };
}

describe("RB7-D27: the public ladder in play", () => {
  it("says on each rung who is there, who they are challenging, how they last did and how it moved them", async () => {
    const l = ladder({ challenges: [challenge(4, 2), challenge(6, 5, true)] });
    l.rungs[0]!.last = last("won", "Zed", "2–1", 3);
    l.rungs[1]!.last = last("lost", "Mia", "1–2", -1);
    l.rungs[2] = { ...l.rungs[2]!, away: true, last: last("lost", null, null, 0) };
    const { rows, html, text } = await view(l);
    expect(rows).toEqual([
      "Rung 1|Mia|Beat Zed 2–1, 7 Dec|Up 3",
      "Rung 2|Zed|Challenged by Tom|Lost to Mia 1–2, 7 Dec|Down 1",
      "Rung 3|Ana|Away|Lost, 7 Dec|No change",
      "Rung 4|Tom|Challenging Zed|No match yet",
      "Rung 5|Bea|Playing Kai now|No match yet",
      "Rung 6|Kai|Playing Bea now|No match yet",
    ]);
    expect(html).toContain('data-testid="ladder-line"');
    expect(text).toContain(
      "How this ladder works.| Challenge anyone up to 3 rungs above you. Win and you take their rung; they and everyone between drop one. " +
        "Lose and nobody moves. You can play the same opponent again after 7 days. Players with an account challenge from their own page. Otherwise, ask the organiser.",
    );
  });

  it("says a walkover in words, with no score, in every language", async () => {
    const l = ladder();
    l.rungs[0]!.last = last("won", "Zed", null, 3, true);
    l.rungs[1]!.last = last("lost", "Mia", null, -1, true);
    l.rungs[2]!.last = last("drawn", "Tom", null, 0, true);
    l.rungs[3]!.last = last("lost", null, null, 0, true);
    const said: Record<Locale, readonly string[]> = {
      en: ["Beat Zed by walkover, 7 Dec", "Lost to Mia by walkover, 7 Dec", "Match with Tom not played: neither side turned up, 7 Dec", "Lost by walkover, 7 Dec"],
      es: ["Ganó a Zed por incomparecencia, 7 dic", "Perdió contra Mia por incomparecencia, 7 dic", "Partido contra Tom sin jugar: no se presentó nadie, 7 dic", "Perdió por incomparecencia, 7 dic"],
      fr: ["Victoire par forfait contre Zed, 7 déc.", "Défaite par forfait contre Mia, 7 déc.", "Match contre Tom non joué : personne ne s'est présenté, 7 déc.", "Défaite par forfait, 7 déc."],
      nl: ["Won van Zed via walk-over, 7 dec", "Verloor van Mia via walk-over, 7 dec", "Wedstrijd tegen Tom niet gespeeld: niemand kwam opdagen, 7 dec", "Verloren via walk-over, 7 dec"],
    };
    for (const [locale, lines] of Object.entries(said)) {
      const { rows } = await view(l, locale as Locale);
      expect(rows.slice(0, 4).map((r) => r.split("|")[2]), locale).toEqual(lines.map((x) => x.replaceAll("'", "&#x27;")));
    }
  });

  it("gives a result of another year its year", async () => {
    const l = ladder();
    l.rungs[0]!.last = { ...last("won", "Zed", "2–1", 0), at: "2025-12-31T23:30:00.000Z" };
    expect((await view(l)).rows[0]).toBe("Rung 1|Mia|Beat Zed 2–1, 31 Dec 2025|No change");
  });

  it("builds the rules line from the ladder's own settings, and names a draw only where one can happen", async () => {
    const { text } = await view(ladder({ settings: { ...SETTINGS, challengeRange: 1, rematchCooldownDays: 0 }, draws: true }));
    expect(text).toContain(
      "Challenge whoever is on the rung above you. Win and you take their rung; they drop one. Lose or draw and nobody moves. Players with an account challenge from their own page. Otherwise, ask the organiser.",
    );
  });

  it("keeps the words and drops the lines when there are too many to tell apart", async () => {
    const l = ladder({ challenges: [challenge(4, 1), challenge(5, 1), challenge(6, 1), challenge(5, 2)] });
    const { rows, html } = await view(l);
    expect(html).not.toContain('data-testid="ladder-line"');
    expect(rows[0]).toBe("Rung 1|Mia|Challenged by Tom|Challenged by Bea|Challenged by Kai|No match yet");
    expect(rows[4]).toBe("Rung 5|Bea|Challenging Mia|Challenging Zed|No match yet");
  });
});

describe("RB7-D27: the public ladder before and after", () => {
  it("shows the starting order and says so while nobody has challenged", async () => {
    const { rows, text } = await view(ladder({ starting: true }));
    expect(rows).toEqual(["Rung 1|Mia", "Rung 2|Zed", "Rung 3|Ana", "Rung 4|Tom", "Rung 5|Bea", "Rung 6|Kai"]);
    expect(text).toContain("No challenges yet.| This is the starting order. The first challenge will show here as a line between two rungs.");
  });

  it("claims no starting order once somebody was placed by hand or a challenge was cancelled", async () => {
    const { rows, text } = await view(ladder());
    expect(rows, "premise: nothing else is on the rows").toEqual(["Rung 1|Mia", "Rung 2|Zed", "Rung 3|Ana", "Rung 4|Tom", "Rung 5|Bea", "Rung 6|Kai"]);
    expect(text).not.toMatch(/starting order|No challenges yet/);
  });

  it("shows the final order and nobody challenging once it is finished", async () => {
    const l = ladder({ finished: true });
    l.rungs[0]!.last = last("drawn", "Zed", "1–1", 0);
    const { rows, text } = await view(l);
    expect(rows[0]).toBe("Rung 1|Mia|Drew with Zed 1–1, 7 Dec|No change");
    expect(text).toContain("This ladder is finished.| This is the final order.");
    expect(text).not.toMatch(/challeng/i);
  });

  it("says when the ladder will show, while there is no order to print yet", async () => {
    const { rows, text } = await view(ladder({ rungs: [] }));
    expect(rows).toEqual([]);
    expect(text).toContain("The ladder will show here after the first challenge.");
  });

  it("prints a long name in full, in every language", async () => {
    const long = "Badminton Club de Saint-Germain-en-Laye-et-Alentours 2";
    const l = ladder({ challenges: [{ ...challenge(2, 1), opponent: player(1, long) }] });
    l.rungs[0]!.name = long;
    const said = { en: `Challenging ${long}`, es: `Reta a ${long}`, fr: `Défie ${long}`, nl: `Daagt ${long} uit` };
    for (const [locale, sentence] of Object.entries(said)) {
      const { rows } = await view(l, locale as Locale);
      expect(rows[0], locale).toContain(long);
      expect(rows[1], locale).toContain(sentence);
    }
  });
});
