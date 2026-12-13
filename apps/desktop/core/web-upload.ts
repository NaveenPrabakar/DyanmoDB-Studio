import fs from "node:fs";
import type { Readable } from "node:stream";

const FALLBACK_UPLOAD_NAME = "upload.json";
const MAX_UPLOAD_NAME_LENGTH = 255;

export class UploadTooLargeError extends Error {
  constructor() {
    super("Upload exceeds the configured size limit.");
    this.name = "UploadTooLargeError";
  }
}

export class UploadAbortedError extends Error {
  constructor() {
    super("Upload was interrupted before it completed.");
    this.name = "UploadAbortedError";
  }
}

export function sanitizeUploadFilename(header: string | string[] | undefined): string {
  const encoded = Array.isArray(header) ? header[0] : header;
  if (!encoded) return FALLBACK_UPLOAD_NAME;
  let decoded: string;
  try {
    decoded = decodeURIComponent(encoded);
  } catch {
    return FALLBACK_UPLOAD_NAME;
  }
  const leaf = decoded.replace(/\\/g, "/").split("/").pop() ?? "";
  const name = Array.from(leaf.replace(/[\u0000-\u001f\u007f]/g, "").trim())
    .slice(0, MAX_UPLOAD_NAME_LENGTH)
    .join("");
  return !name || name === "." || name === ".." ? FALLBACK_UPLOAD_NAME : name;
}

type UploadRequest = Readable & { aborted: boolean };

export function writeUploadBody(request: UploadRequest, destination: string, maxBytes: number): Promise<number> {
  const output = fs.createWriteStream(destination, { flags: "wx" });
  return new Promise((resolve, reject) => {
    let bytes = 0;
    let settled = false;
    let finished = false;

    const cleanupListeners = () => {
      request.removeListener("data", onData);
      request.removeListener("aborted", onAborted);
      request.removeListener("error", onRequestError);
      output.removeListener("error", onOutputError);
      output.removeListener("finish", onFinish);
      output.removeListener("close", onClose);
    };
    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      request.unpipe(output);
      cleanupListeners();
      request.resume();
      const closed = output.closed
        ? Promise.resolve()
        : new Promise<void>((done) => output.once("close", () => done()));
      output.destroy();
      void closed
        .then(() => fs.promises.rm(destination, { force: true }))
        .then(() => reject(error), reject);
    };
    const complete = () => {
      if (settled) return;
      settled = true;
      cleanupListeners();
      resolve(bytes);
    };
    const onData = (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > maxBytes) fail(new UploadTooLargeError());
    };
    const onAborted = () => fail(new UploadAbortedError());
    const onRequestError = (error: Error) => fail(error);
    const onOutputError = (error: Error) => fail(error);
    const onFinish = () => {
      finished = true;
      if (output.closed) complete();
    };
    const onClose = () => {
      if (finished) complete();
      else fail(request.aborted ? new UploadAbortedError() : new Error("Upload stream closed before completion."));
    };

    request.on("data", onData);
    request.once("aborted", onAborted);
    request.once("error", onRequestError);
    output.once("error", onOutputError);
    output.once("finish", onFinish);
    output.once("close", onClose);
    request.pipe(output);
  });
}
