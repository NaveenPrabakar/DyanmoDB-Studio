import { app, BrowserWindow, safeStorage, shell } from "electron";
import path from "node:path";
import { registerIpc } from "../ipc/handlers";
import { startSweeper } from "../../core/transfer";
import { configureOpLog } from "../../core/oplog";
import { configureConnectionStore, type SecretBox } from "../../core/connections";
import { configureQueryStore } from "../../core/queries";

// Secrets are encrypted with the OS keychain (DPAPI / Keychain / libsecret).
const keychainBox: SecretBox = {
  get available() { return safeStorage.isEncryptionAvailable(); },
  encrypt: (s) => safeStorage.encryptString(s).toString("base64"),
  decrypt: (s) => safeStorage.decryptString(Buffer.from(s, "base64")),
};

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: "#161922",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true, // renderer cannot touch Node or Electron internals
      nodeIntegration: false,
      sandbox: true,
    },
  });

  // Links open in the system browser, never inside the app window.
  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: "deny" };
  });

  if (app.isPackaged) win.loadFile(path.join(__dirname, "../dist/index.html"));
  else win.loadURL("http://localhost:5173");
}

app.whenReady().then(() => {
  configureConnectionStore({ file: path.join(app.getPath("userData"), "connections.json"), box: keychainBox });
  configureOpLog(path.join(app.getPath("userData"), "operations.jsonl"));
  configureQueryStore(path.join(app.getPath("userData"), "queries.json"));
  startSweeper();
  registerIpc();
  createWindow();
  app.on("activate", () => BrowserWindow.getAllWindows().length === 0 && createWindow());
});

app.on("window-all-closed", () => process.platform !== "darwin" && app.quit());
