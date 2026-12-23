"use client";

// The other half of a pair, found by hand: one person is kept, and the organiser searches everybody they could be merged with. A pick is a
// link, so the comparison it opens has an address (`duplicates-panel.tsx` draws it).
//
// The search is the server's, on the page's own address: everybody is reachable, and only as many come back as are listed.
import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { useLocaleOrDefault, useMsg } from "@/components/i18n/dict-provider";
import Link from "@/components/ui/console-link";
import type { DupPerson } from "@/components/v2/duplicates-panel";
import { listBehindParams, mergeHref, type ListBehind } from "@/lib/merge-address";
import { LIST_SEARCH_MAX } from "@/lib/paged-list";
import { recordLine } from "@/lib/person-words";
import { routes } from "@/lib/routes";

export interface MergePick {
  /** What the page and the search on it are called: whose record is kept. */
  title: "persons.page.merge" | "persons.page.mergeOfficial";
  kept: DupPerson;
  /** Their own page, with the list behind it. */
  keptHref: string;
  /** The search in force. */
  q: string;
  found: DupPerson[];
  /** Everybody who matches; `found` is the first of them. */
  total: number;
  /** The one picked: the comparison is open. */
  other: DupPerson | null;
  /** The day somebody said `kept` and `other` are two people, written for the reader. */
  toldApart: string | null;
}

export function MergePicker({ orgSlug, pick, behind }: { orgSlug: string; pick: MergePick; behind: ListBehind }) {
  const msg = useMsg();
  const locale = useLocaleOrDefault();
  const router = useRouter();
  const [searching, startSearch] = useTransition();
  const { kept, keptHref, q, found, total } = pick;
  return (
    <section aria-label={msg(pick.title)} className="space-y-5">
      <div className="card border-l-4 border-l-purple-600 p-4 sm:p-5">
        <p className="text-xs text-slate-500">{msg("persons.dupes.dialog.keepCol")}</p>
        <Link
          href={keptHref}
          data-testid="merge-kept"
          className="inline-flex min-h-11 min-w-11 items-center text-base font-semibold text-slate-900 [overflow-wrap:anywhere] hover:text-purple-700 hover:underline"
        >
          {kept.full_name}
        </Link>
        <p className="text-sm tabular-nums text-slate-500 [overflow-wrap:anywhere]">
          {recordLine(kept, locale, msg) || msg("persons.dupes.value.none")}
        </p>
      </div>

      <div className="card p-4 sm:p-5">
        <form
          role="search"
          aria-busy={searching}
          method="get"
          action={routes.directoryDuplicates(orgSlug)}
          className="flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const typed = String(new FormData(e.currentTarget).get("q") ?? "").trim();
            // A search is not a step to come back to: Back leads to where the person was picked.
            startSearch(() => router.replace(mergeHref(orgSlug, { keep: kept.id, q: typed }, behind), { scroll: false }));
          }}
        >
          {Object.entries({ keep: kept.id, ...listBehindParams(behind) }).map(([name, value]) => (
            <input key={name} type="hidden" name={name} value={value} />
          ))}
          <input
            // The box shows the search in force: a new one from the address starts it again.
            key={q}
            type="search"
            name="q"
            defaultValue={q}
            maxLength={LIST_SEARCH_MAX}
            autoComplete="off"
            enterKeyHint="search"
            aria-label={msg("persons.search")}
            placeholder={msg("persons.search")}
            className="input h-11 min-w-0 grow basis-52"
          />
          <button type="submit" className="btn btn-primary min-h-11">
            {msg("persons.dupes.pick.search")}
          </button>
        </form>

        <p role="status" className="mt-3 text-sm text-slate-600 empty:hidden [overflow-wrap:anywhere]">
          {found.length === 0
            ? msg("persons.dupes.pick.none", { q })
            : total > found.length
              ? msg("persons.dupes.pick.more", { shown: found.length, total: total.toLocaleString(locale) })
              : null}
        </p>
        <ul className="mt-2 divide-y divide-purple-50">
          {found.map((person) => (
            <li key={person.id}>
              <Link
                href={mergeHref(orgSlug, { keep: kept.id, with: person.id, q }, behind)}
                scroll={false}
                data-merge-with={person.id}
                className="flex min-h-11 flex-wrap items-center gap-x-3 rounded-md px-2 py-2 transition hover:bg-purple-50"
              >
                <span className="min-w-0 text-sm font-medium text-slate-900 [overflow-wrap:anywhere]">{person.full_name}</span>
                <span className="text-xs tabular-nums text-slate-500 [overflow-wrap:anywhere]">{recordLine(person, locale, msg)}</span>
              </Link>
            </li>
          ))}
        </ul>
      </div>

      <Link href={mergeHref(orgSlug, {}, behind)} className="inline-flex min-h-11 items-center text-sm font-medium text-purple-700 underline underline-offset-2 hover:text-purple-900">
        {msg("persons.dupes.all")}
      </Link>
    </section>
  );
}
