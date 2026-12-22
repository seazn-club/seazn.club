// ClientTime / ClientDateRange / Zoned (ESLint L3): the formatted text used to
// be copied into state by a mount effect; it is now derived in render once
// hydration has committed (`useHydrated`). Two halves are owed and both are
// pinned: the SERVER/hydration render stays an empty span (Node ICU and a
// browser spell zones differently, so any text there is a hydration mismatch),
// and the hydrated render shows the time. Expected strings are built straight
// from `Intl` / `lib/format`, never read back from the component.
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { renderIsland } from "@/components/__tests__/_hook-harness";
import { DictProvider } from "@/components/i18n/dict-provider";
import en from "@/dictionaries/en/ui.json";
import es from "@/dictionaries/es/ui.json";
import fr from "@/dictionaries/fr/ui.json";
import nl from "@/dictionaries/nl/ui.json";
import type { Dict } from "@/lib/i18n-constants";
import { fmtDateTime, fmtTime, fmtZoneAbbrev } from "@/lib/format";

// `renderToStaticMarkup` is the server: it never hydrates. `page` below turns this on to draw what a reader sees after it.
const hydrated = vi.hoisted(() => ({ current: false }));
vi.mock("@/lib/use-client-snapshot", async (actual) => {
  const real = await actual<typeof import("@/lib/use-client-snapshot")>();
  return { ...real, useHydrated: () => real.useHydrated() || hydrated.current };
});
import { ClientDateRange, ClientTime, ViewerTzProvider, Zoned } from "../client-time";

const UI = { en, es, fr, nl };
const AT = "2026-08-14T13:30:00Z";
const LATER = "2026-08-16T09:05:00Z";

afterEach(() => {
  vi.restoreAllMocks();
  hydrated.current = false;
});

const hydrate = <P,>(C: (p: P) => React.ReactNode, props: P) =>
  renderIsland(C, props, undefined, { hydrate: true });

describe("ClientTime", () => {
  it("server markup is an empty span — nothing for hydration to disagree with", () => {
    expect(renderToStaticMarkup(<ClientTime value={AT} tz="Europe/London" />)).toBe("<span></span>");
  });

  it("after hydration: the time in the given zone, in the app locale (en default, written en-GB)", () => {
    expect(hydrate(ClientTime, { value: AT, tz: "Europe/London" }).text()).toBe("14:30");
  });

  it("English dates are day-month, never the US order", () => {
    const at = { value: AT, tz: "Europe/London" };
    expect(hydrate(ClientTime, { ...at, mode: "date" as const }).text()).toBe("14 Aug 2026");
    expect(hydrate(ClientTime, { ...at, mode: "datetime" as const }).text()).toBe("14 Aug 2026, 14:30");
  });

  it("a second value re-derives; a value that goes back to null empties (the effect left it stale)", () => {
    const island = hydrate(ClientTime, { value: AT as string | null, tz: "UTC", hourCycle: "h23" as const });
    expect(island.text()).toBe("13:30");
    island.rerender({ value: LATER, tz: "UTC", hourCycle: "h23" as const });
    expect(island.text()).toBe("09:05");
    island.rerender({ value: null, tz: "UTC", hourCycle: "h23" as const });
    expect(island.text()).toBe("");
  });

  it("empty case: no value renders nothing even after hydration", () => {
    expect(hydrate(ClientTime, { value: null }).text()).toBe("");
  });
});

describe("ClientDateRange", () => {
  it("server markup is an empty span", () => {
    expect(renderToStaticMarkup(<ClientDateRange from={AT} to={LATER} tz="UTC" />)).toBe("<span></span>");
  });

  it("after hydration: a compact range; one day collapses to a single date", () => {
    const opts: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", timeZone: "UTC" };
    const a = new Date(AT).toLocaleDateString([], opts);
    const b = new Date(LATER).toLocaleDateString([], opts);
    expect(a).not.toBe(b);
    expect(hydrate(ClientDateRange, { from: AT, to: LATER, tz: "UTC" }).text()).toBe(`${a} – ${b}`);
    expect(hydrate(ClientDateRange, { from: AT, to: null, tz: "UTC" }).text()).toBe(a);
  });
});

