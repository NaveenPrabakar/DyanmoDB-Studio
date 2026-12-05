import { useEffect, useState } from "react";
import { Server, Plus, Trash2, Lock, Unlock } from "lucide-react";
import type { AuthMethod, ConnectionConfig, SavedConnection } from "@nosql-studio/shared-types";
import { useApp } from "../../stores/app";

const REGIONS = ["us-east-1", "us-east-2", "us-west-1", "us-west-2", "eu-west-1", "eu-central-1", "ap-southeast-1", "ap-northeast-1"];
const AUTH_LABEL: Record<AuthMethod, string> = { default: "Default AWS credentials", profile: "AWS profile", keys: "Access keys", local: "DynamoDB Local" };

const blank = () => ({ id: crypto.randomUUID() as string, name: "AWS Development", region: "us-east-1", auth: "default" as AuthMethod, profile: "default", accessKeyId: "", secretAccessKey: "", sessionToken: "", endpoint: "", readOnly: true, allowSchemaChanges: false });
type Form = ReturnType<typeof blank>;
const fromSaved = (c: SavedConnection): Form => ({ ...blank(), id: c.id, name: c.name, region: c.region, auth: c.auth, profile: c.profile ?? "default", endpoint: c.endpoint ?? "", readOnly: c.readOnly, allowSchemaChanges: c.allowSchemaChanges });

