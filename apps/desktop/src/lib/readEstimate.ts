export function estimateReadCapacity(sizeBytes?: number) {
  if (sizeBytes == null || !Number.isFinite(sizeBytes) || sizeBytes < 0) return null;
  return Math.ceil(sizeBytes / 8192);
}
