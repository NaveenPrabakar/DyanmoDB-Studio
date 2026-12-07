import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { RefreshCw, Trash2 } from "lucide-react";
import type { PointInTimeRecoveryInfo, TableBackup } from "@nosql-studio/shared-types";
import { studio } from "../../lib/studio";
import { useApp } from "../../stores/app";

const localInput = (value?: string) => {
  if (!value) return "";
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
    : "";
};
const fmtDate = (value?: string) => value ? new Date(value).toLocaleString() : "—";
const fmtBytes = (value?: number) => value == null ? "—" : value < 1024 * 1024 ? `${(value / 1024).toFixed(1)} KB` : `${(value / (1024 * 1024)).toFixed(1)} MB`;
const load = async <T,>(result: Promise<{ ok: true; data: T } | { ok: false; error: string }>) => {
  const response = await result;
  if (!response.ok) throw new Error(response.error);
  return response.data;
};

export function RecoveryPanel({ table, allow }: { table: string; allow: boolean }) {
  const refreshTables = useApp((s) => s.refreshTables);
  const [backupName, setBackupName] = useState(() => `${table}-${new Date().toISOString().replace(/[:.]/g, "-")}`);
  const [restoreBackupArn, setRestoreBackupArn] = useState("");
  const [backupTarget, setBackupTarget] = useState(`${table}-restored`);
  const [restoreAt, setRestoreAt] = useState("");
  const [pitrTarget, setPitrTarget] = useState(`${table}-point-in-time`);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const recovery = useQuery<PointInTimeRecoveryInfo>({
    queryKey: ["recovery", table],
    queryFn: () => load(studio.getRecoveryStatus(table)),
    refetchInterval: (query) => ["ENABLING", "DISABLING"].includes(query.state.data?.pointInTimeRecoveryStatus ?? "") ? 3000 : false,
  });
  const backups = useQuery<TableBackup[]>({
    queryKey: ["backups", table],
    queryFn: () => load(studio.listBackups(table)),
    refetchInterval: (query) => query.state.data?.some((backup) => backup.backupStatus === "CREATING" || backup.backupStatus === "DELETING") ? 3000 : false,
  });
  const status = recovery.data;
  const latest = status?.latestRestorableDateTime;
  const chosenBackup = backups.data?.find((backup) => backup.backupArn === restoreBackupArn);
  const transitioning = ["ENABLING", "DISABLING"].includes(status?.pointInTimeRecoveryStatus ?? "");

  useEffect(() => {
    if (latest && !restoreAt) setRestoreAt(localInput(latest));
  }, [latest, restoreAt]);

  async function act(action: () => Promise<{ ok: true; data: null } | { ok: false; error: string }>, success: string, refresh: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await action();
      if (!result.ok) throw new Error(result.error);
      setNotice(success);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function togglePitr() {
    const enabled = status?.pointInTimeRecoveryStatus !== "ENABLED";
    if (!confirm(`${enabled ? "Enable" : "Disable"} point-in-time recovery for "${table}"? ${enabled ? "AWS charges for PITR storage and backups." : "You will no longer be able to restore to a point in time while it is disabled."}`)) return;
    await act(() => studio.updatePointInTimeRecovery(table, enabled), `Point-in-time recovery ${enabled ? "enabled" : "disabled"}.`, recovery.refetch);
  }

  async function createBackup() {
    if (!confirm(`Create an on-demand backup of "${table}" named "${backupName}"?\n\nBackups incur storage charges.`)) return;
    await act(() => studio.createBackup(table, backupName), "Backup creation started.", backups.refetch);
  }

  async function removeBackup(backup: TableBackup) {
    const name = backup.backupName ?? backup.backupArn;
    if (!confirm(`Permanently delete backup "${name}"?\n\nThis cannot be undone and the backup can no longer be restored.`)) return;
    await act(() => studio.deleteBackup(table, backup.backupArn), `Deleted backup "${name}".`, backups.refetch);
  }

  async function restoreFromBackup() {
    if (!chosenBackup) return setError("Choose an available backup to restore.");
    if (!confirm(`Restore "${table}" from backup "${chosenBackup.backupName ?? chosenBackup.backupArn}" into the new table "${backupTarget}"?\n\nThis does not overwrite the source table. The restored table may take several minutes to become available.`)) return;
    await act(async () => {
      const result = await studio.restoreBackup(table, chosenBackup.backupArn, backupTarget);
      if (result.ok) await refreshTables();
      return result;
    }, `Restore accepted. If "${backupTarget}" is not listed yet, refresh the table list after AWS finishes creating it.`, backups.refetch);
  }

  async function restoreToPointInTime() {
    const date = new Date(restoreAt);
    if (!restoreAt || !Number.isFinite(date.getTime())) return setError("Choose a valid point-in-time recovery date and time.");
    if (!confirm(`Restore "${table}" to ${date.toLocaleString()} into the new table "${pitrTarget}"?\n\nThis does not overwrite the source table. The restored table may take several minutes to become available.`)) return;
    await act(async () => {
      const result = await studio.restorePointInTime(table, pitrTarget, date.toISOString());
      if (result.ok) await refreshTables();
      return result;
    }, `Restore accepted. If "${pitrTarget}" is not listed yet, refresh the table list after AWS finishes creating it.`, recovery.refetch);
  }

  const statusText = status?.pointInTimeRecoveryStatus ?? (recovery.isLoading ? "Loading…" : "Unknown");

  return (
    <section className="space-y-3 border-t border-border pt-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="font-medium">Backups &amp; recovery</h3>
          <p className="text-[12px] text-muted">Restores always create a new table; they never overwrite this one. Backup storage and restores may incur AWS charges.</p>
        </div>
        <button title="Refresh recovery status and backups" disabled={recovery.isFetching || backups.isFetching} onClick={() => { void Promise.all([recovery.refetch(), backups.refetch()]); }} className="rounded-sm border border-border p-1 hover:bg-raised">
          <RefreshCw size={13} />
        </button>
      </div>
      {!allow && <div className="rounded-sm bg-raised px-3 py-2 text-[12px] text-muted">Turn on “Allow schema changes” for this connection to manage backups and recovery.</div>}
      {recovery.error && <div className="rounded-sm bg-danger/15 p-2 text-danger">Recovery status: {recovery.error.message}</div>}
      {backups.error && <div className="rounded-sm bg-danger/15 p-2 text-danger">Backup list: {backups.error.message}</div>}
      {error && <div className="rounded-sm bg-danger/15 p-2 text-danger">{error}</div>}
      {notice && <div className="rounded-sm bg-ok/15 p-2 text-ok">{notice}</div>}

      <div className="space-y-2 border border-border p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div><span className="font-medium">Point-in-time recovery</span><span className="ml-2 text-muted">{statusText}</span></div>
          <button disabled={!allow || busy || recovery.isLoading || transitioning || !!recovery.error} onClick={togglePitr} className="rounded-sm border border-border px-2 py-1 hover:bg-raised">
            {status?.pointInTimeRecoveryStatus === "ENABLED" ? "Disable PITR…" : "Enable PITR…"}
          </button>
        </div>
        {status?.pointInTimeRecoveryStatus === "ENABLED" && (
          <>
            <div className="text-[12px] text-muted">Restorable window: {fmtDate(status.earliestRestorableDateTime)} – {fmtDate(status.latestRestorableDateTime)}</div>
            <div className="grid grid-cols-[minmax(0,1fr)_220px_auto] items-end gap-2">
              <label className="text-[12px] text-muted">Restore point (local time)
                <input type="datetime-local" className="mt-0.5 w-full" min={localInput(status.earliestRestorableDateTime)} max={localInput(status.latestRestorableDateTime)} value={restoreAt} onChange={(e) => setRestoreAt(e.target.value)} />
              </label>
              <label className="text-[12px] text-muted">New table name
                <input className="mt-0.5 w-full" value={pitrTarget} onChange={(e) => setPitrTarget(e.target.value)} />
              </label>
              <button disabled={!allow || busy || !status.earliestRestorableDateTime || !status.latestRestorableDateTime} onClick={restoreToPointInTime} className="rounded-sm border border-border px-2 py-1 hover:bg-raised">Restore point…</button>
            </div>
          </>
        )}
      </div>

      <div className="space-y-2 border border-border p-3">
        <div className="font-medium">On-demand backups</div>
        <div className="flex flex-wrap items-end gap-2">
          <label className="min-w-[220px] flex-1 text-[12px] text-muted">Backup name
            <input className="mt-0.5 w-full" value={backupName} onChange={(e) => setBackupName(e.target.value)} />
          </label>
          <button disabled={!allow || busy || !backupName.trim()} onClick={createBackup} className="rounded-sm border border-border px-2 py-1 hover:bg-raised">Create backup…</button>
        </div>
        <div className="max-h-40 space-y-1 overflow-auto">
          {backups.data?.length ? backups.data.map((backup) => (
            <div key={backup.backupArn} className="flex items-center gap-2 border border-border px-2 py-1 text-[12px]">
              <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                <input type="radio" name={`backup-${table}`} value={backup.backupArn} checked={restoreBackupArn === backup.backupArn} onChange={() => setRestoreBackupArn(backup.backupArn)} />
                <span className="min-w-0 flex-1 truncate">{backup.backupName ?? backup.backupArn}</span>
                <span className="text-muted">{backup.backupStatus ?? "Unknown"} · {fmtDate(backup.creationDateTime)} · {fmtBytes(backup.sizeBytes)}</span>
              </label>
              <button title="Delete backup" aria-label={`Delete backup ${backup.backupName ?? backup.backupArn}`} disabled={!allow || busy || backup.backupStatus !== "AVAILABLE"} onClick={() => removeBackup(backup)} className="rounded-sm p-1 text-danger hover:bg-danger/10 disabled:opacity-40">
                <Trash2 size={13} />
              </button>
            </div>
          )) : !backups.isLoading && !backups.error ? <div className="text-[12px] text-muted">No on-demand backups found.</div> : null}
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2">
          <label className="text-[12px] text-muted">Restore selected backup to new table
            <input className="mt-0.5 w-full" value={backupTarget} onChange={(e) => setBackupTarget(e.target.value)} />
          </label>
          <button disabled={!allow || busy || chosenBackup?.backupStatus !== "AVAILABLE"} onClick={restoreFromBackup} className="rounded-sm border border-border px-2 py-1 hover:bg-raised">Restore backup…</button>
        </div>
      </div>
    </section>
  );
}
