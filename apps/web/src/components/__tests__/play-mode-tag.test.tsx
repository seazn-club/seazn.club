// The Online / Over the board tag. The words are the accessible name in every state, so `compact` may hide them from sight on
// a phone but must never drop them; the icon is decoration and says nothing to a screen reader.
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { LOCALES } from "@/lib/i18n-constants";
import type { PlayMode } from "@/lib/play-mode";
import { PlayModeTag } from "../play-mode-tag";
import enUi from "@/dictionaries/en/ui.json";
import esUi from "@/dictionaries/es/ui.json";
import frUi from "@/dictionaries/fr/ui.json";
import nlUi from "@/dictionaries/nl/ui.json";
import enPublic from "@/dictionaries/en/public.json";
import esPublic from "@/dictionaries/es/public.json";
import frPublic from "@/dictionaries/fr/public.json";
import nlPublic from "@/dictionaries/nl/public.json";

const MODES: { mode: PlayMode; label: string }[] = [
  { mode: "online", label: "Online" },
  { mode: "over_the_board", label: "Over the board" },
];
/** What a reader is told: the markup with the tags taken out. */
const text = (html: string) => html.replace(/<[^>]*>/g, "");

describe("PlayModeTag", () => {
  it.each(MODES)("$mode: the label, the mode and a hidden icon", ({ mode, label }) => {
    const html = renderToStaticMarkup(<PlayModeTag mode={mode} label={label} />);
    expect(html).toMatch(/^<span[^>]* data-testid="play-mode-tag"/);
    expect(html).toContain(`data-mode="${mode}"`);
    expect(text(html)).toBe(label);
    expect(html.match(/<svg/g)).toHaveLength(1);
    expect(html).toMatch(/<svg[^>]* aria-hidden="true"/);
    expect(html).not.toContain("sr-only");
  });

  it("online draws a screen, over the board a map pin", () => {
    const icon = (mode: PlayMode) => /<svg[^>]*>/.exec(renderToStaticMarkup(<PlayModeTag mode={mode} label="x" />))![0];
    expect(icon("online")).toContain("lucide-monitor");
    expect(icon("over_the_board")).toContain("lucide-map-pin");
  });

  it.each(MODES)("$mode: compact keeps the words for a screen reader and hides them from sight on a phone", ({ mode, label }) => {
    const html = renderToStaticMarkup(<PlayModeTag mode={mode} label={label} compact />);
    expect(text(html)).toBe(label);
    expect(html).toContain(`<span class="max-md:sr-only">${label}</span>`);
  });

  it("the id is on the element that holds the words, so aria-describedby reads them", () => {
    const html = renderToStaticMarkup(<PlayModeTag mode="online" label="Online" id="mode-1" compact />);
    expect(html).toMatch(/^<span[^>]* id="mode-1"/);
    expect(text(html)).toBe("Online");
  });
});

describe("the tag's words", () => {
  // en from the approved spec; es, fr and nl from the words `divset.onlinePlay.off` and `.label` already use.
  const WORDS: Record<(typeof LOCALES)[number], [online: string, overTheBoard: string]> = {
    en: ["Online", "Over the board"],
    es: ["En línea", "Presencial"],
    fr: ["En ligne", "Sur place"],
    nl: ["Online", "Over the board"],
  };
  const DICTS = {
    en: [enUi, enPublic],
    es: [esUi, esPublic],
    fr: [frUi, frPublic],
    nl: [nlUi, nlPublic],
  };

  it.each(LOCALES)("%s: organiser and public pages say the same words", (locale) => {
    const [online, overTheBoard] = WORDS[locale];
    expect(DICTS[locale]).toHaveLength(2);
    for (const dict of DICTS[locale]) {
      expect(dict["playMode.online"]).toBe(online);
      expect(dict["playMode.overTheBoard"]).toBe(overTheBoard);
    }
  });
});
