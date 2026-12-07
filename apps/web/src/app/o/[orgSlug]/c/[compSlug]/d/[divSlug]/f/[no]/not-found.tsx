// A match number the division has no match for. Mostly a screen that was open on a match when its round was undone (a mexicano), and has just read itself
// again (players-changed-gate.tsx): the answer says what happened to it, where Next's own page says only "404". It takes no props and reads no match, so a
// stranger gets the same words as for a number that never was. A member goes on by the breadcrumb above it; an official has only their own matches.
import Link from "next/link";
import { getDictionary, t } from "@/lib/i18n";
import { resolveLocale } from "@/lib/resolve-locale";

export default async function MatchNotFound() {
  const ui = await getDictionary(await resolveLocale(), "ui");
  return (
    <main className="mx-auto max-w-5xl px-4 py-8" data-testid="match-not-found">
      <section className="card border-dashed p-5 max-md:p-3">
        <h1 className="text-lg font-semibold tracking-tight text-slate-700 max-md:text-base">{t(ui, "fixture.notFound.title")}</h1>
        <p className="mt-1 text-sm text-slate-600">{t(ui, "fixture.notFound.body")}</p>
        <Link href="/me" className="mt-3 inline-flex min-h-9 items-center text-sm font-medium text-purple-700 underline underline-offset-2">
          {t(ui, "fixture.myMatches")}
        </Link>
      </section>
    </main>
  );
}
