import { useEffect, useId, useRef, type ReactNode } from "react";
import { X } from "lucide-react";

interface DialogShellProps {
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  /** Tailwind width class for the dialog element (default: max-w-lg). */
  widthClass?: string;
  /**
   * Close when the backdrop is clicked (default: true). Disable for dialogs
   * where an accidental outside click must not resolve a security decision.
   */
  dismissOnBackdrop?: boolean;
}

/**
 * Native <dialog> wrapper following modern HTML dialog practices:
 * - opened via showModal() (top layer, inert background, Esc handled natively)
 * - no role="dialog" / aria-modal (implicit semantics of <dialog>)
 * - returnValue cleared on close so cancel/confirm results never leak
 * - `dialog:modal` and `::backdrop` have overscroll-behavior: contain (tokens.css)
 */
export function DialogShell({
  open,
  title,
  subtitle,
  onClose,
  children,
  footer,
  widthClass = "w-[min(92vw,560px)]",
  dismissOnBackdrop = true,
}: DialogShellProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();
  // Track where the pointer went down so a text-selection drag that ends on
  // the backdrop does not count as a backdrop click.
  const pointerDownOutsideRef = useRef(false);

  const isOutsideDialogRect = (target: HTMLDialogElement, clientX: number, clientY: number) => {
    const rect = target.getBoundingClientRect();
    return (
      clientX < rect.left ||
      clientX > rect.right ||
      clientY < rect.top ||
      clientY > rect.bottom
    );
  };

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      if (typeof dialog.showModal === "function") dialog.showModal();
      else dialog.setAttribute("open", "");
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      className={`${widthClass} bg-surface text-ink border border-line rounded-2xl p-0 m-auto shadow-2xl shadow-black/50`}
      onClose={(e) => {
        // Always reset returnValue so subsequent open/close cycles stay clean.
        (e.currentTarget as HTMLDialogElement).returnValue = "";
        onClose();
      }}
      onPointerDown={(e) => {
        if (e.target !== e.currentTarget) {
          pointerDownOutsideRef.current = false;
          return;
        }
        pointerDownOutsideRef.current = isOutsideDialogRect(
          e.currentTarget,
          e.clientX,
          e.clientY,
        );
      }}
      onPointerUp={(e) => {
        if (e.target !== e.currentTarget) {
          pointerDownOutsideRef.current = false;
          return;
        }
        const startedOutside = pointerDownOutsideRef.current;
        pointerDownOutsideRef.current = false;
        if (!dismissOnBackdrop || !startedOutside) return;
        if (isOutsideDialogRect(e.currentTarget, e.clientX, e.clientY)) {
          e.currentTarget.close();
        }
      }}
    >
      <div className="flex flex-col max-h-[86vh]">
        <header className="flex items-start justify-between gap-4 px-6 py-4 border-b border-line/70 bg-surface shrink-0">
          <div className="min-w-0">
            <h1 id={titleId} className="text-[15px] font-semibold tracking-wide text-ink truncate">
              {title}
            </h1>
            {subtitle ? (
              <p className="text-[12px] text-ink-muted mt-1 leading-relaxed">{subtitle}</p>
            ) : null}
          </div>
          <button
            type="button"
            className="text-ink-muted hover:text-ink hover:bg-elevated p-1.5 -m-1 rounded-[10px] shrink-0 transition-colors"
            aria-label="关闭对话框"
            onClick={() => dialogRef.current?.close()}
          >
            <X size={16} />
          </button>
        </header>
        <div className="dialog-scroll px-6 py-5 text-[13px] leading-relaxed">{children}</div>
        {footer ? (
          <footer className="flex items-center justify-end gap-2.5 px-6 py-4 border-t border-line/70 bg-surface shrink-0">
            {footer}
          </footer>
        ) : null}
      </div>
    </dialog>
  );
}
