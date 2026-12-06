import type { Item } from "@nosql-studio/shared-types";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value) && !Buffer.isBuffer(value);

function cstring(value: string): Buffer {
  if (value.includes("\0")) throw new Error("BSON field names cannot contain null bytes.");
  return Buffer.concat([Buffer.from(value, "utf8"), Buffer.from([0])]);
}

function bsonDocument(value: Record<string, unknown>): Buffer {
  const elements: Buffer[] = [];
  for (const [name, raw] of Object.entries(value)) {
    if (raw === undefined) throw new Error(`BSON does not support undefined at "${name}".`);
    if (isRecord(raw) && Object.keys(raw).length === 1 && typeof raw.$binary === "string") {
      const binary = Buffer.from(raw.$binary, "base64");
      const body = Buffer.allocUnsafe(5 + binary.length);
      body.writeInt32LE(binary.length, 0);
      body[4] = 0;
      binary.copy(body, 5);
      elements.push(Buffer.concat([Buffer.from([0x05]), cstring(name), body]));
    } else if (raw === null) {
      elements.push(Buffer.concat([Buffer.from([0x0a]), cstring(name)]));
    } else if (typeof raw === "string") {
      const value = Buffer.from(raw, "utf8");
      const body = Buffer.allocUnsafe(4 + value.length + 1);
      body.writeInt32LE(value.length + 1, 0);
      value.copy(body, 4);
      body[body.length - 1] = 0;
      elements.push(Buffer.concat([Buffer.from([0x02]), cstring(name), body]));
    } else if (typeof raw === "number") {
      if (!Number.isFinite(raw)) throw new Error(`BSON cannot represent a non-finite number at "${name}".`);
      const body = Buffer.allocUnsafe(8);
      body.writeDoubleLE(raw);
      elements.push(Buffer.concat([Buffer.from([0x01]), cstring(name), body]));
    } else if (typeof raw === "boolean") {
      elements.push(Buffer.concat([Buffer.from([0x08]), cstring(name), Buffer.from([raw ? 1 : 0])])); 
    } else if (Array.isArray(raw)) {
      const indexed = Object.fromEntries(raw.map((item, index) => [String(index), item]));
      elements.push(Buffer.concat([Buffer.from([0x04]), cstring(name), bsonDocument(indexed)]));
    } else if (isRecord(raw)) {
      elements.push(Buffer.concat([Buffer.from([0x03]), cstring(name), bsonDocument(raw)]));
    } else {
      throw new Error(`Unsupported BSON value at "${name}".`);
    }
  }
  const size = 4 + elements.reduce((sum, item) => sum + item.length, 0) + 1;
  if (size > 16 * 1024 * 1024) throw new Error("A BSON document exceeds the 16 MB BSON limit.");
  const result = Buffer.allocUnsafe(size);
  result.writeInt32LE(size, 0);
  let offset = 4;
  for (const element of elements) {
    element.copy(result, offset);
    offset += element.length;
  }
  result[offset] = 0;
  return result;
}

export function encodeBsonDocument(item: Item): Buffer {
  return bsonDocument(item);
}

function readCString(buffer: Buffer, offset: number, end: number): { value: string; next: number } {
  const zero = buffer.indexOf(0, offset);
  if (zero < 0 || zero >= end) throw new Error("Invalid BSON field name.");
  return { value: buffer.toString("utf8", offset, zero), next: zero + 1 };
}

