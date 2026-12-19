import assert from "node:assert/strict";
import { test } from "node:test";

import { decide, recordFor } from "../index.js";
import { ev, live, refusal, rules, tomb } from "./helpers.js";

// One test per row of the table in decide's doc comment, then the edges.

test("nothing stored: a write applies", () => {
	assert.equal(decide(undefined, ev(1), rules()), "apply");
});

test("nothing stored: a delete applies, so a delete that arrives first still leaves a tombstone", () => {
	assert.equal(decide(undefined, ev(1, "delete"), rules()), "apply");
});

test("live at v: an older write is stale", () => {
	assert.equal(decide(live(5), ev(4), rules()), "stale");
});

test("live at v: an older delete is stale", () => {
	assert.equal(decide(live(5), ev(4, "delete"), rules()), "stale");
});

test("live at v: the same version applies, so a sender's retry is applied again", () => {
	assert.equal(decide(live(5), ev(5), rules()), "apply");
});

test("live at v: a newer write or delete applies", () => {
	assert.equal(decide(live(5), ev(6), rules()), "apply");
	assert.equal(decide(live(5), ev(6, "delete"), rules()), "apply");
});

test("tombstone at v: an older event is deleted", () => {
	assert.equal(decide(tomb(5), ev(4), rules()), "deleted");
	assert.equal(decide(tomb(5), ev(4), rules({ allowRecreate: true })), "deleted");
});

test("tombstone at v: the same or a newer write is deleted by default", () => {
	assert.equal(decide(tomb(5), ev(5), rules()), "deleted");
	assert.equal(decide(tomb(5), ev(6), rules()), "deleted");
	assert.equal(decide(tomb(5), ev(6, "delete"), rules()), "deleted");
});

test("tombstone at v: the same or a newer event applies when recreate is allowed", () => {
	assert.equal(decide(tomb(5), ev(5), rules({ allowRecreate: true })), "apply");
	assert.equal(decide(tomb(5), ev(6), rules({ allowRecreate: true })), "apply");
	assert.equal(decide(tomb(5), ev(6, "delete"), rules({ allowRecreate: true })), "apply");
});

test("a tombstone past its expiry counts as nothing stored, so even an older event applies", () => {
	assert.equal(decide(tomb(5, 0), ev(1), rules({ tombstoneExpiry: 1000, now: 1001 })), "apply");
});

test("the expiry edge is inclusive: a tombstone exactly expiry old still holds", () => {
	assert.equal(decide(tomb(5, 0), ev(1), rules({ tombstoneExpiry: 1000, now: 1000 })), "deleted");
	assert.equal(decide(tomb(5, 0), ev(1), rules({ tombstoneExpiry: 1000, now: 999 })), "deleted");
});

test("without an expiry a tombstone holds however old it is", () => {
	assert.equal(decide(tomb(5, 0), ev(6), rules({ now: Number.MAX_SAFE_INTEGER })), "deleted");
});

test("a tombstone from the future, after the clock went backwards, holds", () => {
	assert.equal(decide(tomb(5, 5000), ev(6), rules({ tombstoneExpiry: 1000, now: 0 })), "deleted");
});

test("expiry never applies to a live record", () => {
	assert.equal(
		decide(live(5), ev(4), rules({ tombstoneExpiry: 1, now: Number.MAX_SAFE_INTEGER })),
		"stale",
	);
});

test("tuples compare left to right", () => {
	assert.equal(decide(live([1, 2]), ev([1, 1]), rules()), "stale");
	assert.equal(decide(live([1, 2]), ev([1, 3]), rules()), "apply");
	assert.equal(decide(live([1, 9]), ev([2, 0]), rules()), "apply");
	assert.equal(decide(live([2, 0]), ev([1, 9]), rules()), "stale");
	assert.equal(decide(live([1, 2]), ev([1, 2]), rules()), "apply");
});

test("versions beyond 2^64 compare exactly", () => {
	const big = { version: [2n ** 64n + 1n], deleted: false, deletedAt: undefined };
	assert.equal(decide(big, { ...ev(0), version: [2n ** 64n] }, rules()), "stale");
	assert.equal(decide(big, { ...ev(0), version: [2n ** 64n + 1n] }, rules()), "apply");
});

test("a tuple of a different length is version-shape-mismatch, naming the entity", () => {
	assert.throws(() => decide(live(1), ev([1, 0]), rules()), refusal("version-shape-mismatch"));
	assert.throws(
		() => decide(live([1, 0]), ev(1), rules()),
		(error: unknown) =>
			refusal("version-shape-mismatch")(error) &&
			(error as { entity: unknown }).entity !== undefined,
	);
});

test("a different length against an expired tombstone applies, since nothing counts as stored", () => {
	assert.equal(decide(tomb(5, 0), ev([1, 1]), rules({ tombstoneExpiry: 10, now: 11 })), "apply");
});

test("recordFor writes a live record for a write and a dated tombstone for a delete", () => {
	assert.deepEqual(recordFor(ev(3), rules({ now: 42 })), {
		version: [3n],
		deleted: false,
		deletedAt: undefined,
	});
	assert.deepEqual(recordFor(ev(3, "delete"), rules({ now: 42 })), {
		version: [3n],
		deleted: true,
		deletedAt: 42,
	});
});

test("recordFor copies the version, so changing the event afterwards cannot change a stored record", () => {
	const event = ev([1, 2]);
	const record = recordFor(event, rules());
	(event.version as bigint[])[0] = 99n;
	assert.deepEqual(record.version, [1n, 2n]);
});
