"use client";

// "Merge with another player" on a player's page: pick the other record, then the merge dialog the Players list opens, with this player as
// the one kept until the organiser swaps them.
//
// The one place that offers it here. When the duplicates review has its own address, this whole component becomes a link to
// `routes.directoryDuplicates(orgSlug, { keep: person.id })`.
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { apiV1 } from "@/lib/client-v1";
import { useMsg } from "@/components/i18n/dict-provider";
import { Modal } from "@/components/modal";
import { MergeConfirmDialog, type DupPerson } from "@/components/v2/duplicates-panel";
import { playerHref, type PlayersQuery } from "@/lib/players-list";

/** Everybody the organisation has on record, a hundred at a time. */
async function everyone(): Promise<DupPerson[]> {
  const all: DupPerson[] = [];
  let cursor: string | null = null;
  do {
    const url: string = `/api/v1/persons?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
    const page: { items: DupPerson[]; nextCursor: string | null } = await apiV1(url);
    all.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor);
  return all;
}

export function MergeWithAnother({ orgSlug, person, query }: { orgSlug: string; person: DupPerson; query: PlayersQuery }) {
  const msg = useMsg();
  const router = useRouter();
  const trigger = useRef<HTMLButtonElement>(null);
  const [step, setStep] = useState<"closed" | "pick" | DupPerson>("closed");
  const [people, setPeople] = useState<DupPerson[] | "loading" | "failed">("loading");
  const [search, setSearch] = useState("");

  async function open() {
    // The first word of the name: a duplicate is usually the same first name with the rest spelled another way.
    setSearch(person.full_name.trim().split(/\s+/)[0] ?? "");
    setPeople("loading");
    setStep("pick");
    try {
      setPeople(await everyone());
    } catch {
      setPeople("failed");
    }
  }
  /** The dialog that opened from a pick has no opener left on the page to give the focus back to. */
  const close = () => {
    setStep("closed");
    trigger.current?.focus();
  };

  const wanted = search.trim().toLowerCase();
  const found = Array.isArray(people)
    ? people.filter((p) => p.id !== person.id && [p.full_name, p.external_ref ?? ""].some((text) => text.toLowerCase().includes(wanted)))
    : [];

  return (
    <>
      <button ref={trigger} type="button" onClick={open} className="btn btn-ghost min-h-11">
        {msg("persons.page.merge")}
      </button>
      {step === "pick" && (
        <Modal title={msg("persons.page.merge")} closeLabel={msg("persons.page.close")} closeSize="lg" onClose={close}>
          <p>{msg("persons.page.mergePick")}</p>
          <input
            type="search"
            autoFocus
            aria-label={msg("persons.search")}
            placeholder={msg("persons.search")}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="input mt-3 min-h-11"
          />
          <div role="status" className="mt-3">
            {people === "loading" && msg("persons.page.mergeLoading")}
            {people === "failed" && msg("persons.page.mergeFailed")}
            {Array.isArray(people) && found.length === 0 && msg("persons.noMatch.search", { q: search.trim() })}
          </div>
          <ul className="divide-y divide-purple-100">
            {found.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  data-merge-with={p.id}
                  onClick={() => setStep(p)}
                  className="flex min-h-11 w-full flex-wrap items-baseline gap-x-2 rounded-md px-2 py-2.5 text-left transition hover:bg-purple-50"
                >
                  <span className="min-w-0 text-sm font-medium text-slate-900 [overflow-wrap:anywhere]">{p.full_name}</span>{" "}
                  <span className="text-xs text-slate-500">{[p.dob, p.external_ref].filter(Boolean).join(", ")}</span>
                </button>
              </li>
            ))}
          </ul>
        </Modal>
      )}
      {typeof step === "object" && (
        <MergeConfirmDialog
          a={person}
          b={step}
          onCancel={close}
          onMerged={(_result, kept) => {
            close();
            // The page follows whoever was kept.
            if (kept.id === person.id) router.refresh();
            else router.replace(playerHref(orgSlug, kept.id, query));
          }}
        />
      )}
    </>
  );
}