describe("Zoned", () => {
  it("server markup is an empty span", () => {
    expect(renderToStaticMarkup(<Zoned value={AT} tz="Asia/Kolkata" showZone />)).toBe(
      "<span></span>",
    );
  });

  it("after hydration: the venue time with its zone, plus the viewer's own time when the zones differ", () => {
    // The viewer's browser is in London; the venue is in India.
    const real = Intl.DateTimeFormat.prototype.resolvedOptions;
    vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockImplementation(function (
      this: Intl.DateTimeFormat,
    ) {
      return { ...real.call(this), timeZone: "Europe/London" };
    });
    const main = `${fmtDateTime("Asia/Kolkata", AT)} ${fmtZoneAbbrev("Asia/Kolkata", AT)}`;
    const local = `${fmtTime("Europe/London", AT)} ${fmtZoneAbbrev("Europe/London", AT)}`;
    const text = hydrate(Zoned, { value: AT, tz: "Asia/Kolkata", showZone: true, you: "subtitle" as const }).text();
    expect(text).toContain(main);
    expect(text).toContain(local);
  });

  it("no subtitle when the viewer is already in the venue's zone", () => {
    const real = Intl.DateTimeFormat.prototype.resolvedOptions;
    vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockImplementation(function (
      this: Intl.DateTimeFormat,
    ) {
      return { ...real.call(this), timeZone: "Asia/Kolkata" };
    });
    const main = fmtDateTime("Asia/Kolkata", AT);
    expect(hydrate(Zoned, { value: AT, tz: "Asia/Kolkata", you: "subtitle" as const }).text()).toBe(main);
  });

  /** Zoned as a page draws it once hydrated: its viewer's zone and its language given. */
  const page = (at: string, venue: string, viewer: string, locale: "en" | "es" | "fr" | "nl" = "en", showZone: true | "differs" = true) => {
    hydrated.current = true;
    const html = renderToStaticMarkup(
      <DictProvider dict={UI[locale] as unknown as Dict} locale={locale}>
        <ViewerTzProvider tz={viewer}>
          <Zoned value={at} tz={venue} showZone={showZone} you="subtitle" />
        </ViewerTzProvider>
      </DictProvider>,
    );
    const second = /<span class="tz-you" aria-label="([^"]*)">([^<]*)<\/span>/.exec(html);
    return { main: html.replace(/<span class="tz-you"[\s\S]*?<\/span>/, "").replace(/<[^>]+>/g, ""), second: second?.[2] ?? null, spoken: second?.[1] ?? null };
  };

  it("writes the date in the page's language, and names the second time in it", () => {
    // 13:30 UTC is 19:00 in Kolkata and 15:30 in Madrid.
    expect(page(AT, "Asia/Kolkata", "Europe/Madrid", "en").main).toBe("14 Aug 2026, 19:00 IST");
    const months = { es: "ago", fr: "août", nl: "aug" } as const;
    const spoken = new Set([page(AT, "Asia/Kolkata", "Europe/Madrid", "en").spoken!.replace(/[\d:].*/, "")]);
    for (const l of ["es", "fr", "nl"] as const) {
      const p = page(AT, "Asia/Kolkata", "Europe/Madrid", l);
      expect(p.main, l).toMatch(new RegExp(`^14 ${months[l]}\\.? 2026,? 19:00 `));
      expect(p.second, l).toMatch(/^15:30 /);
      spoken.add(p.spoken!.replace(/[\d:].*/, ""));
    }
    expect(spoken.size, "four languages, four spoken labels").toBe(4);
    // A page in any language is still blank until it is hydrated: Node and a browser name zones differently.
    hydrated.current = false;
    expect(
      renderToStaticMarkup(
        <DictProvider dict={UI.fr as unknown as Dict} locale="fr">
          <Zoned value={AT} tz="Asia/Kolkata" showZone you="subtitle" />
        </DictProvider>,
      ),
    ).toBe("<span></span>");
  });

  it("no second time where the two zones read the same clock on the same day, whatever they are called", () => {
    const winter = "2026-01-14T20:28:00Z";
    expect([page(winter, "UTC", "Europe/London").main, page(winter, "UTC", "Europe/London").second]).toEqual(["14 Jan 2026, 20:28 UTC", null]);
    // The same two zones in summer are an hour apart.
    expect(page("2026-07-14T20:28:00Z", "UTC", "Europe/London").second).toBe("21:28 BST");
  });

  it('showZone="differs": the zone is named only where the reader\'s own time stands beside it', () => {
    const at = (viewer: string) => page(AT, "Asia/Kolkata", viewer, "en", "differs");
    expect([at("Asia/Kolkata").main, at("Asia/Kolkata").second]).toEqual(["14 Aug 2026, 19:00", null]);
    expect(at("Europe/Madrid").main).toBe("14 Aug 2026, 19:00 IST");
    expect(at("Europe/Madrid").second).toMatch(/^15:30 /);
  });

  it("the second time says its day when that is another day", () => {
    // 19:30 on the 14th in New York is 00:30 on the 15th in London.
    expect(page("2026-08-14T23:30:00Z", "Europe/London", "America/New_York").second).toMatch(/^14 Aug 2026, 19:30 /);
    // Kiritimati and Honolulu read the same clock, a day apart.
    expect(page("2026-08-14T22:00:00Z", "Pacific/Kiritimati", "Pacific/Honolulu").second).toMatch(/^14 Aug 2026, 12:00 /);
  });

  it("empty case: a null value renders nothing", () => {
    expect(hydrate(Zoned, { value: null, tz: "UTC" }).text()).toBe("");
  });
});