function readDocument(buffer: Buffer, offset: number, limit = buffer.length, depth = 0): { value: Record<string, unknown>; next: number } {
  if (depth > 64) throw new Error("BSON document nesting exceeds 64 levels.");
  if (offset + 4 > limit) throw new Error("Truncated BSON document header.");
  const length = buffer.readInt32LE(offset);
  const end = offset + length;
  if (length < 5 || length > 16 * 1024 * 1024 || end > limit) throw new Error("Invalid or truncated BSON document length.");
  const value: Record<string, unknown> = {};
  let cursor = offset + 4;
  while (cursor < end - 1) {
    const type = buffer[cursor++];
    const field = readCString(buffer, cursor, end - 1);
    cursor = field.next;
    switch (type) {
      case 0x01:
        if (cursor + 8 > end - 1) throw new Error("Truncated BSON number.");
        value[field.value] = buffer.readDoubleLE(cursor);
        cursor += 8;
        break;
      case 0x02: {
        if (cursor + 4 > end - 1) throw new Error("Truncated BSON string length.");
        const size = buffer.readInt32LE(cursor);
        cursor += 4;
        if (size < 1 || cursor + size > end - 1 || buffer[cursor + size - 1] !== 0) throw new Error("Invalid BSON string.");
        value[field.value] = buffer.toString("utf8", cursor, cursor + size - 1);
        cursor += size;
        break;
      }
      case 0x03:
      case 0x04: {
        const nested = readDocument(buffer, cursor, end - 1, depth + 1);
        cursor = nested.next;
        value[field.value] = type === 0x03
          ? nested.value
          : Object.keys(nested.value).sort((a, b) => Number(a) - Number(b)).map((key) => nested.value[key]);
        break;
      }
      case 0x05: {
        if (cursor + 5 > end - 1) throw new Error("Truncated BSON binary value.");
        const size = buffer.readInt32LE(cursor);
        cursor += 4;
        cursor++; // Binary subtype has no DynamoDB equivalent.
        if (size < 0 || cursor + size > end - 1) throw new Error("Invalid BSON binary length.");
        value[field.value] = { $binary: buffer.subarray(cursor, cursor + size).toString("base64") };
        cursor += size;
        break;
      }
      case 0x08:
        if (cursor >= end - 1 || (buffer[cursor] !== 0 && buffer[cursor] !== 1)) throw new Error("Invalid BSON boolean.");
        value[field.value] = buffer[cursor++] === 1;
        break;
      case 0x0a:
        value[field.value] = null;
        break;
      case 0x10:
        if (cursor + 4 > end - 1) throw new Error("Truncated BSON integer.");
        value[field.value] = buffer.readInt32LE(cursor);
        cursor += 4;
        break;
      case 0x12: {
        if (cursor + 8 > end - 1) throw new Error("Truncated BSON long integer.");
        const number = buffer.readBigInt64LE(cursor);
        if (number > BigInt(Number.MAX_SAFE_INTEGER) || number < BigInt(Number.MIN_SAFE_INTEGER)) {
          throw new Error("BSON 64-bit integers outside JavaScript's safe range cannot be represented losslessly.");
        }
        value[field.value] = Number(number);
        cursor += 8;
        break;
      }
      default:
        throw new Error(`Unsupported BSON element type 0x${type.toString(16)}.`);
    }
  }
  if (cursor !== end - 1 || buffer[cursor] !== 0) throw new Error("Invalid BSON document terminator.");
  return { value, next: end };
}

export function decodeBsonDocument(buffer: Buffer, offset = 0): { item: Item; next: number } {
  const document = readDocument(buffer, offset);
  return { item: document.value, next: document.next };
}

const quoteString = (value: string) => `'${value.replace(/'/g, "''")}'`;
const quoteIdentifier = (value: string) => `"${value.replace(/"/g, '""')}"`;

function partiqlValue(value: unknown): string {
  if (value === null) return "NULL";
  if (typeof value === "string") return quoteString(value);
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("PartiQL cannot represent a non-finite number.");
    return String(value);
  }
  if (Array.isArray(value)) return `[${value.map(partiqlValue).join(", ")}]`;
  if (isRecord(value)) {
    if (Object.keys(value).length === 1 && typeof value.$binary === "string") {
      throw new Error("DynamoDB binary attributes cannot be represented in PartiQL SQL export; use BSON or JSON.");
    }
    if (Object.keys(value).length === 1 && Array.isArray(value.$set)) {
      const members = value.$set;
      if (!members.length) throw new Error("DynamoDB cannot store empty sets, so an empty set has no PartiQL representation.");
      const firstType = typeof members[0];
      if ((firstType !== "string" && firstType !== "number") || members.some((member) => typeof member !== firstType)) {
        throw new Error("PartiQL export supports only homogeneous string and number sets.");
      }
      return `<<${members.map(partiqlValue).join(", ")}>>`;
    }
    return `{${Object.entries(value).map(([key, member]) => `${quoteString(key)} : ${partiqlValue(member)}`).join(", ")}}`;
  }
  throw new Error("PartiQL cannot represent this item value.");
}

