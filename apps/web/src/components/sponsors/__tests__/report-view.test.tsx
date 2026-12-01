// R4 sponsors on stream, S14 - the sponsor report's drawing (components/sponsors/report-view.tsx), pure: a report handed in,
// markup out (renderToStaticMarkup; apps/web vitest has no DOM). The DATABASE-backed figures are report-public.test.ts's and the
// page's seam is page.test.tsx's; this file pins what the drawing decides on its own:
//   - the break labels: every break kind a shipped sport declares (`naturalBreaks.kinds`, the engine's own list) has a label,
//     and it is the ONE map's label for that kind (`break-labels.ts`, the On stream tab's too); an unknown kind is the one
//     fallback, "a break in play" (`BREAK_FALLBACK_MSG`), a scene showing is the break screen - never a raw kind;
//   - the match line: both sides, an empty seat ("to be decided"), a deleted fixture;
//   - an OPEN showing says it is still being counted, never "0 s";
//   - the verdict line (sponsor airtime, plan T6; owner pick R69: a TEXT LINE under the on-screen time, never a chip on the
//     picture): each phone verdict says the plan's own words, a compositor showing says none (D12); an OPEN (on-air) phone
//     showing reads ONLY "Still being counted" until it closes, then its verdict (owner ruling R73, 2026-12-02; the one
//     place it is decided is `shownVerdict`);
//   - viewers with no number is the "Coming soon" legend (owner ruling 2026-11-01, PR B deferred): real text, never
//     aria-hidden, never a dash or 0, and it prints; a number replaces it (0 too); the footnote promises no YouTube;
//   - the list says it is the latest N of M when the period holds more showings than it lists (every showing in scope,
//     `showingsTotal`, counted or not), and only then;
//   - the empty report: the empty sentence, no card.
// Sports: every shipped sport's declared kinds (the registry sweep).
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { builtinModules } from "@seazn/engine/sports";
import { getDictionary, t } from "@/lib/i18n";
import { fmtOnScreen, type AiringVerdict, type SponsorReport, type SponsorReportShowing } from "@/lib/sponsor-report";
import { BREAK_FALLBACK_MSG, BREAK_MSG } from "../break-labels";
import * as reportView from "../report-view";
import { SponsorReportView, breakLabel, matchLabel, matchLines, shownVerdict } from "../report-view";

const en = await getDictionary("en", "ui");
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;");

const showing = (over: Partial<SponsorReportShowing> = {}): SponsorReportShowing => ({
  airingId: crypto.randomUUID(),
  startedAt: "2026-06-02T10:00:00.000Z",
  onScreenMs: 8_000,
  match: { home: "Riverside", away: "Kingsway" },
  breakKind: "over_end",
  source: "rotation",
  verdict: "compositor",
  frameUrl: null,
  viewers: null,
  watchUrl: null,
  ...over,
});
const report = (over: Partial<SponsorReport> = {}): SponsorReport => ({
  sponsor: { name: "Meridian Bank", logoUrl: null },
  orgName: "Riverside Sports Club",
  period: { from: "2026-06-01", to: "2026-06-30" },
  competition: null,
  asOf: "2026-07-01T09:00:00.000Z",
  timesShown: 1,
  onScreenMs: 8_000,
  viewerImpressions: null,
  streamVisits: 0,
  showings: [showing()],
  showingsTotal: 1,
  ...over,
});
const draw = (r: SponsorReport) => renderToStaticMarkup(<SponsorReportView report={r} ui={en} locale="en" />);

