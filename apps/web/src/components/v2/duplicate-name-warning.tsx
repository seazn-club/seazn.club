// The "that name is taken, do it anyway?" question (BUG 6), asked beside the field it is about. Hookless and copy-free:
// the add form and the Name field each word their own question.
export function DuplicateNameWarning({
  question,
  confirmLabel,
  cancelLabel,
  onConfirm,
  onCancel,
  busy = false,
}: {
  question: string;
  confirmLabel: string;
  cancelLabel: string;
  onConfirm: () => unknown;
  onCancel: () => unknown;
  busy?: boolean;
}) {
  return (
    <div
      role="alert"
      data-testid="duplicate-name-warning"
      className="min-w-0 space-y-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2.5 text-sm text-amber-900"
    >
      <p className="break-words">{question}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" data-testid="duplicate-name-confirm" disabled={busy} onClick={() => void onConfirm()} className="btn btn-primary min-h-11 px-3 py-1.5 text-sm">
          {confirmLabel}
        </button>
        <button type="button" data-testid="duplicate-name-cancel" onClick={() => void onCancel()} className="btn btn-ghost min-h-11 px-3 py-1.5 text-sm">
          {cancelLabel}
        </button>
      </div>
    </div>
  );
}
