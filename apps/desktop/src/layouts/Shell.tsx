import { useCallback } from "react";
import { MenuBar } from "./MenuBar";
import { Toolbar } from "./Toolbar";
import { StatusBar } from "./StatusBar";
import { useApp } from "../stores/app";
import { ServerBrowser } from "../features/browser/ServerBrowser";
import { Workspace } from "../features/tables/Workspace";

export function Shell() {
  const { browserWidth, setBrowserWidth } = useApp();

  const startResize = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const move = (ev: MouseEvent) => setBrowserWidth(browserWidth + ev.clientX - startX);
    const up = () => { window.removeEventListener("mousemove", move); window.removeEventListener("mouseup", up); };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  }, [browserWidth, setBrowserWidth]);

  return (
    <div className="flex h-full flex-col">
      <div className="studio-chrome flex h-10 shrink-0 items-center gap-5 px-3">
        <div className="flex items-center gap-2 font-semibold tracking-tight">
          <span className="grid h-6 w-6 place-items-center rounded bg-teal-400 text-slate-900" aria-hidden="true">
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round"><path d="m3 8 9-5 9 5-9 5-9-5Z"/><path d="m3 12 9 5 9-5M3 16l9 5 9-5"/></svg>
          </span>
          NoSQL Studio
        </div>
        <MenuBar />
        <span className="studio-chrome-muted ml-auto hidden text-[11px] uppercase tracking-[0.16em] sm:block">Database workbench</span>
      </div>
      <Toolbar />
      <div className="grid min-h-0 flex-1 px-2 pb-2 pt-2" style={{ gridTemplateColumns: `${browserWidth}px 7px minmax(0, 1fr)` }}>
        <ServerBrowser />
        <div onMouseDown={startResize} role="separator" aria-label="Resize object explorer" aria-orientation="vertical" className="cursor-col-resize rounded hover:bg-accent/40" />
        <Workspace />
      </div>
      <StatusBar />
    </div>
  );
}
