import type { ReactNode } from "react";
import { X } from "lucide-react";

export const btn = "rounded-sm border border-border bg-raised px-3 py-1.5 hover:bg-border/60";
export const btnPrimary = "rounded-sm bg-accent px-3 py-1.5 text-white";
export const btnDanger = "rounded-sm bg-danger px-3 py-1.5 text-white";

export function Modal({ title, onClose, width = 520, children, footer }: { title: string; onClose: () => void; width?: number; children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="fixed inset-0 z-40 grid place-items-center bg-black/50">
      <div role="dialog" aria-label={title} className="flex max-h-[88vh] flex-col border border-border bg-panel shadow-xl" style={{ width }}>
        <div className="flex items-center justify-between border-b border-border bg-raised px-3 py-1.5 font-medium">
          {title}
          <button onClick={onClose} aria-label="Close dialog" className="rounded-sm p-0.5 hover:bg-border"><X size={14} /></button>
        </div>
        <div className="min-h-0 flex-1 space-y-3 overflow-auto p-4">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-border p-2">{footer}</div>}
      </div>
    </div>
  );
}
