import { Database, History, SquareTerminal, Plug, Unplug, RefreshCw, SunMoon, Lock, Unlock } from "lucide-react";
import { useApp } from "../stores/app";

const Btn = ({ icon: Icon, label, onClick, disabled }: { icon: typeof Plug; label: string; onClick: () => void; disabled?: boolean }) => (
  <button title={label} onClick={onClick} disabled={disabled} className="grid h-7 w-7 place-items-center rounded-sm text-fg/80 hover:bg-border/60 hover:text-fg"><Icon size={16} /></button>
);

export function Toolbar() {
  const { connection, setShowConnect, disconnect, refreshTables, toggleTheme, newQuery, openLog } = useApp();
  return (
    <div className="flex h-9 items-center gap-1 border-b border-border bg-panel px-2">
      <Database size={18} className="mr-1 text-accent" />
      <span className="mr-3 font-semibold">NoSQL Studio</span>
      <Btn icon={Plug} label="Connections" onClick={() => setShowConnect(true)} />
      <Btn icon={Unplug} label="Disconnect" onClick={disconnect} disabled={!connection} />
      <Btn icon={SquareTerminal} label="New PartiQL query" onClick={() => newQuery()} disabled={!connection} />
      <Btn icon={History} label="Operation log" onClick={openLog} />
      <Btn icon={RefreshCw} label="Refresh tables" onClick={refreshTables} disabled={!connection} />
      <span className="mx-1 h-5 w-px bg-border" />
      <Btn icon={SunMoon} label="Toggle theme" onClick={toggleTheme} />
      <div className="ml-auto flex items-center gap-2 text-[12px]">
        {connection && (
          <span className={`flex items-center gap-1 rounded-sm px-2 py-0.5 ${connection.environment === "production" || !connection.readOnly ? "bg-danger/15 text-danger" : "bg-ok/15 text-ok"} ${connection.allowSchemaChanges ? "font-semibold ring-1 ring-danger/50" : ""}`}>
            {connection.readOnly ? <Lock size={12} /> : <Unlock size={12} />}{connection.environment === "production" ? "PRODUCTION · " : ""}{connection.readOnly ? "Read-only" : connection.allowSchemaChanges ? "Read / write + schema" : "Read / write"}
          </span>
        )}
      </div>
    </div>
  );
}
