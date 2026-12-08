import { useEffect } from "react";
import { Shell } from "./layouts/Shell";
import { ConnectionDialog } from "./features/connections/ConnectionDialog";
import { useApp } from "./stores/app";
import { AuthGate } from "./components/AuthGate";

export default function App() {
  const showConnect = useApp((s) => s.showConnect);
  const loadSaved = useApp((s) => s.loadSaved);
  const loadQueries = useApp((s) => s.loadQueries);
  useEffect(() => { loadSaved(); loadQueries(); }, [loadSaved, loadQueries]);
  return (
    <AuthGate>
      <Shell />
      {showConnect && <ConnectionDialog />}
    </AuthGate>
  );
}
