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
    const move = (ev: MouseEvent) => setBrowserWidth(ev.clientX);
    const up = () => { window.removeEventListener("mousemove", move); window.removeEventListener("mouseup", up); };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  }, [setBrowserWidth]);

  return (
    <div className="flex h-full flex-col">
      <MenuBar />
      <Toolbar />
      <div className="grid min-h-0 flex-1" style={{ gridTemplateColumns: `${browserWidth}px 4px 1fr` }}>
        <ServerBrowser />
        <div onMouseDown={startResize} className="cursor-col-resize bg-border/40 hover:bg-accent" />
        <Workspace />
      </div>
      <StatusBar />
    </div>
  );
}
