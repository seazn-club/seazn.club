"use client";

// What the Players list says about records that may be one person: a bar above it, two words on each of their rows, and otherwise a quiet
// link to the duplicates page, which also holds the pairs told apart and the past merges.
//
// Two reads, and nothing waits for either: the list is there first, and these fill in. The layout asks for the number of pairs (a layout is
// not drawn again for a search or a page turned); the page asks which of its own rows are in one.
import { createContext, startTransition, Suspense, use, useEffect, useState, type ReactNode } from "react";
import { useLocaleOrDefault, useMsg, useMsgPlural } from "@/components/i18n/dict-provider";
import Link from "@/components/ui/console-link";
import { routes } from "@/lib/routes";
import type { WaitingDuplicates } from "@/server/usecases/person-duplicates";

/** Null: it could not be read. */
type Answer = Promise<WaitingDuplicates | null>;

/**
 * The last answer that arrived, or the first one while it is on its way. After a search, a page turned or a player added there is a new one
 * to wait for, and React would keep the old list on screen until it is here, because what waits for it is on screen already.
 */
export function useLastAnswer<T>(answer: Promise<T>): Promise<T> {
  const [last, setLast] = useState(answer);
  useEffect(() => {
    let wanted = true;
    answer.then(
      () => {
        if (wanted) startTransition(() => setLast(answer));
      },
      // It broke off on the way here: the last one stays.
      () => {},
    );
    return () => {
      wanted = false;
    };
  }, [answer]);
  return last;
}

const Waiting = createContext<Answer | null>(null);

export function WaitingDuplicatesProvider({ answer, children }: { answer: Answer; children: ReactNode }) {
  return <Waiting value={useLastAnswer(answer)}>{children}</Waiting>;
}

/** Suspends until the answer is there, so whoever calls it sits in a `Suspense`. */
function useWaiting(): WaitingDuplicates | null {
  const answer = use(Waiting);
  return answer && use(answer);
}

/** How many pairs wait and why, with the way to them. Nothing when none does. */
export function DuplicatesBar({ orgSlug }: { orgSlug: string }) {
  return (
    <Suspense fallback={null}>
      <Bar orgSlug={orgSlug} />
    </Suspense>
  );
}

function Bar({ orgSlug }: { orgSlug: string }) {
  const msg = useMsg();
  const plural = useMsgPlural();
  const locale = useLocaleOrDefault();
  const waiting = useWaiting();
  if (!waiting?.pairs) return null;
  return (
    <div data-testid="players-duplicates-bar" className="flex items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 py-1.5 pl-4 pr-1.5 text-sm text-amber-900">
      <p className="min-w-0">
        <span className="font-semibold">{plural("persons.dupes.notice", waiting.pairs, { count: waiting.pairs.toLocaleString(locale) })}.</span>{" "}
        {msg(waiting.sameDob ? "persons.dupes.why.nameAndDob" : "persons.dupes.evidence.name")}.
      </p>
      <Link href={routes.directoryDuplicates(orgSlug)} data-testid="players-duplicates" className="btn btn-ghost min-h-11 shrink-0">
        {msg("persons.dupes.review")}
      </Link>
    </div>
  );
}

/** The way to the same page while no pair waits, and until that is known. */
export function DuplicatesLink({ orgSlug }: { orgSlug: string }) {
  const msg = useMsg();
  const link = {
    href: routes.directoryDuplicates(orgSlug),
    children: msg("persons.dupes.open"),
    className: "flex min-h-11 w-fit items-center text-sm font-medium text-purple-700 underline underline-offset-2 hover:text-purple-900",
  };
  return (
    <Suspense fallback={<Link {...link} />}>
      <WhenNoneWaits>
        <Link {...link} data-testid="players-duplicates" />
      </WhenNoneWaits>
    </Suspense>
  );
}

const WhenNoneWaits = ({ children }: { children: ReactNode }) => (useWaiting()?.pairs ? null : children);

/** The line under a player's name: their record, and that they may be somebody else on the list. `inPairs`: the players of this page who may. */
export function PlayerRecord({ inPairs, personId, record }: { inPairs: Promise<string[]>; personId: string; record: string }) {
  return (
    <Suspense fallback={record || "—"}>
      <MarkedRecord inPairs={inPairs} personId={personId} record={record} />
    </Suspense>
  );
}

function MarkedRecord({ inPairs, personId, record }: { inPairs: Promise<string[]>; personId: string; record: string }) {
  const msg = useMsg();
  if (!use(inPairs).includes(personId)) return record || "—";
  return (
    <>
      {record && `${record} · `}
      <span data-testid="possible-duplicate" className="font-medium text-amber-700">{msg("persons.dupes.mark")}</span>
    </>
  );
}
