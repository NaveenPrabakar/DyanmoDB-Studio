import { useState } from "react";
import { useApp } from "../stores/app";

export function MenuBar() {
  const { connection, setShowConnect, disconnect, toggleTheme, refreshTables, newQuery, openLog } = useApp();
  const [open, setOpen] = useState<number | null>(null);
  const menus = [
    { label: "File", items: [
      { label: "Connections…", run: () => setShowConnect(true) },
      { label: "New Query", run: () => newQuery(), disabled: !connection || connection.engine !== "dynamodb" },
      { label: "Disconnect", run: disconnect, disabled: !connection },
    ] },
    { label: "View", items: [
      { label: "Operation Log", run: openLog },
      { label: "Refresh Tables", run: refreshTables, disabled: !connection || connection.engine !== "dynamodb" },
      { label: "Toggle Light / Dark Theme", run: toggleTheme },
    ] },
  ];
  return (
    <nav aria-label="Application menu" className="relative z-20 flex items-center gap-1 text-[12px]">
      {open !== null && <div className="fixed inset-0" onClick={() => setOpen(null)} />}
      {menus.map((m, i) => (
        <div key={m.label} className="relative">
          <button aria-expanded={open === i} onClick={() => setOpen(open === i ? null : i)} onMouseEnter={() => open !== null && setOpen(i)} className={`rounded px-2 py-1 ${open === i ? "bg-panel text-fg" : "hover:bg-white/10"}`}>{m.label}</button>
          {open === i && <div className="absolute left-0 top-full min-w-[210px] rounded border border-border bg-panel py-1 text-fg shadow-lg">
            {m.items.map((it) => <button key={it.label} disabled={it.disabled} onClick={() => { setOpen(null); void it.run(); }} className="block w-full px-4 py-1 text-left hover:bg-raised">{it.label}</button>)}
          </div>}
        </div>
      ))}
    </nav>
  );
}
