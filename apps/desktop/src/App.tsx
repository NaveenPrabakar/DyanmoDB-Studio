import { lazy, Suspense, useEffect } from "react";
import { useApp } from "./stores/app";
import { AuthGate } from "./components/AuthGate";

const Shell = lazy(() => import("./layouts/Shell").then(({ Shell }) => ({ default: Shell })));
const ConnectionDialog = lazy(() => import("./features/connections/ConnectionDialog").then(({ ConnectionDialog }) => ({ default: ConnectionDialog })));

export default function App() {
  const showConnect = useApp((s) => s.showConnect);
  const loadSaved = useApp((s) => s.loadSaved);
  const loadQueries = useApp((s) => s.loadQueries);
  useEffect(() => { loadSaved(); loadQueries(); }, [loadSaved, loadQueries]);
  return (
    <AuthGate>
      <Suspense fallback={<div className="grid h-full place-items-center text-muted">Loading…</div>}>
        <Shell />
        {showConnect && <ConnectionDialog />}
      </Suspense>
    </AuthGate>
  );
}
