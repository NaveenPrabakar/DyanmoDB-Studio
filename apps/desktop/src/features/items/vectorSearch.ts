export function parseVectorInput(text: string): number[] {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error("Embedding must be valid JSON, e.g. [0.12, 0.85, 0.44].");
  }
  const isFiniteNumber = (entry: unknown): entry is number => typeof entry === "number" && Number.isFinite(entry);
  if (!Array.isArray(value) || value.length === 0 || value.length > 4096 ||
      !value.every(isFiniteNumber)) {
    throw new Error("Embedding must be a non-empty JSON array of up to 4096 finite numbers.");
  }
  return value;
}
