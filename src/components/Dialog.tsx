import { useEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';

/** Native <dialog> modal (top layer, Esc + light dismiss, focus return) per Modern Web Guidance. */
export function Dialog({
  open,
  onClose,
  title,
  children,
  width,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  width?: number;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      className="agy-dialog"
      style={width ? { maxWidth: width } : undefined}
      aria-labelledby="agy-dialog-title"
      onClose={onClose}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
    >
      <div className="flex max-h-[88vh] flex-col phone:h-full phone:max-h-none">
        <div className="flex items-center justify-between border-b border-[var(--border)] px-5 py-3 phone:py-1.5 phone:pl-4 phone:pr-1.5">
          <h1 id="agy-dialog-title" className="text-[15px] font-semibold">
            {title}
          </h1>
          <button
            type="button"
            aria-label="Cerrar"
            className="rounded-md p-1 phone:p-3 text-[var(--muted-foreground)] hover:bg-[var(--muted)]"
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </div>
        <div className="agy-scroll min-h-0 flex-1 overflow-y-auto p-5 phone:p-4">{children}</div>
      </div>
    </dialog>
  );
}
