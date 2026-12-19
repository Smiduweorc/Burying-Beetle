import assert from "node:assert/strict";
import { test } from "node:test";

import { checkStore, MemoryStore } from "../index.js";
import { ev, refusal, rules } from "./helpers.js";

test("MemoryStore passes the store contract", async () => {
	await checkStore({ store: new MemoryStore({ maxEntries: 1000 }), scope: "conformance" });
});

test("maxEntries is required and must be a positive integer", () => {
	for (const options of [
		undefined,
		{},
		{ maxEntries: 0 },
		{ maxEntries: -1 },
		{ maxEntries: 1.5 },
		{ maxEntries: Number.POSITIVE_INFINITY },
		{ maxEntries: "10" },
	]) {
		assert.throws(
			() => new MemoryStore(options as never),
			refusal("invalid-options"),
			JSON.stringify(options),
		);
	}
});

test("a full store refuses a new entity rather than evicting one, so no tombstone is ever lost", async () => {
	const store = new MemoryStore({ maxEntries: 2 });
	await store.advance({ ...ev(1, "delete"), id: "a" }, rules());
	await store.advance({ ...ev(1), id: "b" }, rules());
	assert.equal(store.size, 2);
	await assert.rejects(store.advance({ ...ev(1), id: "c" }, rules()), refusal("store-full"));
	assert.equal(await store.advance({ ...ev(9), id: "a" }, rules()), "deleted");
});

test("a full store still advances entities it already holds", async () => {
	const store = new MemoryStore({ maxEntries: 1 });
	await store.advance(ev(1), rules());
	assert.equal(await store.advance(ev(2), rules()), "apply");
	assert.equal(await store.advance(ev(1), rules()), "stale");
	assert.equal(store.size, 1);
});

test("a stale or deleted answer never takes a slot", async () => {
	const store = new MemoryStore({ maxEntries: 1 });
	await store.advance(ev(5), rules());
	await store.advance(ev(4), rules());
	assert.equal(store.size, 1);
});

test("when full, expired tombstones are dropped to make room, and live records never are", async () => {
	const store = new MemoryStore({ maxEntries: 2 });
	await store.advance({ ...ev(1, "delete"), id: "old" }, rules({ now: 0 }));
	await store.advance({ ...ev(1), id: "live" }, rules({ now: 0 }));
	const later = rules({ tombstoneExpiry: 100, now: 101 });
	assert.equal(await store.advance({ ...ev(1), id: "new" }, later), "apply");
	assert.equal(store.size, 2);
	assert.equal(await store.advance({ ...ev(0), id: "live" }, later), "stale");
	await assert.rejects(store.advance({ ...ev(1), id: "another" }, later), refusal("store-full"));
});

test("a tombstone exactly at the expiry is not dropped to make room", async () => {
	const store = new MemoryStore({ maxEntries: 1 });
	await store.advance({ ...ev(1, "delete"), id: "old" }, rules({ now: 0 }));
	await assert.rejects(
		store.advance({ ...ev(1), id: "new" }, rules({ tombstoneExpiry: 100, now: 100 })),
		refusal("store-full"),
	);
});

test("the same id in two scopes is two entities", async () => {
	const store = new MemoryStore({ maxEntries: 10 });
	await store.advance({ ...ev(5), scope: "a" }, rules());
	assert.equal(await store.advance({ ...ev(1), scope: "b" }, rules()), "apply");
	assert.equal(store.size, 2);
});
