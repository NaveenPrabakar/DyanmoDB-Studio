import { studioService } from "../apps/desktop/core/service";
import { ProviderTimeoutError, fetchWithTimeout } from "../apps/desktop/core/provider-http";

let pass = 0, fail = 0;
const ok = (name: string, condition: boolean) => {
  condition ? pass++ : fail++;
  console.log(`${condition ? "PASS" : "FAIL"}  ${name}`);
};

const previousFetch = globalThis.fetch;
const previousKey = process.env.OPENAI_API_KEY;
const previousTimeout = process.env.AI_PROVIDER_TIMEOUT_MS;
let request: { url: string; headers?: HeadersInit; body?: BodyInit | null } | undefined;
process.env.OPENAI_API_KEY = "test-key";
globalThis.fetch = (async (input, init) => {
  request = { url: String(input), headers: init?.headers, body: init?.body };
  return new Response(JSON.stringify({ data: [{ embedding: [0.1, -0.2, 0.3] }] }), { status: 200 });
}) as typeof fetch;

try {
  const result = await studioService.createEmbedding({
    text: "Pikachu, an electric type Pokemon",
    model: "text-embedding-3-small",
    dimensions: 3,
  });
  const body = JSON.parse(String(request?.body)) as { model?: string; input?: string; dimensions?: number };
  ok("generates an embedding with the selected model and index dimensions",
    result.ok && JSON.stringify(result.data.vector) === "[0.1,-0.2,0.3]" &&
    request?.url === "https://api.openai.com/v1/embeddings" && body.model === "text-embedding-3-small" &&
    body.input === "Pikachu, an electric type Pokemon" && body.dimensions === 3);
  ok("sends the configured OpenAI key only in the backend request",
    new Headers(request?.headers).get("authorization") === "Bearer test-key");

  const priorRequest = request;
  const invalidDimensions = await studioService.createEmbedding({
    text: "Pikachu",
    model: "text-embedding-3-small",
    dimensions: 2048,
  });
  ok("rejects dimensions unsupported by the selected model before making a request",
    !invalidDimensions.ok && request === priorRequest);

  globalThis.fetch = (async (_input, init) => {
    await new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true });
    });
    throw new Error("unreachable");
  }) as typeof fetch;
  process.env.AI_PROVIDER_TIMEOUT_MS = "100";
  const timedOut = await studioService.createEmbedding({
    text: "Pikachu",
    model: "text-embedding-3-small",
    dimensions: 3,
  });
  ok("returns a clear embedding timeout result",
    !timedOut.ok && timedOut.error === "OpenAI embeddings request timed out.");

  let helperTimedOut = false;
  try {
    await fetchWithTimeout("OpenAI", "https://example.invalid", { method: "GET" }, 10);
  } catch (error) {
    helperTimedOut = error instanceof ProviderTimeoutError;
  }
  ok("converts aborted provider fetches to timeout errors", helperTimedOut);
} finally {
  globalThis.fetch = previousFetch;
  if (previousKey === undefined) delete process.env.OPENAI_API_KEY;
  else process.env.OPENAI_API_KEY = previousKey;
  if (previousTimeout === undefined) delete process.env.AI_PROVIDER_TIMEOUT_MS;
  else process.env.AI_PROVIDER_TIMEOUT_MS = previousTimeout;
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
