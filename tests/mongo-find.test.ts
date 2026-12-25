import assert from "node:assert/strict";
import { test } from "node:test";
import { BSON, type Document } from "mongodb";
import { MongoFindPages, parseFindDocument, parseFindSort, type DocumentCursor } from "../packages/mongodb-adapter/src/find";

class Cursor implements DocumentCursor {
  closed = false;
  constructor(private docs: Document[]) {}
  async next() { return this.docs.shift() ?? null; }
  async hasNext() { return this.docs.length > 0; }
  async close() { this.closed = true; }
}

test("documents and sort are validated and sort has an identifier tie-breaker", () => {
  assert.deepEqual(parseFindDocument('{"age":{"$gt":20}}', "Filter"), { age: { $gt: 20 } });
  assert.throws(() => parseFindDocument("[]", "Filter"), /JSON document/);
  assert.throws(() => parseFindDocument("{", "Filter"), /valid JSON/);
  assert.throws(() => parseFindSort('{"age":0}'), /1 or -1/);
  assert.deepEqual(parseFindSort('{"age":-1}'), { age: -1, _id: 1 });
  assert.deepEqual(parseFindSort('{"_id":-1}'), { _id: -1 });
});

test("pages retain native BSON values and close at exhaustion", async () => {
  const id = new BSON.ObjectId();
  const cursor = new Cursor([{ _id: id }, { _id: 2 }, { _id: 3 }]);
  const pages = new MongoFindPages();
  const first = await pages.start(cursor, 10, 2);
  assert.deepEqual(first.items[0], { _id: { $oid: id.toHexString() } });
  assert.equal(first.totalShown, 2);
  assert.ok(first.nextToken);
  const second = await pages.next(first.nextToken);
  assert.equal(second.totalShown, 3);
  assert.equal(second.nextToken, null);
  assert.equal(second.truncated, false);
  assert.equal(cursor.closed, true);
  await assert.rejects(pages.next(first.nextToken), /expired/);
});

test("limit indicates truncation and explicit close releases a cursor", async () => {
  const pages = new MongoFindPages();
  const cursor = new Cursor([{ n: 1 }, { n: 2 }, { n: 3 }]);
  const first = await pages.start(cursor, 2, 1);
  const second = await pages.next(first.nextToken!);
  assert.equal(second.truncated, true);
  assert.equal(second.nextToken, null);
  assert.equal(cursor.closed, true);
  const other = new Cursor([{ n: 1 }, { n: 2 }]);
  const page = await pages.start(other, 10, 1);
  await pages.close(page.nextToken!);
  assert.equal(other.closed, true);
});

test("cursor errors release resources", async () => {
  const cursor = new Cursor([]);
  cursor.next = async () => { throw new Error("invalid stage"); };
  await assert.rejects(new MongoFindPages().start(cursor, 10, 2), /invalid stage/);
  assert.equal(cursor.closed, true);
});
