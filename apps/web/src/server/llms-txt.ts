import "server-only";
// /llms.txt's body (llmstxt.org): an H1, a one-line summary in a blockquote, then H2 sections of
// "- [title](absolute url): description". It lists the marketing/product/sport pages, the help centre and the blog,
// built from the same loaders and the same words their pages use, so a new page, article or post appears here with no
// edit. What it may list is what app/sitemap.ts lists under /en, /help and /blog: app/llms.txt/__tests__/route.test.ts
// holds the two equal, and fails on any other page. Organiser, competition, player, token and app pages are never
// listed, and nothing here reads the database.
import enMarketing from "@/dictionaries/en/marketing.json";
import { FORMAT_FAMILIES } from "@/config/format-gallery";
import { AFFILIATE_TERMS } from "@/lib/affiliate-terms";
import { blogUrl } from "@/lib/blog";
import { BLOG_INDEX_DESCRIPTION, BLOG_SITE_TITLE } from "@/lib/blog-seo";
import { CONTACT_PATH } from "@/lib/contact";
import { familyDescription, FORMAT_GALLERY_DESCRIPTION, FORMAT_GALLERY_TITLE, HELP_DESCRIPTION } from "@/lib/help-seo";
import { SPORT_PAGES, sportKeyOf } from "@/lib/marketing/sport-pages";
import { COMPARE_SPREADSHEETS_PATH, FOR_INDEX_PATH, ROLE_PAGES, roleKeyOf } from "@/lib/marketing/part4-pages";
import { TOOL_PAGES, toolKeyOf } from "@/lib/marketing/tool-pages";
import { ALTERNATIVES, alternativePath } from "@/lib/alternatives";
import { livePilotSlugs, pilotBySlug } from "@/lib/pilot";
import { revshareEnabled } from "@/lib/revshare-shared";
import { allBlogPosts } from "@/server/blog-content";
import { allHelpArticles, HELP_SECTIONS, helpSectionLabel, type HelpArticle } from "@/server/help-content";

const SUMMARY =
  "Seazn Sports runs tournaments and leagues across cricket, badminton, football, tennis, table tennis, volleyball, hockey, ice hockey, chess and carrom — with online entries, AI scheduling, offline QR scoring, YouTube score overlays and sponsor proof-of-play.";

/**
 * Plain facts an assistant can repeat, straight under the summary (llmstxt.org allows free text before the first H2).
 * Each line is true of the product today and names no price or plan figure: those change, and /pricing is linked instead.
 */
const KEY_FACTS = [
  "What it is: web software for running sports tournaments and leagues, for clubs, schools and independent organisers. The site moved from seazn.club to seaznsports.com in December 2026; both names mean the same product.",
  "Sports with their own scoring: cricket, badminton, football, tennis, table tennis, volleyball, field hockey, ice hockey, chess and carrom. Each follows the standard rules of its sport, for example net run rate and super overs in cricket, service courts in badminton, penalty times in ice hockey.",
  "Formats: league (round robin), groups then knockout, knockout with a plate and a third-place match, double elimination, Swiss, Americano, Page playoff, challenge ladder and box league.",
  "Scoring: from any phone's browser. The organiser hands a match to a volunteer with a QR code or a link, and the volunteer needs no account. The Seazn Sports Mobile App (Android) also scores, and keeps scoring without a signal.",
  "Following an event: players, parents and fans open a public web page with live scores, fixtures, results and tables. There is nothing to install and no account.",
  "Scheduling: every match gets a court, pitch or table and a time, clashes are refused, and officials can be assigned from a pool.",
  "Registration: online entries with card payments through Stripe, a waiting list and refunds. An organisation is paid in one of USD, EUR, GBP or INR.",
  "Streaming: an Android phone streams a match to the organiser's own YouTube channel with the live score on the picture.",
  "Online chess: tournaments played on Lichess, with pairings, results and standings kept by Seazn Sports.",
  "Languages: English, French, Spanish and Dutch.",
  "Plans: a free plan, a Pro subscription and a one-off Event Pass. Limits are counted per division. Current prices are on the pricing page.",
  "Not offered: an iPhone app (an iPhone scores in the browser), an app for spectators, betting or predictions.",
];

interface Entry {
  title: string;
  /** A path on this site, from its leading slash. */
  path: string;
  description: string;
}

const dict = enMarketing as Record<string, string>;

const mkt = (key: string): string => dict[key] ?? "";

