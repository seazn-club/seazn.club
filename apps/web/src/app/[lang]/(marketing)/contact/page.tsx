import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DictProvider } from "@/components/i18n/dict-provider";
import { MarketingShell } from "@/components/marketing/marketing-shell";
import { ContactForm, type ContactPrefill } from "@/components/marketing/contact-form";
import { pickActiveOrg } from "@/lib/active-org";
import { getActiveOrgId, getCurrentUser, getUserOrgs } from "@/lib/auth";
import { CONTACT_PATH, parseContactTopic } from "@/lib/contact";
import { getDictionary, t } from "@/lib/i18n";
import { hasLocale } from "@/lib/i18n-constants";
import { marketingMeta } from "@/lib/seo-meta";
import { log } from "@/server/logger";

// Per request: `?topic=` preselects a card, and a signed-in visitor's details prefill the form.
export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ lang: string }> }): Promise<Metadata> {
  const { lang } = await params;
  if (!hasLocale(lang)) return {};
  const dict = await getDictionary(lang, "marketing");
  return marketingMeta({
    lang,
    path: CONTACT_PATH,
    title: t(dict, "contact.meta.title"),
    description: t(dict, "contact.meta.description"),
  });
}

/** The signed-in visitor's name, email and active organisation (the cookie's pick checked against their own memberships, the
 *  pricing page's pattern), or null signed out. A read that fails is not a 500: the page renders signed out. */
async function readPrefill(): Promise<ContactPrefill | null> {
  try {
    const user = await getCurrentUser();
    if (!user) return null;
    const active = pickActiveOrg(await getUserOrgs(user.id), { cookieOrgId: await getActiveOrgId() });
    return { name: user.display_name ?? "", email: user.email ?? "", orgName: active?.name ?? "" };
  } catch (err) {
    log.error({ err }, "contact: the session could not be read for the prefill");
    return null;
  }
}

/** Only the contact page's words reach the client. */
const pickContactDict = <V,>(dict: Readonly<Record<string, V>>): Record<string, V> =>
  Object.fromEntries(Object.entries(dict).filter(([k]) => k.startsWith("contact.")));

/** The contact page (owner 2026-11-22): every "Contact us" in the product links here with a topic. */
export default async function ContactPage({
  params,
  searchParams,
}: {
  params: Promise<{ lang: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  const [dict, sp, prefill] = await Promise.all([getDictionary(lang, "marketing"), searchParams, readPrefill()]);
  return (
    <MarketingShell lang={lang}>
      <main>
        <section className="mx-auto max-w-5xl min-w-0 px-4 pb-16 pt-12 sm:pt-16">
          <h1 className="mk-display text-4xl font-bold text-purple-950 sm:text-5xl">{t(dict, "contact.title")}</h1>
          <p className="mt-3 max-w-[56ch] text-lg text-slate-600">{t(dict, "contact.lede")}</p>
          <DictProvider dict={pickContactDict(dict)} locale={lang}>
            <ContactForm initialTopic={parseContactTopic(sp.topic)} prefill={prefill} lang={lang} />
          </DictProvider>
        </section>
      </main>
    </MarketingShell>
  );
}