describe("break labels", () => {
  it("every kind a shipped sport declares has a label, and it is the ONE map's label for it (counted)", () => {
    const declared = new Set(builtinModules.flatMap((m) => (m.naturalBreaks?.kinds ?? []).map((k) => k.kind)));
    expect(declared.size, "anti-vacuity: the engine declares break kinds").toBeGreaterThan(5);
    let checked = 0;
    for (const kind of declared) {
      expect(breakLabel(en, { breakKind: kind, source: "rotation" }), kind).toBe(t(en, BREAK_MSG[kind]!));
      checked++;
    }
    expect(checked).toBe(declared.size);
    // final review m5: the report holds no map of its own.
    expect(Object.keys(reportView)).not.toContain("REPORT_BREAK_MSG");
  });

  it("an unknown kind reads as the ONE fallback, a break in play (the On stream tab's too), a scene showing as the break screen - never the raw kind", () => {
    expect(BREAK_FALLBACK_MSG).toBe("sponsors.break.inPlay");
    expect(breakLabel(en, { breakKind: "made_up_kind", source: "rotation" })).toBe(t(en, BREAK_FALLBACK_MSG));
    expect(breakLabel(en, { breakKind: null, source: "operator" })).toBe(t(en, BREAK_FALLBACK_MSG));
    expect(breakLabel(en, { breakKind: null, source: "scene" })).toBe(t(en, "sponsorReport.break.scene"));
    expect(breakLabel(en, { breakKind: "toString", source: "rotation" }), "an inherited name is not a kind").toBe(t(en, BREAK_FALLBACK_MSG));
    expect(draw(report({ showings: [showing({ breakKind: "made_up_kind" })] }))).not.toContain("made_up_kind");
  });
});

describe("the match line", () => {
  it("both sides, an empty seat, a deleted fixture", () => {
    expect(matchLabel(en, { home: "Riverside", away: "Kingsway" })).toBe(t(en, "sponsorReport.match.sides", { home: "Riverside", away: "Kingsway" }));
    expect(matchLabel(en, { home: "Riverside", away: null })).toBe(
      t(en, "sponsorReport.match.sides", { home: "Riverside", away: t(en, "sponsorReport.match.tbd") }),
    );
    expect(matchLabel(en, null)).toBe(t(en, "sponsorReport.match.gone"));
  });

  // Final review S14 m2: one line truncated the AWAY side away at 320 (a long home name filled it), so the card draws two
  // lines - the home side, then the dictionary's own join and the away side - each truncating on its own.
  it("two lines in every locale: the home side, then the join and the away side - together the one-line label (count reported)", async () => {
    let checked = 0;
    for (const locale of ["en", "es", "fr", "nl"] as const) {
      const ui = await getDictionary(locale, "ui");
      expect(String(ui["sponsorReport.match.sides"]).startsWith("{home}"), `${locale}: premise - the home side leads the label`).toBe(true);
      const lines = matchLines(ui, { home: "Riverside", away: null });
      expect(lines, locale).not.toBeNull();
      expect(lines![0]).toBe("Riverside");
      expect(lines![1].endsWith(t(ui, "sponsorReport.match.tbd")), `${locale}: the away line names the away side`).toBe(true);
      expect(`${lines![0]} ${lines![1]}`, `${locale}: nothing lost`).toBe(matchLabel(ui, { home: "Riverside", away: null }));
      checked++;
    }
    expect(checked).toBe(4);
    expect(matchLines(en, null), "a deleted fixture stays one line").toBeNull();
  });

  it("the card draws each line in its own truncating box, the full label kept for a hover", () => {
    const home = "Harbourside Building Supplies and Timber Co";
    const html = draw(report({ showings: [showing({ match: { home, away: "Kingsway" } })] }));
    const [one, two] = matchLines(en, { home, away: "Kingsway" })!;
    expect(html).toMatch(new RegExp(`<span class="[^"]*\\bblock\\b[^"]*\\btruncate\\b[^"]*">${esc(one)}</span> <span class="[^"]*\\bblock\\b[^"]*\\btruncate\\b[^"]*">${esc(two)}</span>`));
    expect(html).toContain(`title="${esc(matchLabel(en, { home, away: "Kingsway" }))}"`);
    // The text is the label's own words: the two lines joined by the space between them.
    expect(`${one} ${two}`).toBe(matchLabel(en, { home, away: "Kingsway" }));
  });
});

