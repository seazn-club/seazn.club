import { describe, expect, it, vi } from "vitest";
import en from "@/dictionaries/en/public.json";
import { t } from "@/lib/i18n-runtime";
import type { Dict } from "@/lib/i18n-constants";
import type { OrgPost } from "@/server/usecases/org-posts";

const ORG = {
  id: "o1",
  name: "Riverside Club",
  slug: "riverside",
  branded: false,
  branding: {},
  logo: null,
  about: null,
  default_locale: "en",
  card_payments: false,
};

const POST: OrgPost = {
  id: "p1",
  orgId: ORG.id,
  competitionId: null,
  divisionId: null,
  kind: "announcement",
  status: "published",
  slug: "spring-update",
  title: "Spring Update",
  bodyMd: "",
  heroImagePath: null,
  autoSource: null,
  publishedAt: "2026-12-01T10:00:00Z",
  createdAt: "2026-12-01T10:00:00Z",
  updatedAt: "2026-12-01T10:00:00Z",
};

const getPublicOrg = vi.fn(async () => ({ org: ORG, competitions: [{ id: "c1" }] }));
const publicPost = vi.fn(async () => POST);

vi.mock("@/server/public-site/data", () => ({
  getPublicOrg: (...a: unknown[]) => getPublicOrg(...(a as [])),
}));
vi.mock("@/server/usecases/org-posts", () => ({
  publicPost: (...a: unknown[]) => publicPost(...(a as [])),
  publicPosts: async () => ({ posts: [], hasMore: false }),
}));
vi.mock("@/lib/posthog-server", () => ({ captureServer: vi.fn(async () => {}) }));
vi.mock("@/lib/prose", () => ({ renderProse: vi.fn(async (h: string) => h) }));

import { generateMetadata as orgMeta } from "../../page";
import { generateMetadata as feedMeta } from "../page";
import { generateMetadata as postMeta } from "../[postSlug]/page";

describe("public org and news metadata", () => {
  it("org page emits canonical, OpenGraph with fallback root image, and Twitter card", async () => {
    const m = await orgMeta({ params: Promise.resolve({ orgSlug: "riverside" }) });
    const desc = t(en as Dict, "org.competitionsBy", { org: "Riverside Club" });
    expect(m.alternates?.canonical).toBe("/live/riverside");
    expect(m.openGraph).toEqual({
      type: "website",
      siteName: "Seazn Sports",
      title: "Riverside Club",
      description: desc,
      url: "/live/riverside",
      images: [{ url: "/opengraph-image", width: 1200, height: 630, type: "image/png", alt: "Riverside Club" }],
    });
    expect(m.twitter).toEqual({
      card: "summary_large_image",
      title: "Riverside Club",
      description: desc,
    });
  });

  it("news feed emits canonical, OpenGraph with fallback root image, and Twitter card", async () => {
    const m = await feedMeta({
      params: Promise.resolve({ orgSlug: "riverside" }),
      searchParams: Promise.resolve({}),
    });
    const title = `${t(en as Dict, "news.title")} · Riverside Club`;
    const desc = t(en as Dict, "news.feedIntro", { org: "Riverside Club" });
    expect(m.alternates?.canonical).toBe("/live/riverside/news");
    expect(m.openGraph).toMatchObject({
      type: "website",
      siteName: "Seazn Sports",
      title,
      description: desc,
      url: "/live/riverside/news",
      images: [{ url: "/opengraph-image", width: 1200, height: 630, type: "image/png", alt: title }],
    });
    expect(m.twitter).toEqual({ card: "summary_large_image", title, description: desc });
  });

  it("news post emits canonical, article OpenGraph with publishedTime and no image override, and Twitter card", async () => {
    const m = await postMeta({
      params: Promise.resolve({ orgSlug: "riverside", postSlug: "spring-update" }),
    });
    expect(m.alternates?.canonical).toBe("/live/riverside/news/spring-update");
    expect(m.openGraph).toEqual({
      type: "article",
      siteName: "Seazn Sports",
      title: "Spring Update · Riverside Club",
      description: m.description,
      url: "/live/riverside/news/spring-update",
      publishedTime: "2026-12-01T10:00:00Z",
    });
    expect("images" in (m.openGraph as object)).toBe(false);
    expect(m.twitter).toEqual({
      card: "summary_large_image",
      title: "Spring Update · Riverside Club",
      description: m.description,
    });
  });
});
