export const DEFAULT_PROVIDER_TIMEOUT_MS = 30_000;

export const getProviderTimeoutMs = (value: string | undefined): number => {
  const text = value?.trim();
  if (!text) return DEFAULT_PROVIDER_TIMEOUT_MS;
  if (!/^\d+$/.test(text)) return DEFAULT_PROVIDER_TIMEOUT_MS;
  const parsed = Number(text);
  return Number.isSafeInteger(parsed) && parsed >= 100 && parsed <= 600_000
    ? parsed
    : DEFAULT_PROVIDER_TIMEOUT_MS;
};

export class ProviderTimeoutError extends Error {
  constructor(provider: string) {
    super(`${provider} request timed out.`);
    this.name = "ProviderTimeoutError";
  }
}

export const fetchWithTimeout = async (
  provider: string,
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> => {
  const controller = new AbortController();
  const externalSignal = init.signal;
  const abortFromExternal = () => controller.abort(externalSignal?.reason);
  if (externalSignal?.aborted) abortFromExternal();
  else externalSignal?.addEventListener("abort", abortFromExternal, { once: true });

  const timeout = setTimeout(() => controller.abort(new ProviderTimeoutError(provider)), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (error) {
    if (controller.signal.aborted) {
      const reason = controller.signal.reason;
      if (reason instanceof ProviderTimeoutError) throw reason;
      if (error instanceof DOMException && error.name === "AbortError") throw new ProviderTimeoutError(provider);
    }
    throw error;
  } finally {
    clearTimeout(timeout);
    externalSignal?.removeEventListener("abort", abortFromExternal);
  }
};
