import { BSON, type Document } from "mongodb";

export function parsePipeline(text: string): Document[] {
  let pipeline: unknown;
  try { pipeline = BSON.EJSON.parse(text); }
  catch { throw new Error("Pipeline must be a valid JSON or Extended JSON array."); }
  if (!Array.isArray(pipeline)) throw new Error("Pipeline must be an array of stages.");
  if (pipeline.length > 100) throw new Error("A pipeline can contain at most 100 stages.");
  for (const [i, stage] of pipeline.entries()) {
    if (!stage || typeof stage !== "object" || Object.getPrototypeOf(stage) !== Object.prototype) {
      throw new Error(`Stage ${i + 1} must be a document with one operator.`);
    }
    const keys = Object.keys(stage);
    if (keys.length !== 1 || !keys[0].startsWith("$")) {
      throw new Error(`Stage ${i + 1} must contain exactly one stage operator.`);
    }
    if (keys[0] === "$out" || keys[0] === "$merge") {
      throw new Error(`Stage ${i + 1} (${keys[0]}) writes data and is unavailable in the aggregation viewer.`);
    }
  }
  return pipeline as Document[];
}
