import { useState } from "react";
import { useApp } from "../stores/app";

export function MenuBar() {
  const { connection, setShowConnect, disconnect, toggleTheme, refreshTables, newQuery, openLog } = useApp();
  const [open, setOpen] = useState<number | null>(null);
  const menus = [
    { label: "File", items: [
      { label: "Connections…", run: () => setShowConnect(true) },
      { label: "New Query", run: () => newQuery(), disabled: !connection },
      { label: "Disconnect", run: disconnect, disabled: !connection },
    ] },
    { label: "View", items: [
      { label: "Operation Log", run: openLog },
      { label: "Refresh Tables", run: refreshTables, disabled: !connection },
      { label: "Toggle Light / Dark Theme", run: toggleTheme },
    ] },
  ];
  return (
    <nav className="relative z-20 flex h-6 items-center gap-0.5 border-b border-border bg-raised px-1 text-[12px]">
      {open !== null && <div className="fixed inset-0" onClick={() => setOpen(null)} />}
      {menus.map((m, i) => (
        <div key={m.label} className="relative">
          <button onClick={() => setOpen(open === i ? null : i)} onMouseEnter={() => open !== null && setOpen(i)} className={`rounded-sm px-2 py-0.5 ${open === i ? "bg-accent text-white" : "hover:bg-border/60"}`}>{m.label}</button>
          {open === i && (
            <div className="absolute left-0 top-full min-w-[210px] border border-border bg-panel py-1 shadow-lg">
              {m.items.map((it) => (
                <button key={it.label} disabled={it.disabled} onClick={() => { setOpen(null); it.run(); }} className="block w-full px-4 py-1 text-left hover:bg-accent hover:text-white">{it.label}</button>
              ))}
            </div>
          )}
        </div>
      ))}
    </nav>
  );
}