export function encodePartiqlInsert(table: string, item: Item): string {
  return `INSERT INTO ${quoteIdentifier(table)} VALUE ${partiqlValue(item)};\n`;
}

class PartiqlValueParser {
  private offset = 0;
  constructor(private readonly text: string) {}

  parseItem(): Item {
    const value = this.parseValue(0);
    this.space();
    if (this.offset !== this.text.length || !isRecord(value)) throw new Error("PartiQL INSERT value must be one map/tuple.");
    return value;
  }

  private space() {
    while (/\s/.test(this.text[this.offset] ?? "")) this.offset++;
  }

  private take(token: string): boolean {
    this.space();
    if (!this.text.startsWith(token, this.offset)) return false;
    this.offset += token.length;
    return true;
  }

  private expect(token: string) {
    if (!this.take(token)) throw new Error(`Expected "${token}" in PartiQL value.`);
  }

  private string(): string {
    this.expect("'");
    let result = "";
    while (this.offset < this.text.length) {
      const ch = this.text[this.offset++];
      if (ch !== "'") { result += ch; continue; }
      if (this.text[this.offset] === "'") { this.offset++; result += "'"; continue; }
      return result;
    }
    throw new Error("Unterminated string in PartiQL value.");
  }

  private parseValue(depth: number): unknown {
    if (depth > 64) throw new Error("PartiQL item nesting exceeds 64 levels.");
    this.space();
    if (this.text[this.offset] === "'") return this.string();
    if (this.take("{")) {
      const result: Record<string, unknown> = {};
      if (this.take("}")) return result;
      for (;;) {
        const key = this.string();
        this.expect(":");
        result[key] = this.parseValue(depth + 1);
        if (this.take("}")) return result;
        this.expect(",");
      }
    }
    if (this.take("[")) {
      const result: unknown[] = [];
      if (this.take("]")) return result;
      for (;;) {
        result.push(this.parseValue(depth + 1));
        if (this.take("]")) return result;
        this.expect(",");
      }
    }
    if (this.take("<<")) {
      const result: unknown[] = [];
      if (this.take(">>")) throw new Error("DynamoDB sets cannot be empty.");
      for (;;) {
        result.push(this.parseValue(depth + 1));
        if (this.take(">>")) return { $set: result };
        this.expect(",");
      }
    }
    const remaining = this.text.slice(this.offset);
    const keyword = /^(TRUE|FALSE|NULL)\b/i.exec(remaining);
    if (keyword) {
      this.offset += keyword[0].length;
      return keyword[0].toUpperCase() === "NULL" ? null : keyword[0].toUpperCase() === "TRUE";
    }
    const number = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/.exec(remaining);
    if (number) {
      this.offset += number[0].length;
      const parsed = Number(number[0]);
      if (!Number.isFinite(parsed)) throw new Error("PartiQL number is outside the supported numeric range.");
      return parsed;
    }
    throw new Error("Unsupported PartiQL value. Import accepts scalar, map, list, and string/number set literals.");
  }
}

export function parsePartiqlInsert(statement: string, expectedTable: string): Item {
  const match = /^\s*INSERT\s+INTO\s+"((?:[^"]|"")*)"\s+VALUE\s+([\s\S]*?)\s*;?\s*$/i.exec(statement);
  if (!match) throw new Error("SQL import accepts one DynamoDB PartiQL INSERT INTO … VALUE statement per line.");
  const table = match[1].replace(/""/g, '"');
  if (table !== expectedTable) throw new Error(`SQL statement targets "${table}", not the selected table "${expectedTable}".`);
  return new PartiqlValueParser(match[2]).parseItem();
}
