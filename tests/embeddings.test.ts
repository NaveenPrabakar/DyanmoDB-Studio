import { studioService } from "../apps/desktop/core/service";

let pass = 0, fail = 0;
const ok = (name: string, condition: boolean) => {
  condition ? pass++ : fail++;
  console.log(`${condition ? "PASS" : "FAIL"}  ${name}`);
};

const previousFetch = globalThis.fetch;
const previousKey = process.env.OPENAI_API_KEY;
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
} finally {
  globalThis.fetch = previousFetch;
  if (previousKey === undefined) delete process.env.OPENAI_API_KEY;
  else process.env.OPENAI_API_KEY = previousKey;
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
