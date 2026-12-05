import { useEffect, useRef, useState } from "react";
import type { JobStatus } from "@nosql-studio/shared-types";
import { studio } from "../../lib/studio";

export const fmtBytes = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);

/** Polls a background job until it finishes. */
export function useJob() {
  const [job, setJob] = useState<JobStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<number>();
  useEffect(() => () => window.clearInterval(timer.current), []);

  const track = async (id: string) => {
    window.clearInterval(timer.current);
    const tick = async (): Promise<boolean> => {
      const r = await studio.jobStatus(id);
      if (!r.ok) { setError(r.error); return true; }
      setJob(r.data);
      return r.data.state !== "running";
    };
    if (!(await tick())) timer.current = window.setInterval(async () => { if (await tick()) window.clearInterval(timer.current); }, 400);
  };
  const cancel = () => { if (job) studio.cancelJob(job.id); };
  return { job, error, setError, track, cancel, reset: () => { setJob(null); setError(null); } };
}
