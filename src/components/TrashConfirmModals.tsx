import { AlertTriangle, Copy, Edit3, RotateCcw, Trash2, X } from 'lucide-react';

interface ConfirmDeleteModalProps {
  open: boolean;
  itemLabel: string;
  itemTitle: string;
  permanent?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDeleteModal({
  open,
  itemLabel,
  itemTitle,
  permanent = false,
  busy = false,
  onConfirm,
  onCancel,
}: ConfirmDeleteModalProps) {
  if (!open) return null;
  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-4 backdrop-blur-xs animate-modal-fade"
      onClick={onCancel}
    >
      <div
        className="w-full max-w-sm rounded-2xl border border-amber-300/70 bg-white shadow-2xl overflow-hidden animate-modal-pop"
        onClick={(e) => e.stopPropagation()}
      >
        <div className={`px-5 py-4 flex items-center justify-between gap-2 border-b ${permanent ? 'bg-rose-50 border-rose-200' : 'bg-amber-50 border-amber-200'}`}>
          <div className="flex items-center gap-2 font-bold text-sm text-slate-900">
            {permanent ? (
              <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0" />
            ) : (
              <Trash2 className="h-4 w-4 text-amber-700 shrink-0" />
            )}
            <span>{permanent ? `Permanent Delete ${itemLabel}?` : 'Confirm?'}</span>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <p className="text-sm text-slate-700 leading-relaxed">
            {permanent ? (
              <>
                Permanently delete <strong className="text-slate-900">&ldquo;{itemTitle}&rdquo;</strong>? This cannot be undone.
              </>
            ) : (
              <>
                Move <strong className="text-slate-900">&ldquo;{itemTitle}&rdquo;</strong> to the <strong>Deleted</strong> bin? You can restore or permanently delete it later.
              </>
            )}
          </p>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={onCancel}
              className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={onConfirm}
              className={`rounded-xl px-4 py-2 text-xs font-bold text-white disabled:opacity-50 cursor-pointer ${
                permanent ? 'bg-rose-600 hover:bg-rose-700' : 'bg-amber-600 hover:bg-amber-700'
              }`}
            >
              {busy ? 'Deleting...' : permanent ? 'Permanent Delete' : 'Confirm Delete'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

interface RestoreChoiceModalProps {
  open: boolean;
  itemLabel: string;
  itemTitle: string;
  busy?: boolean;
  onEditRestore: () => void;
  onSameRestore: () => void;
  onCopyRestore: () => void;
  onCancel: () => void;
}

export function RestoreChoiceModal({
  open,
  itemLabel,
  itemTitle,
  busy = false,
  onEditRestore,
  onSameRestore,
  onCopyRestore,
  onCancel,
}: RestoreChoiceModalProps) {
  if (!open) return null;
  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-4 backdrop-blur-xs animate-modal-fade"
      onClick={onCancel}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-amber-300/70 bg-white shadow-2xl overflow-hidden animate-modal-pop"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bg-gradient-to-r from-[#0f1a38] via-[#1a2b57] to-[#132044] px-5 py-4 flex items-center justify-between gap-2 border-b border-amber-400/50 text-amber-100">
          <div className="flex items-center gap-2 font-royal font-bold text-base">
            <RotateCcw className="h-4 w-4 text-amber-300 shrink-0" />
            <span>Restore {itemLabel}</span>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg p-1 text-amber-200/80 hover:bg-white/10 hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5 space-y-3">
          <p className="text-xs text-slate-600 leading-relaxed">
            How would you like to restore <strong className="text-slate-900">&ldquo;{itemTitle}&rdquo;</strong>?
          </p>

          <button
            type="button"
            disabled={busy}
            onClick={onEditRestore}
            className="w-full text-left rounded-xl border border-indigo-200 bg-indigo-50/60 hover:bg-indigo-100/80 p-3.5 flex items-start gap-3 transition disabled:opacity-50 cursor-pointer"
          >
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-indigo-600 text-white">
              <Edit3 className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-bold text-slate-900">Edit &amp; Restore</div>
              <div className="text-xs text-slate-600">Edit chesi restore cheyandi (change title, dates, details first).</div>
            </div>
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={onSameRestore}
            className="w-full text-left rounded-xl border border-emerald-200 bg-emerald-50/60 hover:bg-emerald-100/80 p-3.5 flex items-start gap-3 transition disabled:opacity-50 cursor-pointer"
          >
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-600 text-white">
              <RotateCcw className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-bold text-slate-900">Same Restore</div>
              <div className="text-xs text-slate-600">As it is ide {itemLabel.toLowerCase()} ni ventane restore cheyandi.</div>
            </div>
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={onCopyRestore}
            className="w-full text-left rounded-xl border border-amber-200 bg-amber-50/60 hover:bg-amber-100/80 p-3.5 flex items-start gap-3 transition disabled:opacity-50 cursor-pointer"
          >
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-amber-600 text-white">
              <Copy className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-bold text-slate-900">Copy Restore</div>
              <div className="text-xs text-slate-600">Kotha copy create chesi restore cheyandi (original Deleted lo safe ga untundi).</div>
            </div>
          </button>

          <div className="flex justify-end pt-1">
            <button
              type="button"
              disabled={busy}
              onClick={onCancel}
              className="rounded-xl border border-slate-300 bg-white px-4 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
