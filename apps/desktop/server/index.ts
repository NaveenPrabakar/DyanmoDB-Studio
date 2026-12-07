import express from "express";
import fs from "node:fs";
import path from "node:path";
import { studioService } from "../core/service";
import { exportFile, newUploadPath, registerUpload, startSweeper } from "../core/transfer";
import { configureOpLog } from "../core/oplog";
import { configureConnectionStore, passphraseBox } from "../core/connections";
import { configureQueryStore } from "../core/queries";

// Saved connections live in DATA_DIR. Keys are only stored (AES-256-GCM) when STUDIO_SECRET is set.
configureConnectionStore({ file: path.join(process.env.DATA_DIR ?? "./data", "connections.json"), box: passphraseBox(process.env.STUDIO_SECRET) });

configureOpLog(path.join(process.env.DATA_DIR ?? "./data", "operations.jsonl"));
configureQueryStore(path.join(process.env.DATA_DIR ?? "./data", "queries.json"));
startSweeper();
const app = express();
app.use(express.json({ limit: "5mb" }));

type ChatMessage = { role: "system" | "user" | "assistant"; content: string };
const isChatMessage = (message: unknown): message is ChatMessage => {
  if (!message || typeof message !== "object") return false;
  const candidate = message as { role?: unknown; content?: unknown };
  return (candidate.role === "system" || candidate.role === "user" || candidate.role === "assistant") &&
    typeof candidate.content === "string";
};
app.get("/api/ai/config", (_req, res) => res.json({
  openai: Boolean(process.env.OPENAI_API_KEY?.trim()),
  gemini: Boolean(process.env.GEMINI_API_KEY?.trim()),
}));
app.post("/api/ai/chat", async (req, res) => {
  const { provider, model, messages } = req.body ?? {};
  if ((provider !== "openai" && provider !== "gemini") || typeof model !== "string" ||
      !model.trim() || !Array.isArray(messages) || !messages.every(isChatMessage)) {
    res.status(400).json({ error: { message: "A provider, model, and valid chat messages are required." } });
    return;
  }
  if (!messages.some((message) => message.role === "user")) {
    res.status(400).json({ error: { message: "At least one user message is required." } });
    return;
  }
  const apiKey = provider === "openai" ? process.env.OPENAI_API_KEY?.trim() : process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    res.status(503).json({ error: { message: `${provider === "openai" ? "OpenAI" : "Gemini"} API key is not configured on the server.` } });
    return;
  }
  try {
    if (provider === "openai") {
      const response = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({ model: model.trim(), messages }),
      });
      const data: unknown = await response.json();
      res.status(response.status).json(data);
      return;
    }

    const systemInstruction = messages.filter((message) => message.role === "system").map((message) => message.content).join("\n\n");
    const contents = messages
      .filter((message) => message.role !== "system")
      .map((message) => ({
        role: message.role === "assistant" ? "model" : "user",
        parts: [{ text: message.content }],
      }));
    while (contents[0]?.role === "model") contents.shift();
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model.trim())}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        ...(systemInstruction ? { systemInstruction: { parts: [{ text: systemInstruction }] } } : {}),
        contents,
      }),
    });
    const data = await response.json() as {
      candidates?: { content?: { parts?: { text?: string }[] } }[];
      error?: { message?: string };
    };
    if (!response.ok) {
      res.status(response.status).json({ error: { message: data.error?.message ?? `Gemini request failed (HTTP ${response.status}).` } });
      return;
    }
    const answer = data.candidates?.[0]?.content?.parts?.map((part) => part.text ?? "").join("");
    if (!answer?.trim()) {
      res.status(502).json({ error: { message: "Gemini returned no answer." } });
      return;
    }
    res.json({ choices: [{ message: { content: answer } }] });
  } catch (error) {
    const providerName = provider === "openai" ? "OpenAI" : "Gemini";
    res.status(502).json({ error: { message: error instanceof Error ? error.message : `${providerName} request failed.` } });
  }
});