function productEntries(): Entry[] {
  const pages: [string, string, string][] = [
    ["/en", "home.meta.title", "home.meta.description"],
    ["/en/start", "start.meta.title", "start.meta.description"],
    ["/en/play", "quickMatch.meta.title", "quickMatch.meta.description"],
    ["/en/pricing", "pricing.meta.title", "pricing.meta.description"],
    ["/en/live", "live.meta.title", "live.meta.description"],
    ["/en/product/format", "product.format.meta.title", "product.format.meta.description"],
    ["/en/product/scheduling", "product.scheduling.meta.title", "product.scheduling.meta.description"],
    ["/en/product/registration", "product.registration.meta.title", "product.registration.meta.description"],
    ["/en/product/match-day", "product.matchday.meta.title", "product.matchday.meta.description"],
    ["/en/product/remote-scoring", "product.remote.meta.title", "product.remote.meta.description"],
    ["/en/product/streaming", "product.streaming.meta.title", "product.streaming.meta.description"],
    ["/en/product/sponsoring", "product.sponsoring.meta.title", "product.sponsoring.meta.description"],
    ["/en/sports", "product.sports.meta.title", "product.sports.meta.description"],
    ["/en/tools", "tool.index.meta.title", "tool.index.meta.description"],
    ["/en/pilot", "pilot.index.meta.title", "pilot.index.meta.description"],
    ...livePilotSlugs().map((slug): [string, string, string] => {
      const key = pilotBySlug(slug)!.key;
      return [`/en/pilot/${slug}`, `pilot.${key}.meta.title`, `pilot.${key}.meta.description`];
    }),
    [`/en${CONTACT_PATH}`, "contact.meta.title", "contact.meta.description"],
  ];
  const out = pages.map(([path, titleKey, descKey]) => ({ path, title: mkt(titleKey), description: mkt(descKey) }));
  if (revshareEnabled()) {
    out.push({
      path: "/en/affiliates",
      title: mkt("affiliates.meta.title"),
      description: mkt("affiliates.meta.description")
        .replace("{percent}", String(AFFILIATE_TERMS.percent))
        .replace("{years}", String(AFFILIATE_TERMS.years)),
    });
  }
  return out;
}

function sportEntries(): Entry[] {
  return SPORT_PAGES.map((slug) => {
    const key = sportKeyOf(slug);
    return {
      path: `/en/sports/${slug}`,
      title: mkt(`sport.${key}.meta.title`),
      description: mkt(`sport.${key}.meta.description`),
    };
  });
}

function toolEntries(): Entry[] {
  return TOOL_PAGES.map((slug) => {
    const key = toolKeyOf(slug);
    return {
      path: `/en/tools/${slug}`,
      title: mkt(`tool.${key}.meta.title`),
      description: mkt(`tool.${key}.meta.description`),
    };
  });
}

function roleEntries(): Entry[] {
  return [
    {
      path: `/en${FOR_INDEX_PATH}`,
      title: mkt("for.index.meta.title"),
      description: mkt("for.index.meta.description"),
    },
    ...ROLE_PAGES.map((slug) => {
      const key = roleKeyOf(slug);
      return {
        path: `/en${FOR_INDEX_PATH}/${slug}`,
        title: mkt(`for.${key}.meta.title`),
        description: mkt(`for.${key}.meta.description`),
      };
    }),
    {
      path: `/en${COMPARE_SPREADSHEETS_PATH}`,
      title: mkt("compare.spreadsheets.meta.title"),
      description: mkt("compare.spreadsheets.meta.description"),
    },
    ...Object.values(ALTERNATIVES).map(({ tool }) => ({
      path: `/en${alternativePath(tool)}`,
      title: mkt(`alternative.${tool}.meta.title`),
      description: mkt(`alternative.${tool}.meta.description`),
    })),
  ];
}

/** One line per page: a title's brackets are escaped, and no value may break the line. */
function line(origin: string, e: Entry): string {
  const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
  const link = `- [${oneLine(e.title).replace(/[\\[\]]/g, "\\$&")}](${origin}${e.path})`;
  return e.description ? `${link}: ${oneLine(e.description)}` : link;
}

/** The help articles by section, in HELP_SECTIONS' order and each section's own page order. Grouped from the articles
 *  themselves, so a folder HELP_SECTIONS does not name yet is listed last and never dropped. */
function helpSections(): { heading: string; entries: Entry[] }[] {
  const articles = [...allHelpArticles().values()];
  const keys = new Set([...HELP_SECTIONS.map((s) => s.key), ...articles.map((a) => a.section)]);
  const order = (a: HelpArticle, b: HelpArticle) => a.order - b.order || a.title.localeCompare(b.title);
  return [...keys].map((key) => ({
    heading: `Help: ${helpSectionLabel(key)}`,
    entries: articles
      .filter((a) => a.section === key)
      .sort(order)
      .map((a) => ({ title: a.seoTitle ?? a.title, path: `/help/${a.slug}`, description: a.description })),
  }));
}

export function llmsTxt(origin: string): string {
  const sections: { heading: string; entries: Entry[] }[] = [
    { heading: "Product & pricing", entries: productEntries() },
    { heading: "Sports", entries: sportEntries() },
    { heading: "Free tournament tools", entries: toolEntries() },
    { heading: "Organiser roles & comparisons", entries: roleEntries() },
    { heading: "Help centre", entries: [{ title: "Help centre", path: "/help", description: HELP_DESCRIPTION }] },
    ...helpSections(),
    {
      heading: "Format guides",
      entries: [
        { title: FORMAT_GALLERY_TITLE, path: "/help/formats", description: FORMAT_GALLERY_DESCRIPTION },
        ...FORMAT_FAMILIES.map((f) => ({ title: f.title, path: `/help/formats/${f.slug}`, description: familyDescription(f) })),
      ],
    },
    {
      heading: "Blog",
      entries: [
        { title: BLOG_SITE_TITLE, path: "/blog", description: BLOG_INDEX_DESCRIPTION },
        ...allBlogPosts().map((p) => ({ title: p.title, path: blogUrl(p.slug), description: p.description })),
      ],
    },
  ];
  const blocks = sections
    .filter((s) => s.entries.length > 0)
    .map((s) => [`## ${s.heading}`, "", ...s.entries.map((e) => line(origin, e))].join("\n"));
  const facts = ["Key facts:", "", ...KEY_FACTS.map((f) => `- ${f}`)].join("\n");
  return `${["# Seazn Sports", `> ${SUMMARY}`, facts, ...blocks].join("\n\n")}\n`;
}
