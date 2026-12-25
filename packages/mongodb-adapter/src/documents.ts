import { BSON, type Document } from "mongodb";
const { EJSON } = BSON;

export function parseDocument(text: string, label: string): Document {
  let value: unknown;
  try { value = EJSON.parse(text, { relaxed: false }); }
  catch { throw new Error(`${label} must be valid JSON or Extended JSON.`); }
  if (!value || typeof value !== "object" || Object.getPrototypeOf(value) !== Object.prototype) {
    throw new Error(`${label} must be a document.`);
  }
  return value as Document;
}

export function parseIdentifier(text: string): unknown {
  try { return EJSON.parse(text, { relaxed: false }); }
  catch { throw new Error("Invalid MongoDB document identifier."); }
}

export const documentText = (doc: Document) => EJSON.stringify(doc, null, 2, { relaxed: false });
export const sameIdentifier = (a: unknown, b: unknown) =>
  EJSON.stringify(a, { relaxed: false }) === EJSON.stringify(b, { relaxed: false });

export function originalFilter(original: Document): Document {
  if (!Object.hasOwn(original, "_id")) throw new Error("The original document must include _id.");
  return { _id: { $eq: original._id }, $expr: { $eq: ["$$ROOT", { $literal: original }] } };
}
