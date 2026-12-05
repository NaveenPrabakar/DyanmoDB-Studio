import { useEffect, useRef } from "react";
import { monaco, setupMonaco } from "./monaco";
import { useApp } from "../../stores/app";

interface Props { value: string; onChange: (v: string) => void; onRun: () => void }

export function SqlEditor({ value, onChange, onRun }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<import("monaco-editor").editor.IStandaloneCodeEditor | null>(null);
  const run = useRef(onRun);
  run.current = onRun;
  const theme = useApp((s) => s.theme);

  useEffect(() => {
    setupMonaco();
    const ed = monaco.editor.create(host.current!, {
      value, language: "sql", theme: theme === "dark" ? "vs-dark" : "vs",
      automaticLayout: true, minimap: { enabled: false }, fontSize: 13, scrollBeyondLastLine: false, tabSize: 2, wordWrap: "on", padding: { top: 6 },
    });
    ed.onDidChangeModelContent(() => onChange(ed.getValue()));
    ed.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => run.current());
    editor.current = ed;
    return () => ed.dispose();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { monaco.editor.setTheme(theme === "dark" ? "vs-dark" : "vs"); }, [theme]);
  // External changes (e.g. picking from history) flow into the editor.
  useEffect(() => { if (editor.current && editor.current.getValue() !== value) editor.current.setValue(value); }, [value]);

  return <div ref={host} className="h-full w-full" />;
}
