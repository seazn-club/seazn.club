// The share card of one comparison page (og:image + twitter:image of /<lang>/alternative/<tool>), in the page's language: our logo, the page's
// label and its headline, which are the page's own dictionary strings. The other product appears as its name in text, never its logo or
// artwork. The frame is the pilot pages' card (app/og/pilot): the 1200x630 night slab, cream type, lime accent, at a fixed URL for the reason
// given there. Drawn once per page at build time; any other address is a 404.
import { ImageResponse } from "next/og";
import { ALTERNATIVES, alternativeBySlug } from "@/lib/alternatives";
import { LOGO_DATA_URI } from "@/lib/app-fallback-assets";
import { getDictionary, t } from "@/lib/i18n";
import { LOCALES, hasLocale } from "@/lib/i18n-constants";
import { SEAZN_LOGO_NIGHT } from "@/lib/seazn-logo";
import { OG_SIZE } from "@/server/og/card";
import { POSTER_FONT_HEADING, posterImageInit } from "@/server/og/match-poster";

export const dynamic = "force-static";
export const dynamicParams = false;

export function generateStaticParams() {
  return LOCALES.flatMap((lang) => Object.values(ALTERNATIVES).map(({ tool }) => ({ lang, rival: tool })));
}

const NIGHT = "#150b36";
const NIGHT2 = "#1d1145";
const CREAM = "#f5f0e8";
const LIME = "#a3e635";

const LOGO_HEIGHT = 58;

export async function GET(_req: Request, { params }: { params: Promise<{ lang: string; rival: string }> }) {
  const { lang, rival: slug } = await params;
  const alt = alternativeBySlug(slug);
  if (!hasLocale(lang) || !alt) return new Response("not found", { status: 404 });
  const d = await getDictionary(lang, "marketing");
  // A soft hyphen is a line-break hint for a narrow screen. Here the word has room, and the drawing face has no picture for the character.
  const headline = t(d, `alternative.${alt.tool}.h1`).replaceAll("\u00ad", "");
  // `An alternative to Tournify *that scores every point*`: the odd parts are the accent. Each part is its own block, so the accent has a line to itself.
  const parts = headline.split("*").map((text, i) => ({ text: text.trim(), lit: i % 2 === 1 }));

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "56px 72px 52px",
          color: CREAM,
          fontFamily: POSTER_FONT_HEADING,
          backgroundColor: NIGHT,
          backgroundImage: `radial-gradient(720px 420px at 10% -10%, rgba(163,230,53,0.14), transparent 60%), radial-gradient(780px 460px at 90% -10%, rgba(124,58,237,0.30), transparent 62%), linear-gradient(180deg, ${NIGHT2}, ${NIGHT})`,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          {/* eslint-disable-next-line @next/next/no-img-element -- satori */}
          <img src={LOGO_DATA_URI} alt="" width={Math.round((LOGO_HEIGHT * SEAZN_LOGO_NIGHT.width) / SEAZN_LOGO_NIGHT.height)} height={LOGO_HEIGHT} />
          <div style={{ display: "flex", padding: "7px 18px 9px", borderRadius: 6, background: LIME, color: NIGHT, fontWeight: 600, fontSize: 36, lineHeight: 1.1 }}>
            {t(d, `alternative.${alt.tool}.eyebrow`)}
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", fontWeight: 700, fontSize: 108, lineHeight: 0.98, textTransform: "uppercase" }}>
          {parts.map((p, i) =>
            p.text ? (
              <div key={i} style={{ display: "flex", color: p.lit ? LIME : CREAM, textWrap: "balance" }}>
                {p.text}
              </div>
            ) : null,
          )}
        </div>
      </div>
    ),
    await posterImageInit(OG_SIZE),
  );
}
