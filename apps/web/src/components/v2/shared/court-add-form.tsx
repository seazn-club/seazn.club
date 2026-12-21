"use client";

// "Add court", inside an opened venue of the court picker (batch Task 14, #98). A name and one button: the court is
// created with the Directory's own request (`createCourt`, court-actions.ts) and its refusals read in the Directory's own
// words (`errorFor` is `venueActionError`). Anything else about a court (tags, opening hours, order) stays in the Directory.
//
// Not a <form>: the picker sits inside the division builder's form, and a form inside a form is invalid markup. Enter in
// the box adds, Escape closes it and nothing else: `preventDefault` is the mark ConfirmDialog reads, so the Auto-schedule
// window around it stays open.
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createCourt, type CreatedCourt } from "@/components/v2/shared/court-actions";

/** The words of the add control, resolved by the caller like every other string of the picker. */
export interface AddCourtCopy {
  /** The opening button and the submit button: "Add court". */
  addLabel: string;
  /** The box's label: "Name of the new court". */
  nameLabel: string;
  /** The hint in the empty box, given how many courts the venue has now: "e.g. Court 4". */
  placeholderFor: (courtCount: number) => string;
  /** The submit button while the request is out. */
  busyLabel: string;
  cancelLabel: string;
  /** The reason a refused add gives (the Directory's wording). */
  errorFor: (err: unknown) => string;
  /** What is said once a court is added: that it is in the list and picked, or (`picked` false) that the plan's limit
   *  of `max` courts left it unpicked. */
  addedNotice: (court: string, picked: boolean, max: number | undefined) => string;
}

export function CourtAddForm({
  orgId,
  venueId,
  courtCount,
  copy,
  onAdded,
  onCancel,
  testId = "court-add-form",
}: {
  orgId: string;
  venueId: string;
  /** How many courts the venue shows now: the hint's number. */
  courtCount: number;
  copy: AddCourtCopy;
  onAdded: (court: CreatedCourt) => void;
  onCancel: () => void;
  testId?: string;
}) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // It opens because someone pressed "Add court": the cursor goes straight to the name.
  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const submit = async () => {
    const trimmed = name.trim();
    if (trimmed === "" || busy) return;
    setBusy(true);
    setError(null);
    try {
      const court = await createCourt(orgId, venueId, trimmed);
      // The page's own venue list learns of the court (board columns, the other pickers on the page); the picker shows it
      // from this answer without waiting for that.
      router.refresh();
      onAdded(court);
    } catch (err) {
      setError(copy.errorFor(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div data-testid={testId} className="space-y-2 rounded-xl border border-purple-200 bg-purple-50/50 p-3">
      <label className="block text-sm font-medium text-slate-800">
        {copy.nameLabel}
        <input
          ref={inputRef}
          data-testid="court-add-name"
          data-focus={`add-name:${venueId}`}
          value={name}
          maxLength={200}
          // Not `disabled`: that would drop the cursor, and a refused name is corrected right here.
          readOnly={busy}
          placeholder={copy.placeholderFor(courtCount)}
          autoComplete="off"
          onChange={(e) => {
            setName(e.target.value);
            setError(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void submit();
            } else if (e.key === "Escape") {
              e.preventDefault();
              onCancel();
            }
          }}
          aria-invalid={error !== null}
          aria-describedby={error !== null ? `${testId}-error` : undefined}
          className="input mt-1 min-h-11 w-full font-normal"
        />
      </label>
      {error !== null && (
        <p id={`${testId}-error`} role="alert" data-testid="court-add-error" className="text-sm text-red-700">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          data-testid="court-add-submit"
          disabled={busy || name.trim() === ""}
          onClick={() => void submit()}
          className="btn btn-primary min-h-11 min-w-11"
        >
          {busy ? copy.busyLabel : copy.addLabel}
        </button>
        <button
          type="button"
          data-testid="court-add-cancel"
          disabled={busy}
          onClick={onCancel}
          className="btn btn-ghost min-h-11 min-w-11"
        >
          {copy.cancelLabel}
        </button>
      </div>
    </div>
  );
}