export function ConnectionDialog() {
  const { connect, saveConn, removeSaved, setShowConnect, connection, saved, canStoreSecrets } = useApp();
  const [f, setF] = useState<Form>(blank);
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const existing = saved.find((c) => c.id === f.id);

  // Open the first saved connection once the list arrives.
  const [picked, setPicked] = useState(false);
  useEffect(() => { if (!picked && saved.length) { setF(fromSaved(saved[0])); setPicked(true); } }, [saved, picked]);

  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const pick = (c: SavedConnection) => { setF(fromSaved(c)); setError(null); setNotice(null); setPicked(true); };
  const toConfig = (): ConnectionConfig => ({ engine: "dynamodb", ...f });

  const doConnect = async (form?: ConnectionConfig) => {
    setBusy(true); setError(null); setNotice(null);
    const err = await connect(form ?? toConfig(), remember);
    setBusy(false);
    if (err) setError(err);
  };
  const doSave = async () => {
    setBusy(true); setError(null);
    const err = await saveConn(toConfig());
    setBusy(false);
    if (err) setError(err); else setNotice("Saved.");
  };
  const doDelete = async () => {
    if (!existing || !confirm(`Delete saved connection "${existing.name}"?`)) return;
    await removeSaved(existing.id);
    setF(blank());
  };

  const keysNeeded = f.auth === "keys" && !existing?.hasSecret;

  return (
    <div className="fixed inset-0 z-40 grid place-items-center bg-black/50">
      <div className="flex h-[520px] w-[780px] flex-col border border-border bg-panel shadow-xl">
        <div className="border-b border-border bg-raised px-3 py-1.5 font-medium">Connections</div>
        <div className="grid min-h-0 flex-1 grid-cols-[240px_1fr]">
          <div className="flex min-h-0 flex-col border-r border-border">
            <div className="min-h-0 flex-1 overflow-auto py-1">
              {saved.length === 0 && <div className="px-3 py-2 text-muted">No saved connections yet.</div>}
              {saved.map((c) => (
                <div key={c.id} onClick={() => pick(c)} onDoubleClick={() => doConnect({ engine: "dynamodb", ...fromSaved(c) })}
                  className={`flex cursor-default items-center gap-2 px-2 py-1.5 ${c.id === f.id ? "bg-accent/25" : "hover:bg-border/40"}`}>
                  <Server size={15} className="shrink-0 text-ok" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate">{c.name}</div>
                    <div className="truncate text-[11px] text-muted">{c.region} · {AUTH_LABEL[c.auth]}</div>
                  </div>
                  {c.readOnly ? <Lock size={12} className="text-ok" /> : <Unlock size={12} className={c.allowSchemaChanges ? "text-danger" : "text-amber-500"} />}
                </div>
              ))}
            </div>
            <div className="flex gap-1 border-t border-border p-1.5">
              <button onClick={() => { setF(blank()); setError(null); setNotice(null); setPicked(true); }} className="flex flex-1 items-center justify-center gap-1 rounded-sm border border-border bg-raised py-1 hover:bg-border/60"><Plus size={13} />New</button>
              <button onClick={doDelete} disabled={!existing} className="flex items-center gap-1 rounded-sm border border-border bg-raised px-2 py-1 hover:bg-border/60"><Trash2 size={13} />Delete</button>
            </div>
          </div>

          <form onSubmit={(e) => { e.preventDefault(); doConnect(); }} className="flex min-h-0 flex-col">
            <div className="min-h-0 flex-1 space-y-2.5 overflow-auto p-4">
              <label className="block"><span className="text-muted">Name</span><input className="mt-0.5 w-full" value={f.name} onChange={set("name")} /></label>
              <div className="grid grid-cols-2 gap-3">
                <label><span className="text-muted">Region</span><select className="mt-0.5 w-full" value={f.region} onChange={set("region")}>{REGIONS.map((r) => <option key={r}>{r}</option>)}</select></label>
                <label><span className="text-muted">Authentication</span>
                  <select className="mt-0.5 w-full" value={f.auth} onChange={set("auth")}>{(Object.keys(AUTH_LABEL) as AuthMethod[]).map((a) => <option key={a} value={a}>{AUTH_LABEL[a]}</option>)}</select>
                </label>
              </div>
              {f.auth === "profile" && <label className="block"><span className="text-muted">Profile name</span><input className="mt-0.5 w-full" value={f.profile} onChange={set("profile")} /></label>}
              {f.auth === "keys" && (
                <>
                  <label className="block"><span className="text-muted">Access key ID</span><input className="mt-0.5 w-full" autoComplete="off" placeholder={existing?.hasSecret ? "Stored. Leave blank to keep" : ""} value={f.accessKeyId} onChange={set("accessKeyId")} /></label>
                  <label className="block"><span className="text-muted">Secret access key</span><input className="mt-0.5 w-full" type="password" autoComplete="off" placeholder={existing?.hasSecret ? "Stored. Leave blank to keep" : ""} value={f.secretAccessKey} onChange={set("secretAccessKey")} /></label>
                  <label className="block"><span className="text-muted">Session token (optional)</span><input className="mt-0.5 w-full" type="password" autoComplete="off" value={f.sessionToken} onChange={set("sessionToken")} /></label>
                  {!canStoreSecrets && <div className="rounded-sm bg-raised px-2 py-1 text-[12px] text-muted">Keys can't be stored on this system, so you'll re-enter them each time. In Docker, set STUDIO_SECRET to enable encrypted storage.</div>}
                </>
              )}
              {(f.auth === "local" || f.endpoint) && <label className="block"><span className="text-muted">Endpoint</span><input className="mt-0.5 w-full" placeholder="http://localhost:8000" value={f.endpoint} onChange={set("endpoint")} /></label>}
              {f.auth !== "local" && !f.endpoint && <button type="button" className="text-[12px] text-accent" onClick={() => setF({ ...f, endpoint: "http://localhost:8000" })}>Use custom endpoint</button>}
              <label className="flex items-start gap-2"><input type="checkbox" className="mt-0.5" checked={f.readOnly} onChange={(e) => setF({ ...f, readOnly: e.target.checked, allowSchemaChanges: e.target.checked ? false : f.allowSchemaChanges })} />
                <span>Read-only <span className="text-muted">(adding, editing and deleting items is blocked)</span></span></label>
              <label className={`flex items-start gap-2 ${f.readOnly ? "opacity-50" : ""}`}><input type="checkbox" className="mt-0.5" disabled={f.readOnly} checked={f.allowSchemaChanges} onChange={(e) => setF({ ...f, allowSchemaChanges: e.target.checked })} />
                <span>Allow schema changes <span className="text-muted">(create and delete tables and indexes, change capacity and TTL; needs read/write)</span></span></label>
              <label className="flex items-center gap-2"><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />Remember this connection</label>
              {error && <div className="rounded-sm bg-danger/15 p-2 text-danger">{error}</div>}
              {notice && <div className="rounded-sm bg-ok/15 p-2 text-ok">{notice}</div>}
            </div>
            <div className="flex justify-end gap-2 border-t border-border p-2">
              {connection && <button type="button" onClick={() => setShowConnect(false)} className="rounded-sm border border-border px-4 py-1.5 hover:bg-raised">Close</button>}
              <button type="button" onClick={doSave} disabled={busy || !f.name.trim()} className="rounded-sm border border-border px-4 py-1.5 hover:bg-raised">Save</button>
              <button disabled={busy || (keysNeeded && !f.accessKeyId)} className="rounded-sm bg-accent px-4 py-1.5 text-white">{busy ? "Connecting…" : "Connect"}</button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
