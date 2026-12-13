import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { sanitizeUploadFilename, UploadAbortedError, UploadTooLargeError, writeUploadBody } from "../apps/desktop/core/web-upload";

const request = () => Object.assign(new PassThrough(), { aborted: false });
const directory = await fs.mkdtemp(path.join(os.tmpdir(), "nosql-studio-upload-test-"));

try {
  assert.equal(sanitizeUploadFilename(undefined), "upload.json");
  assert.equal(sanitizeUploadFilename("%E0%A4%A"), "upload.json");
  assert.equal(sanitizeUploadFilename("%2e%2e%2fprivate%0a.json"), "private.json");
  assert.equal(sanitizeUploadFilename(encodeURIComponent("a".repeat(300) + ".json")).length, 255);

  const successPath = path.join(directory, "success.upload");
  const successfulRequest = request();
  const success = writeUploadBody(successfulRequest, successPath, 32);
  successfulRequest.end(Buffer.from('{"id":"ok"}'));
  assert.equal(await success, 11);
  assert.equal(await fs.readFile(successPath, "utf8"), '{"id":"ok"}');

  const largePath = path.join(directory, "large.upload");
  const largeRequest = request();
  const tooLarge = writeUploadBody(largeRequest, largePath, 4);
  largeRequest.end(Buffer.from("12345"));
  await assert.rejects(tooLarge, UploadTooLargeError);
  await assert.rejects(fs.stat(largePath), { code: "ENOENT" });

  const abortedPath = path.join(directory, "aborted.upload");
  const abortedRequest = request();
  const aborted = writeUploadBody(abortedRequest, abortedPath, 32);
  abortedRequest.write(Buffer.from("partial"));
  abortedRequest.aborted = true;
  abortedRequest.emit("aborted");
  abortedRequest.destroy();
  await assert.rejects(aborted, UploadAbortedError);
  await assert.rejects(fs.stat(abortedPath), { code: "ENOENT" });
} finally {
  await fs.rm(directory, { recursive: true, force: true });
}
