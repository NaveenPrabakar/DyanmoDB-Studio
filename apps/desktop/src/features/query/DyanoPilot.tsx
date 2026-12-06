import { useEffect, useRef, useState } from "react";
import { Bot, Send, Sparkles } from "lucide-react";

type Message = { role: "user" | "assistant"; content: string };
type OpenAIResponse = {
  choices?: { message?: { content?: string | null } }[];
  error?: { message?: string };
};

interface Props {
  query: string;
  tables: string[];
  connectionName?: string;
  region?: string;
  onApply: (query: string) => void;
}

export function DyanoPilot({ query, tables, connectionName, region, onApply }: Props) {
  const [apiKey, setApiKey] = useState("");
  const [model, setModel] = useState("gpt-4o-mini");
  const [prompt, setPrompt] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [messages, busy]);

  async function send() {
    const content = prompt.trim();
    if (!content || !apiKey.trim() || busy) return;

    const nextMessages = [...messages, { role: "user" as const, content }];
    setMessages(nextMessages);
    setPrompt("");
    setBusy(true);
    setError(null);
    try {
      const system = [
        "You are DyanoPilot, an assistant built into NoSQL Studio for DynamoDB.",
        "Help users write and understand DynamoDB PartiQL and NoSQL access patterns. Be concise and explain assumptions.",
        "Use only the supplied table names; do not invent schema details. Ask for key attributes when needed.",
        "Put runnable PartiQL in fenced sql code blocks when generating a query.",
        "Never claim to have run a query or changed data. The user must review and run all suggestions themselves.",
        `Connection: ${connectionName ?? "not connected"}${region ? ` (${region})` : ""}.`,
        `Available tables: ${tables.length ? tables.join(", ") : "none provided"}.`,
        `Current editor query:\n${query || "(empty)"}`,
      ].join("\n\n");
      const response = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey.trim()}`,
        },
        body: JSON.stringify({
          model: model.trim() || "gpt-4o-mini",
          messages: [
            { role: "system", content: system },
            ...nextMessages.slice(-12),
          ],
        }),
      });
      let data: OpenAIResponse;
      try {
        data = await response.json() as OpenAIResponse;
      } catch {
        throw new Error(`OpenAI returned an unreadable response (HTTP ${response.status}).`);
      }
      if (!response.ok) throw new Error(data.error?.message || `OpenAI request failed (HTTP ${response.status}).`);
      const answer = data.choices?.[0]?.message?.content;
      if (typeof answer !== "string" || !answer.trim()) throw new Error("OpenAI returned no answer.");
      setMessages((current) => [...current, { role: "assistant", content: answer }]);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const applyable = (content: string) => {
    const fenced = content.match(/```(?:sql|partiql)\s*([\s\S]*?)```/i);
    return (fenced?.[1] ?? "").trim();
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-2 border-b border-border px-3 py-2">
        <Sparkles size={15} className="text-accent" />
        <span className="font-semibold">DyanoPilot</span>
        <span className="ml-auto text-[11px] text-muted">OpenAI</span>
      </div>
      <div className="space-y-2 border-b border-border p-2">
        <input
          type="password"
          autoComplete="off"
          aria-label="OpenAI API key"
          placeholder="OpenAI API key"
          value={apiKey}
          onChange={(e) => setApiKey(e.target.value)}
          className="w-full"
        />
        <input
          aria-label="OpenAI model"
          placeholder="Model"
          value={model}
          onChange={(e) => setModel(e.target.value)}
          className="w-full"
        />
        <p className="text-[11px] text-muted">Your key stays in memory and is sent only to OpenAI. Chat and editor text are sent to OpenAI too.</p>
      </div>
      <div className="min-h-0 flex-1 space-y-3 overflow-auto p-3" aria-live="polite">
        {messages.length === 0 && (
          <div className="flex gap-2 text-muted">
            <Bot size={16} className="mt-0.5 shrink-0" />
            <p>Ask about DynamoDB or request a PartiQL query. Review suggestions before applying or running them.</p>
          </div>
        )}
        {messages.map((message, index) => {
          const snippet = message.role === "assistant" ? applyable(message.content) : "";
          return (
            <div key={index} className={`rounded border border-border p-2 ${message.role === "user" ? "bg-raised" : "bg-bg/60"}`}>
              <div className="mb-1 text-[11px] font-semibold text-muted">{message.role === "user" ? "You" : "DyanoPilot"}</div>
              <pre className="whitespace-pre-wrap break-words font-sans text-[12px]">{message.content}</pre>
              {snippet && <button onClick={() => onApply(snippet)} className="mt-2 rounded-sm border border-border bg-raised px-2 py-1 hover:bg-border/60">Apply to editor</button>}
            </div>
          );
        })}
        {busy && <div className="text-[12px] text-muted">DyanoPilot is thinking…</div>}
        {error && <div role="alert" className="rounded-sm bg-danger/15 px-2 py-1.5 text-[12px] text-danger">{error}</div>}
        <div ref={end} />
      </div>
      <div className="border-t border-border p-2">
        <textarea
          aria-label="Message DyanoPilot"
          placeholder="Ask DyanoPilot…"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void send();
            }
          }}
          rows={3}
          className="mb-2 w-full resize-y"
        />
        <button onClick={() => void send()} disabled={busy || !apiKey.trim() || !prompt.trim()} className="flex items-center gap-1 rounded-sm bg-accent px-2.5 py-1 text-white">
          <Send size={13} />{busy ? "Sending…" : "Send"}
        </button>
      </div>
    </div>
  );
}