describe("the figures and the list", () => {
  it("an open showing is still being counted, never 0 s; a closed one its own time", () => {
    const html = draw(report({ timesShown: 2, showings: [showing({ onScreenMs: null }), showing({ onScreenMs: 12_000 })] }));
    expect(html).toContain(esc(t(en, "sponsorReport.showing.open")));
    expect(html).toContain(esc(t(en, "sponsorReport.showing.onScreen", { duration: fmtOnScreen("en", 12_000) })));
    expect(html).not.toContain(esc(t(en, "sponsorReport.showing.onScreen", { duration: fmtOnScreen("en", 0) })));
  });

  // Owner ruling 2026-11-01: PR B (viewer counts) is deferred, so a report with no viewer number says "Coming soon" - a
  // legend a screen reader reads as it is shown (never aria-hidden, never a dash), and one a printer keeps.
  it("viewers with no number is the Coming soon legend - real text, never aria-hidden, no dash, no 0 - the empty report too (counted)", () => {
    const legend = esc(t(en, "sponsors.viewers.comingSoon"));
    expect(t(en, "sponsors.viewers.comingSoon"), "premise: the dictionary has the legend").not.toBe("sponsors.viewers.comingSoon");
    let checked = 0;
    // The empty case first: nothing aired, so there is no viewer number either.
    for (const r of [report({ timesShown: 0, onScreenMs: 0, showings: [] }), report()]) {
      const cell = draw(r).match(/<dd data-testid="report-viewers"[^>]*>(.*?)<\/dd>/)?.[1];
      expect(cell, "the viewers figure is drawn").toBeDefined();
      expect(cell).toMatch(new RegExp(`^<span data-testid="viewers-coming-soon" class="([^"]*)">${legend}</span>$`));
      expect(cell).not.toContain("aria-hidden");
      expect(cell).not.toContain("—");
      const cls = cell!.match(/class="([^"]*)"/)![1]!.split(/\s+/);
      // Print: browsers drop fills by default, so the legend carries an outline that prints, and print never hides it.
      expect(cls, "an outline a printer keeps").toEqual(expect.arrayContaining(["border", "print:border-current"]));
      expect(cls.filter((c) => /(^|:)hidden$/.test(c)), "print never hides it").toEqual([]);
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("a viewer number replaces the legend - 0 included, a null check and not a falsy one (counted)", () => {
    let checked = 0;
    for (const n of [2140, 0]) {
      const html = draw(report({ viewerImpressions: n }));
      expect(html, String(n)).toMatch(new RegExp(`data-testid="report-viewers"[^>]*>${n.toLocaleString("en")}</dd>`));
      expect(html, String(n)).not.toContain('data-testid="viewers-coming-soon"');
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("the footnote says viewer numbers are coming soon in every locale, and the report promises YouTube nowhere (counted)", async () => {
    let checked = 0;
    for (const locale of ["en", "es", "fr", "nl"] as const) {
      const ui = await getDictionary(locale, "ui");
      const html = renderToStaticMarkup(<SponsorReportView report={report()} ui={ui} locale={locale} />);
      expect(html, locale).toContain(`<p>${esc(t(ui, "sponsorReport.viewersNote"))}</p>`);
      expect(html, `${locale}: the legend in the locale's own words`).toContain(`>${esc(t(ui, "sponsors.viewers.comingSoon"))}</span>`);
      expect(html, `${locale}: no YouTube promise`).not.toMatch(/youtube/i);
      checked++;
    }
    expect(checked).toBe(4);
  });

  it("every date reads day-month-year: en '2 Jun 2026' (never the US 'Jun 2, 2026') on a showing, the period and 'as of'; es, fr and nl as before (4 counted)", async () => {
    // Typed from each language's own way of writing a date (the owner's 2026-09-16 day-month rule for public pages; the
    // invoice's date reads the same way), never from the view. The fixture's days: a showing on 2 June, the period 1-30 June,
    // as of 1 July.
    const WANT = {
      en: { showing: "2 Jun 2026", from: "1 Jun 2026", to: "30 Jun 2026", asOf: "1 Jul 2026" },
      es: { showing: "2 jun 2026", from: "1 jun 2026", to: "30 jun 2026", asOf: "1 jul 2026" },
      fr: { showing: "2 juin 2026", from: "1 juin 2026", to: "30 juin 2026", asOf: "1 juil. 2026" },
      nl: { showing: "2 jun 2026", from: "1 jun 2026", to: "30 jun 2026", asOf: "1 jul 2026" },
    } as const;
    let checked = 0;
    for (const locale of ["en", "es", "fr", "nl"] as const) {
      const ui = await getDictionary(locale, "ui");
      const want = WANT[locale];
      const html = renderToStaticMarkup(<SponsorReportView report={report()} ui={ui} locale={locale} />);
      expect(html.match(/<time dateTime="2026-06-02T10:00:00.000Z">([^<]*)<\/time>/)?.[1], `${locale}: the showing's day`).toBe(want.showing);
      expect(html, `${locale}: the period`).toContain(esc(t(ui, "sponsorReport.period", { from: want.from, to: want.to })));
      expect(html, `${locale}: as of`).toContain(esc(t(ui, "sponsorReport.asOf", { date: want.asOf })));
      if (locale === "en") for (const us of ["Jun 2, 2026", "Jun 1, 2026", "Jun 30, 2026", "Jul 1, 2026"]) expect(html, `never the US ${us}`).not.toContain(us);
      checked++;
    }
    expect(checked).toBe(4);
  });

  it("says it lists the latest N of M only when it lists fewer than the period holds - M is every showing in scope (showingsTotal), counted or not", () => {
    const latest = (shown: number, total: number) => esc(t(en, "sponsorReport.showings.latest", { shown, total }));
    expect(draw(report({ timesShown: 50, showingsTotal: 50, showings: [showing(), showing()] }))).toContain(latest(2, 50));
    // Final review S14 m7: the negative is built from the dictionary - the very sentence the guard would draw - never typed.
    expect(draw(report({ timesShown: 2, showingsTotal: 2, showings: [showing(), showing()] }))).not.toContain(latest(2, 2));
    // Sponsor airtime (T6): the list holds uncounted showings too (a not-in-video one is listed, never counted), so M is
    // showingsTotal, never timesShown. Here only ONE of 50 listed-or-not showings counted: the note still says 50, and a list
    // that holds every showing says nothing however few of them counted.
    expect(draw(report({ timesShown: 1, showingsTotal: 50, showings: [showing(), showing()] }))).toContain(latest(2, 50));
    expect(draw(report({ timesShown: 1, showingsTotal: 2, showings: [showing(), showing()] }))).not.toContain(latest(2, 1));
  });

  it("the empty report: the empty sentence and no card; a frame-less showing the placeholder, a framed one its image", () => {
    const empty = draw(report({ timesShown: 0, onScreenMs: 0, showings: [] }));
    expect(empty).toContain(esc(t(en, "sponsorReport.showings.empty")));
    expect(empty).not.toContain('data-testid="report-showing"');
    const framed = draw(report({ timesShown: 2, showings: [showing({ frameUrl: "https://storage.test/signed/9?sig=x" }), showing()] }));
    expect(framed).toContain('src="https://storage.test/signed/9?sig=x"');
    expect((framed.match(/data-testid="report-frame-missing"/g) ?? []).length).toBe(1);
    // Final review S14 m6: frames load eagerly, so a printed report (the browser prints what has loaded) carries every frame.
    expect(framed).toMatch(/<img[^>]*loading="eager"/);
    expect(framed).not.toMatch(/loading="lazy"/);
    expect(framed, "a signed url never leaves in a Referer").toMatch(/<img[^>]*referrerPolicy="no-referrer"|<img[^>]*referrerpolicy="no-referrer"/i);
  });

  it("a sponsor with no logo gets its initials; one with a logo its image, as stored", () => {
    expect(draw(report())).toContain(">MB<");
    expect(draw(report({ sponsor: { name: "Meridian Bank", logoUrl: "https://cdn.example/mb.png" } }))).toContain('src="https://cdn.example/mb.png"');
  });
});

// Sponsor airtime, plan T6 (D12; owner pick R69, mock `2026-11-30_airtime-t7-showings-picks` section 1 Option A, layout
// only): a phone showing carries its verdict as a text line UNDER the on-screen time; a compositor showing carries none (its
// frame is its proof). The keys and the English words are the plan's own (T6 "Copy"), typed here - never read from the view.
const VERDICT_KEYS = {
  proven: "sponsorReport.showing.verdict.proven",
  unproven: "sponsorReport.showing.verdict.unproven",
  not_in_video: "sponsorReport.showing.verdict.notInVideo",
} as const;
const PLAN_EN = {
  proven: "Proven by a picture of the score graphics",
  unproven: "Not proven",
  not_in_video: "Not in the video \u2014 not counted",
} as const;
const verdictLines = (html: string) => [...html.matchAll(/<p data-testid="report-verdict" data-verdict="([a-z_]+)"[^>]*>(.*?)<\/p>/g)];

describe("the verdict line (T6, D12, R69)", () => {
  it("each phone verdict says the plan's own words under the time, a compositor showing says none (count 4)", () => {
    const verdicts: AiringVerdict[] = ["proven", "unproven", "not_in_video", "compositor"];
    let checked = 0;
    for (const verdict of verdicts) {
      const html = draw(report({ showings: [showing({ verdict })] }));
      const lines = verdictLines(html);
      if (verdict === "compositor") {
        expect(lines, "a compositor showing carries no verdict").toEqual([]);
        for (const key of Object.values(VERDICT_KEYS)) expect(html, key).not.toContain(esc(t(en, key)));
      } else {
        expect(t(en, VERDICT_KEYS[verdict]), `the plan's English for ${verdict}`).toBe(PLAN_EN[verdict]);
        expect(lines.map((m) => m[1]), verdict).toEqual([verdict]);
        expect(lines[0]![2], verdict).toContain(`>${esc(t(en, VERDICT_KEYS[verdict]))}</span>`);
        // R69: a line UNDER the time - after the time in the card, before the day - never on the picture.
        const time = html.indexOf(esc(t(en, "sponsorReport.showing.onScreen", { duration: fmtOnScreen("en", 8_000) })));
        expect(time, "premise: the time is drawn").toBeGreaterThan(0);
        expect(lines[0]!.index!, `${verdict}: under the time`).toBeGreaterThan(time);
        expect(lines[0]!.index!, `${verdict}: above the day`).toBeLessThan(html.indexOf("<time "));
        expect(html.indexOf("report-frame-missing"), `${verdict}: the picture's box comes first`).toBeLessThan(lines[0]!.index!);
      }
      checked++;
    }
    expect(checked).toBe(4);
  });

  it("the line wraps and never truncates: min-w-0 on the line, no truncate, its icon hidden from a reader", () => {
    const html = draw(report({ showings: [showing({ verdict: "not_in_video" })] }));
    const [line] = verdictLines(html);
    expect(line, "premise: the line is drawn").toBeDefined();
    const tag = html.slice(line!.index!, html.indexOf(">", line!.index!) + 1);
    expect(tag).toMatch(/class="[^"]*\bmin-w-0\b/);
    expect(tag).not.toMatch(/\btruncate\b/);
    expect(line![2]).toMatch(/^<svg[^>]*aria-hidden="true"/);
  });

  // THE OPEN STATE: owner ruling R73 (2026-12-02). An open (on-air) showing reads ONLY "Still being counted" until it closes -
  // no verdict line, whatever the view's word is so far - and then its verdict. The sequence, on the same showing: open, then
  // closed. An open compositor showing says none either way.
  it("R73: an OPEN phone showing reads only Still being counted - no verdict line - and the SAME showing once closed says its verdict (3 phone verdicts x 2 states, counted)", () => {
    const open = esc(t(en, "sponsorReport.showing.open"));
    let checked = 0;
    for (const verdict of ["proven", "unproven", "not_in_video"] as const) {
      const id = crypto.randomUUID();
      const onAir = draw(report({ showings: [showing({ airingId: id, verdict, onScreenMs: null })] }));
      expect(onAir, `${verdict} open: still being counted`).toContain(open);
      expect(verdictLines(onAir), `${verdict} open: no verdict line`).toEqual([]);
      for (const key of Object.values(VERDICT_KEYS)) expect(onAir, `${verdict} open: no verdict words (${key})`).not.toContain(esc(t(en, key)));
      expect(shownVerdict({ verdict, onScreenMs: null }), `${verdict} open`).toBeNull();
      const closed = draw(report({ showings: [showing({ airingId: id, verdict, onScreenMs: 8_000 })] }));
      expect(closed, `${verdict} closed: no longer being counted`).not.toContain(open);
      expect(verdictLines(closed).map((m) => m[1]), `${verdict} closed: its verdict`).toEqual([verdict]);
      expect(shownVerdict({ verdict, onScreenMs: 8_000 }), `${verdict} closed`).toBe(verdict);
      checked++;
    }
    expect(checked).toBe(3);
    // A closed showing that credits 0 (not in the video) is closed, not open: it says its verdict.
    expect(shownVerdict({ verdict: "not_in_video", onScreenMs: 0 })).toBe("not_in_video");
    expect(shownVerdict({ verdict: "compositor", onScreenMs: null })).toBeNull();
    expect(verdictLines(draw(report({ showings: [showing({ verdict: "compositor", onScreenMs: null })] })))).toEqual([]);
  });

  it("every locale says each verdict in its own words, never English in another locale (3 x 4, counted)", async () => {
    let checked = 0;
    for (const locale of ["en", "es", "fr", "nl"] as const) {
      const ui = await getDictionary(locale, "ui");
      for (const verdict of ["proven", "unproven", "not_in_video"] as const) {
        const key = VERDICT_KEYS[verdict];
        expect(t(ui, key), `${locale} ${key} exists`).not.toBe(key);
        if (locale !== "en") expect(t(ui, key), `${locale} ${key} is translated`).not.toBe(t(en, key));
        const html = renderToStaticMarkup(<SponsorReportView report={report({ showings: [showing({ verdict })] })} ui={ui} locale={locale} />);
        expect(verdictLines(html)[0]?.[2], `${locale} ${verdict}`).toContain(`>${esc(t(ui, key))}</span>`);
        checked++;
      }
    }
    expect(checked).toBe(12);
  });
});

// T6 review add-ons (after web plan T7). Each pins a decision the T6 card made in one state only, or in words that were not
// true for every writer.
//   I1 a picture's words follow its WRITER: a compositor still is a frame of the broadcast; a phone proof's picture is its
//      score graphics alone (contract capture-sponsor-proof.v1, `image`) - the alt text and the footnote say so.
//   m1 the open owner question, now answered (R73): an open showing says no verdict, a closed one always says its own.
//   m3 a PROVEN showing with no url had a picture (the view proves it by a stored one): its placeholder says it cannot be
//      shown right now, never "no picture" under "Proven by a picture".
// Killers: A1 every alt the broadcast's; A2 the placeholder always "no picture"; A3 (R73) the open rule dropped.
describe("T6 review add-ons: the picture's words follow its writer; the open-showing answer; an unshowable proof", () => {
  const PHONE: AiringVerdict[] = ["proven", "unproven", "not_in_video"];

  it("I1: each writer's picture is named for what it is - a compositor's the broadcast, every phone verdict's the score graphics (4 writers' verdicts, counted)", () => {
    const url = "https://storage.test/signed/x?sig=1";
    const match = matchLabel(en, showing().match);
    const want = (v: AiringVerdict) => t(en, v === "compositor" ? "sponsorReport.frame.alt" : "sponsorReport.frame.altScore", { match });
    expect(want("proven"), "premise: the two words differ").not.toBe(want("compositor"));
    let checked = 0;
    for (const verdict of ["compositor", ...PHONE] as AiringVerdict[]) {
      const html = draw(report({ showings: [showing({ verdict, frameUrl: url })] }));
      expect(html, verdict).toContain(`alt="${esc(want(verdict))}"`);
      expect(reportView.frameKindOf({ verdict }), verdict).toBe(verdict === "compositor" ? "broadcast" : "score");
      checked++;
    }
    expect(checked).toBe(4);
    // The footnote names both kinds of picture, so neither card's picture is misdescribed under it.
    const html = draw(report());
    expect(html).toContain(esc(t(en, "sponsorReport.footnote")));
    expect(t(en, "sponsorReport.footnote")).toMatch(/broadcast/);
    expect(t(en, "sponsorReport.footnote")).toMatch(/score graphics/);
  });

  it("m1 (answered by R73): an open phone showing says no verdict; a closed one always says its own; a compositor never (3 phone verdicts x 2 states, counted)", () => {
    let checked = 0;
    for (const verdict of PHONE) {
      expect(shownVerdict({ verdict, onScreenMs: null }), `open ${verdict}`).toBeNull();
      expect(shownVerdict({ verdict, onScreenMs: 8_000 }), `closed ${verdict}`).toBe(verdict);
      checked++;
    }
    expect(shownVerdict({ verdict: "compositor", onScreenMs: null })).toBeNull();
    expect(shownVerdict({ verdict: "compositor", onScreenMs: 8_000 })).toBeNull();
    expect(checked).toBe(3);
  });

  it("m3: a proven showing whose picture cannot be shown says so; every other showing with no picture says it has none (4 verdicts, counted)", () => {
    const unavailable = t(en, "sponsorReport.frame.unavailable");
    const missing = t(en, "sponsorReport.frame.missing");
    expect(unavailable, "premise: the two lines differ").not.toBe(missing);
    let checked = 0;
    for (const verdict of ["compositor", ...PHONE] as AiringVerdict[]) {
      const html = draw(report({ showings: [showing({ verdict, frameUrl: null })] }));
      expect(html, verdict).toContain('data-testid="report-frame-missing"');
      expect(html, verdict).toContain(esc(verdict === "proven" ? unavailable : missing));
      expect(html, verdict).not.toContain(esc(verdict === "proven" ? missing : unavailable));
      checked++;
    }
    expect(checked).toBe(4);
  });
});

// T7 review m2: the empty report says what each showing will bring, and a showing's picture is the broadcast's frame OR, on a
// phone stream, its score graphics (I1 above) - so the empty line names the picture by its moment, the footnote's own words,
// never by one writer. Every locale draws its own line (counted).
describe("T7 review add-on: the empty report's picture fits both writers", () => {
  it("m2: the empty line says each showing comes with a picture of the moment the card played, drawn in every locale (4, counted)", async () => {
    expect(t(en, "sponsorReport.showings.empty")).toBe(
      "Nothing aired in this period yet. Each showing appears here, with a picture of the moment your card played, once a streamed match puts your card on screen.",
    );
    let checked = 0;
    for (const locale of ["en", "es", "fr", "nl"] as const) {
      const ui = await getDictionary(locale, "ui");
      const html = renderToStaticMarkup(<SponsorReportView report={report({ timesShown: 0, onScreenMs: 0, showings: [] })} ui={ui} locale={locale} />);
      expect(html, locale).toContain(esc(t(ui, "sponsorReport.showings.empty")));
      checked++;
    }
    expect(checked).toBe(4);
  });
});
