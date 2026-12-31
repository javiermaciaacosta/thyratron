import { ArrowLeft } from 'lucide-react';

/** Way out of a full-screen panel on a phone. */
export function PhoneBar({ title, onBack }: { title: string; onBack: () => void }) {
  return (
    <div className="hidden h-12 shrink-0 items-center gap-1 border-b border-[var(--border)] bg-[var(--sidebar)] px-1.5 phone:flex">
      <button
        type="button"
        onClick={onBack}
        className="flex h-11 items-center gap-1.5 rounded-lg px-2.5 text-[14px] text-[var(--primary)]"
      >
        <ArrowLeft size={18} /> Volver
      </button>
      <span className="min-w-0 truncate text-[14px] font-medium">{title}</span>
    </div>
  );
}

/** On a touch screen there is no pointer to move away: tapping outside closes the menu. */
export function TapOutside({ onTap }: { onTap: () => void }) {
  return <div aria-hidden="true" className="fixed inset-0 z-20 hidden touch:block" onClick={onTap} />;
}
