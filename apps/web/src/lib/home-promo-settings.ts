import "server-only";
// The home page promotion's store: one `platform_settings` row, read cache-aside like the sale switches (lib/discount-read.ts).
import { z } from "zod";
import { logStaffAction } from "@/lib/admin";
import { cacheDel, cacheGet, cacheSet } from "@/lib/cache";
import { sql } from "@/lib/db";
import { PROMO_MESSAGE_MAX, PROMO_TAG_MAX, isPromoLink, type HomePromo } from "@/lib/home-promo";
import { LOCALES } from "@/lib/i18n-constants";
import { isoInstant } from "@/lib/iso-instant";

const KEY = "home_promo";
/** A save drops the entry, so it shows at once. A read that raced the save can put the old value back, for this long at most. */
const TTL_SECONDS = 60;

/** Namespaced by DB_SCHEMA and read at call time, for the reasons lib/platform-settings.ts gives (#336). */
const cacheKey = () => `platform:home_promo:v1:${process.env.DB_SCHEMA ?? "seazn_club"}`;

const perLanguage = (what: string, max: number) =>
  z.record(z.enum(LOCALES), z.string().trim().max(max, `A ${what} is ${max} characters at most`));

/** What staff may store. The read goes through it too, so a row edited by hand that does not fit shows no pill. */
export const homePromoSchema: z.ZodType<HomePromo> = z.strictObject({
  on: z.boolean(),
  link: z.string().trim().refine(isPromoLink, "The link must be a path on this site that starts with /, or an https:// address, with no spaces, username or password"),
  endsAt: isoInstant({ error: "The end must be a date and time" }).nullable(),
  tag: perLanguage("tag", PROMO_TAG_MAX),
  message: perLanguage("message", PROMO_MESSAGE_MAX),
});

/** The stored promotion, or null when staff never saved one. Whether it shows now is `homePromoPill`'s to say. */
export async function readHomePromo(): Promise<HomePromo | null> {
  let entry = await cacheGet<{ value?: unknown }>(cacheKey());
  if (!entry) {
    const [row] = await sql<{ value: unknown }[]>`select value from platform_settings where key = ${KEY}`;
    entry = { value: row?.value };
    await cacheSet(cacheKey(), entry, TTL_SECONDS);
  }
  const parsed = homePromoSchema.safeParse(entry.value);
  return parsed.success ? parsed.data : null;
}

/** Staff write. The setting and its staff-log row commit together, so no promotion goes live unrecorded. */
export async function saveHomePromo(promo: HomePromo, actorId: string): Promise<void> {
  await sql.begin(async (tx) => {
    await tx`
      insert into platform_settings (key, value, updated_by)
      values (${KEY}, ${tx.json({ ...promo })}, ${actorId})
      on conflict (key) do update
        set value = excluded.value, updated_at = now(), updated_by = excluded.updated_by`;
    await logStaffAction(actorId, "home_promo_set", "platform", KEY, { ...promo }, tx);
  });
  await cacheDel(cacheKey());
}
