import { useState, type ReactNode } from "react";
import { Modal, btn, btnDanger } from "../../components/Modal";

/** A destructive action that only unlocks once the exact name has been typed. */
export function ConfirmByTyping({ title, message, expected, action, onRun, onClose }: {
  title: string; message: ReactNode; expected: string; action: string; onRun: (typed: string) => Promise<string | null>; onClose: () => void;
}) {
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const go = async () => {
    setBusy(true); setError(null);
    const err = await onRun(typed);
    setBusy(false);
    if (err) setError(err); else onClose();
  };
  return (
    <Modal title={title} onClose={onClose} width={460}
      footer={<><button onClick={onClose} className={btn}>Cancel</button><button onClick={go} disabled={typed !== expected || busy} className={btnDanger}>{busy ? "Working…" : action}</button></>}>
      <div>{message}</div>
      <label className="block"><span className="text-muted">Type <b className="text-fg">{expected}</b> to confirm</span>
        <input autoFocus className="mt-0.5 w-full font-mono" value={typed} onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => e.key === "Enter" && typed === expected && !busy && go()} /></label>
      {error && <div className="rounded-sm bg-danger/15 p-2 text-danger">{error}</div>}
    </Modal>
  );
}
