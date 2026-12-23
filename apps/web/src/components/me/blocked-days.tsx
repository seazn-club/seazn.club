"use client";
// "Days you can't do" on /me's Officiating tab: a fact about the person, so a day set here counts for every organisation they
// officiate for. The fields open from their button.
import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";
import { OFF_HEADING, useOfficiatingWords } from "@/components/me/officiating-parts";
import { apiV1 } from "@/lib/client-v1";
import type { MyBlackout } from "@/server/usecases/me-officiating";

export function BlockedDays({
  days,
  change,
}: {
  days: readonly MyBlackout[];
  change: (to: (days: MyBlackout[]) => MyBlackout[]) => void;
}) {
  const { msg, day, dayShort } = useOfficiatingWords();
  const router = useRouter();
  const formId = useId();
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(write: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await write();
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : msg("me.off.failed"));
    } finally {
      setBusy(false);
    }
  }

  const add = () =>
    save(async () => {
      const row = await apiV1<MyBlackout>("/api/v1/me/availability/officiating", {
        method: "POST",
        json: { date, note: note.trim() || null },
      });
      change((all) => [...all.filter((b) => b.date !== row.date), row].sort((x, y) => x.date.localeCompare(y.date)));
      setDate("");
      setNote("");
      setOpen(false);
    });

  const remove = (removed: string) =>
    save(async () => {
      await apiV1(`/api/v1/me/availability/officiating?date=${removed}`, { method: "DELETE" });
      change((all) => all.filter((b) => b.date !== removed));
    });

  return (
    <section data-testid="me-official-blackouts" className="mb-8">
      <h2 className={`mb-2 ${OFF_HEADING}`}>{msg("me.off.blackouts")}</h2>
      <div className="flex flex-wrap gap-2">
        {days.length > 0 && (
          <ul className="contents">
            {days.map((b) => (
              <li
                key={b.date}
                className="flex min-w-0 items-center rounded-lg border border-slate-200 bg-surface pl-3.5 text-sm text-slate-800"
              >
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  <span className="inline-block first-letter:uppercase">{dayShort(b.date)}</span>
                  {b.note && `, ${b.note}`}
                </span>
                <button
                  type="button"
                  aria-label={msg("me.off.remove", { day: day(b.date) })}
                  className="grid h-11 w-11 shrink-0 place-items-center text-slate-500 hover:text-red-600 focus-visible:-outline-offset-2!"
                  disabled={busy}
                  onClick={() => void remove(b.date)}
                >
                  <X aria-hidden className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ul>
        )}
        <button
          type="button"
          data-testid="official-blackout-open"
          aria-expanded={open}
          aria-controls={formId}
          className="btn btn-ghost min-h-11"
          onClick={() => setOpen(!open)}
        >
          {msg("me.off.blackoutAdd")}
        </button>
      </div>
      <div id={formId} hidden={!open} className="card mt-3 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="date"
            data-testid="official-blackout-date"
            // `.input`'s own padding loses to `py-1.5 text-sm` (S13/#422 W11). `min-h-11` survives it.
            className="input min-h-11 w-auto py-1.5 text-sm max-sm:w-full"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            aria-label={msg("me.off.blackoutDate")}
          />
          <input
            className="input min-h-11 min-w-0 grow basis-40 py-1.5 text-sm"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={msg("me.off.blackoutNotePlaceholder")}
            aria-label={msg("me.off.blackoutNotePlaceholder")}
          />
          <button
            type="button"
            data-testid="official-blackout-add"
            className="btn btn-primary min-h-11"
            disabled={busy || !date}
            onClick={() => void add()}
          >
            {msg("me.off.blackoutSave")}
          </button>
        </div>
        <p className="mt-2 text-[13px] text-slate-500">{msg("me.off.blackoutHint")}</p>
      </div>
      {error && (
        <p role="alert" className="mt-2 text-sm text-red-600">
          {error}
        </p>
      )}
    </section>
  );
}