app.post("/api/connection/open", async (req, res) => res.json(await studioService.openConnection(req.body)));
app.post("/api/connection/close", async (_req, res) => res.json(await studioService.closeConnection()));
app.post("/api/table/describe", async (req, res) => res.json(await studioService.describeTable(req.body?.name)));
app.post("/api/table/recovery-status", async (req, res) => res.json(await studioService.getRecoveryStatus(req.body?.table)));
app.post("/api/table/backups", async (req, res) => res.json(await studioService.listBackups(req.body?.table)));
app.post("/api/table/pitr", async (req, res) => res.json(await studioService.updatePointInTimeRecovery(req.body?.table, req.body?.enabled)));
app.post("/api/table/backup-create", async (req, res) => res.json(await studioService.createBackup(req.body?.table, req.body?.backupName)));
app.post("/api/table/backup-delete", async (req, res) => res.json(await studioService.deleteBackup(req.body?.table, req.body?.backupArn)));
app.post("/api/table/backup-restore", async (req, res) => res.json(await studioService.restoreBackup(req.body?.table, req.body?.backupArn, req.body?.targetTable)));
app.post("/api/table/pitr-restore", async (req, res) => res.json(await studioService.restorePointInTime(req.body?.table, req.body?.targetTable, req.body?.restoreDateTime)));
app.post("/api/table/list", async (_req, res) => res.json(await studioService.listTables()));
app.post("/api/items/query", async (req, res) => res.json(await studioService.queryItems(req.body)));
app.post("/api/items/search-vectors", async (req, res) => res.json(await studioService.searchVectors(req.body)));
app.post("/api/ai/embeddings", async (req, res) => res.json(await studioService.createEmbedding(req.body)));
app.post("/api/items/put", async (req, res) => res.json(await studioService.putItem(req.body?.table, req.body?.item)));
app.post("/api/items/delete", async (req, res) => res.json(await studioService.deleteItem(req.body?.table, req.body?.key)));
app.post("/api/ops/list", async (req, res) => res.json(await studioService.listOperations(req.body?.limit)));
app.post("/api/ops/restore", async (req, res) => res.json(await studioService.restoreOperation(req.body?.id)));
app.post("/api/ops/clear", async (_req, res) => res.json(await studioService.clearOperations()));
app.post("/api/table/create", async (req, res) => res.json(await studioService.createTable(req.body)));
app.post("/api/table/alter", async (req, res) => res.json(await studioService.alterTable(req.body?.table, req.body?.change)));
app.post("/api/table/delete", async (req, res) => res.json(await studioService.deleteTable(req.body?.table, req.body?.confirmName)));
app.post("/api/stmt/execute", async (req, res) => res.json(await studioService.executeStatement(req.body)));
app.post("/api/export/start", async (req, res) => res.json(await studioService.startExport(req.body)));
app.post("/api/job/status", async (req, res) => res.json(await studioService.jobStatus(req.body?.id)));
app.post("/api/job/cancel", async (req, res) => res.json(await studioService.cancelJob(req.body?.id)));
app.post("/api/import/preview", async (req, res) => res.json(await studioService.previewImport(req.body?.uploadId, req.body?.table)));
app.post("/api/import/start", async (req, res) => res.json(await studioService.startImport(req.body?.uploadId, req.body?.table)));

// The browser streams the raw file body here; it is written straight to a temp file (never held in memory).
app.post("/api/import/upload", (req, res) => {
  const name = decodeURIComponent(String(req.headers["x-file-name"] ?? "upload.json"));
  const { uploadId, path: file } = newUploadPath();
  const maxMb = Number(process.env.MAX_UPLOAD_MB ?? 512);
  const ws = fs.createWriteStream(file);
  let size = 0, rejected = false;
  req.on("data", (c: Buffer) => {
    size += c.length;
    if (size > maxMb * 1048576 && !rejected) {
      rejected = true; req.unpipe(ws); ws.destroy(); fs.rm(file, { force: true }, () => {});
      res.status(413).json({ ok: false, error: `File is larger than ${maxMb} MB` });
    }
  });
  req.pipe(ws);
  ws.on("finish", () => { if (!rejected) res.json({ ok: true, data: registerUpload(uploadId, file, name, size, true) }); });
  ws.on("error", (e) => { if (!res.headersSent) res.json({ ok: false, error: e.message }); });
});
app.get("/api/export/:id/download", (req, res) => {
  try { const f = exportFile(req.params.id); res.download(f.path, f.fileName); } catch (e) { res.status(404).send((e as Error).message); }
});
app.post("/api/connections/list", async (_req, res) => res.json(await studioService.listConnections()));
app.post("/api/connections/save", async (req, res) => res.json(await studioService.saveConnection(req.body)));
app.post("/api/connections/duplicate", async (req, res) => res.json(await studioService.duplicateConnection(req.body?.id, req.body?.newId, req.body?.name)));
app.post("/api/connections/delete", async (req, res) => res.json(await studioService.deleteConnection(req.body?.id)));
app.post("/api/queries/list", async (_req, res) => res.json(await studioService.listQueries()));
app.post("/api/queries/save", async (req, res) => res.json(await studioService.saveQuery(req.body)));
app.post("/api/queries/delete", async (req, res) => res.json(await studioService.deleteQuery(req.body?.id)));
app.get("/healthz", (_req, res) => res.send("ok"));

app.use(express.static(process.env.STATIC_DIR ?? path.join(__dirname, "../dist")));

const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? "127.0.0.1";
app.listen(port, host, () => console.log(`NoSQL Studio → http://${host}:${port}`));
