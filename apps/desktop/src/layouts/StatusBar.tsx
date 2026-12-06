import { useApp } from "../stores/app";

export function StatusBar() {
  const { connection, activeTab, stats } = useApp();
  const s = activeTab ? stats[activeTab] : undefined;
  return (
    <footer className="flex h-6 items-center justify-between border-t border-border bg-raised px-3 text-[12px] text-muted">
      <span>{connection ? `${connection.name} · ${connection.environment ?? "development"} · ${connection.region} · DynamoDB${connection.endpoint ? ` · ${connection.endpoint}` : ""}${connection.ssh ? " · SSH tunnel" : ""}` : "Not connected"}</span>
      <span>{s ? `${s.rows.toLocaleString()} rows · ${s.scanned != null ? `${s.scanned.toLocaleString()} scanned · ` : ""}${s.ms} ms${s.cu != null ? ` · ${s.cu} RCU` : ""}` : "Ready"}</span>
    </footer>
  );
}
