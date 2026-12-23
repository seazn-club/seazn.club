// The picture a chat shows for a player's public profile: the night card, with their name and sports. Read by the page's own rules on
// every request and never kept, so a link that is off has no picture either.
//
// The language is in the address (`profileImageHref`), because a chat's robot asks for the picture in none of its own.
import { ImageResponse } from "next/og";
import { initials } from "@/components/ui/entity-logo";
import { LEADING_SPORTS, playedLine } from "@/components/player-profile/profile-words";
import { LOGO_DATA_URI } from "@/lib/app-fallback-assets";
import { clientIp, limiterSubject } from "@/lib/client-ip";
import { HttpError } from "@/lib/errors";
import { DEFAULT_LOCALE, getDictionary, hasLocale, plural, t } from "@/lib/i18n";
import { PROFILE_PICTURE_LIMIT, rateLimit } from "@/lib/rate-limit";
import { OG_SIZE } from "@/server/og/card";
import { POSTER_FONT_BODY, POSTER_FONT_HEADING, posterImageInit } from "@/server/og/match-poster";
import { readPublicPlayerProfile } from "@/server/usecases/player-profile";

export const dynamic = "force-dynamic";

const NOT_KEPT = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" };

/** Of the 1200: a margin of 64 each side, the tile and the gap beside it. */
const NAME_WIDTH = OG_SIZE.width - 2 * 64 - 176 - 40;
/** Barlow Condensed's bold capitals, spaced as the card spaces them, are at most this wide on average, in em. */
const NAME_GLYPH_EM = 0.56;

/** On one line where that is still large; else sized for two lines, or three of a very long one. */
function nameSize(name: string): number {
  const oneLine = NAME_WIDTH / ([...name].length * NAME_GLYPH_EM);
  if (oneLine >= 72) return Math.min(112, Math.floor(oneLine));
  return Math.max(48, Math.min(84, Math.floor(1.7 * oneLine)));
}

export async function GET(req: Request, { params }: { params: Promise<{ slug: string }> }): Promise<Response> {
  try {
    // Before the address is looked at, so a refusal says nothing about it.
    await rateLimit(`profile-picture:${limiterSubject(clientIp(req.headers))}`, PROFILE_PICTURE_LIMIT);
  } catch (err) {
    if (err instanceof HttpError && err.status === 429) return new Response(null, { status: 429, headers: { ...err.headers, ...NOT_KEPT } });
    throw err;
  }
  const asked = new URL(req.url).searchParams.get("lang") ?? "";
  const locale = hasLocale(asked) ? asked : DEFAULT_LOCALE;
  const profile = await readPublicPlayerProfile((await params).slug, locale);
  if (profile === null) return new Response(null, { status: 404, headers: NOT_KEPT });

  const ui = await getDictionary(locale, "ui");
  const others = profile.sports.length - LEADING_SPORTS;
  const sports = [
    ...profile.sports.slice(0, LEADING_SPORTS).map((s) => s.label),
    ...(others > 0 ? [plural(ui, "playerProfile.moreSports", others, locale)] : []),
  ].join(", ");
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between", padding: "52px 64px 48px",
          backgroundColor: "#150b36", backgroundImage: "radial-gradient(circle at 100% 0%, rgba(124,58,237,0.5), rgba(124,58,237,0) 60%)",
          borderBottom: "14px solid #a3e635", color: "#f5f0e8", fontFamily: POSTER_FONT_BODY,
        }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- satori */}
        <img src={LOGO_DATA_URI} alt="" width={214} height={48} />
        <div style={{ display: "flex", alignItems: "center", gap: 40 }}>
          <div
            style={{
              display: "flex", flexShrink: 0, alignItems: "center", justifyContent: "center", width: 176, height: 176, borderRadius: 32,
              background: "#33206f", color: "#a3e635", fontFamily: POSTER_FONT_HEADING, fontWeight: 700, fontSize: 80,
            }}
          >
            {initials(profile.name)}
          </div>
          <div style={{ display: "flex", flexDirection: "column", width: NAME_WIDTH }}>
            <div
              style={{
                display: "flex", fontFamily: POSTER_FONT_HEADING, fontWeight: 700, fontSize: nameSize(profile.name), lineHeight: 1.05,
                textTransform: "uppercase", letterSpacing: "0.02em", wordBreak: "break-word",
              }}
            >
              {profile.name}
            </div>
            <div style={{ display: "flex", marginTop: 14, fontSize: 30, color: "#c9c0e6" }}>
              {playedLine(profile, ui, locale) ?? t(ui, "playerProfile.noResults")}
            </div>
          </div>
        </div>
        <div style={{ display: "flex", fontSize: 32, minHeight: 42 }}>{sports}</div>
      </div>
    ),
    { ...(await posterImageInit(OG_SIZE)), headers: NOT_KEPT },
  );
}
