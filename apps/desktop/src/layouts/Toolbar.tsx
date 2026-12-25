import { History, SquareTerminal, Plug, Unplug, RefreshCw, SunMoon, Lock, Unlock } from "lucide-react";
import { useApp } from "../stores/app";

const Btn = ({ icon: Icon, label, onClick, disabled, visible = false }: { icon: typeof Plug; label: string; onClick: () => void; disabled?: boolean; visible?: boolean }) => (
  <button title={label} aria-label={label} onClick={onClick} disabled={disabled} className="flex h-7 items-center gap-1.5 rounded px-2 text-fg hover:bg-raised"><Icon size={15} />{visible && <span>{label}</span>}</button>
);

export function Toolbar() {
  const { connection, setShowConnect, disconnect, refreshTables, toggleTheme, newQuery, openLog } = useApp();
  return (
    <div className="flex h-10 shrink-0 items-center gap-1 border-b border-border bg-panel px-3">
      <Btn icon={Plug} label="Connections" onClick={() => setShowConnect(true)} visible />
      <span className="mx-1 h-5 w-px bg-border" />
      <Btn icon={SquareTerminal} label="New query" onClick={() => newQuery()} disabled={!connection || connection.engine !== "dynamodb"} visible />
      <Btn icon={RefreshCw} label="Refresh tables" onClick={refreshTables} disabled={!connection || connection.engine !== "dynamodb"} />
      <Btn icon={History} label="Operation log" onClick={openLog} />
      <span className="mx-1 h-5 w-px bg-border" />
      <Btn icon={SunMoon} label="Toggle theme" onClick={toggleTheme} />
      <div className="ml-auto flex items-center gap-2 text-[12px]">
        {connection ? <span data-testid="connection-mode" className={`flex items-center gap-1 rounded px-2 py-0.5 ${connection.environment === "production" || !connection.readOnly ? "bg-danger/15 text-danger" : "bg-ok/15 text-ok"}`}>
          {connection.readOnly ? <Lock size={12} /> : <Unlock size={12} />}{connection.environment === "production" ? "PRODUCTION · " : ""}{connection.readOnly ? "Read-only" : connection.allowSchemaChanges ? "Read / write + schema" : "Read / write"}
        </span> : <span className="text-muted">No active connection</span>}
        {connection && <Btn icon={Unplug} label="Disconnect" onClick={() => void disconnect()} />}
      </div>
    </div>
  );
}
