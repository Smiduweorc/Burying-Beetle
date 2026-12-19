import assert from "node:assert/strict";
import { test } from "node:test";

import {
	Guard,
	type GuardOptions,
	MemoryStore,
	type Rules,
	type Store,
	type StoreEvent,
} from "../index.js";
import { refusal } from "./helpers.js";

const store = (): MemoryStore => new MemoryStore({ maxEntries: 100 });
const guard = (options: Partial<GuardOptions> = {}): Guard =>
	new Guard({ store: store(), now: () => 1_000_000, ...options });
const event = { scope: "github", id: "I_1", version: 1, kind: "write" } as const;

/** A store that records what it was sent and answers apply. */
function spy(): Store & { calls: [StoreEvent, Rules][] } {
	const calls: [StoreEvent, Rules][] = [];
	return {
		calls,
		advance: async (e, r) => {
			calls.push([e, r]);
			return "apply";
		},
	};
}

test("the defaults are strict: no recreate, no expiry, clock from Date.now", async () => {
	const s = spy();
	const before = Date.now();
	await new Guard({ store: s }).advance(event);
	const [, r] = s.calls[0] as [StoreEvent, Rules];
	assert.equal(r.allowRecreate, false);
	assert.equal(r.tombstoneExpiry, undefined);
	assert.ok(r.now >= before && r.now <= Date.now());
});

test("the store receives the event normalized to bigint parts", async () => {
	const s = spy();
	await new Guard({ store: s }).advance({
		scope: "a",
		id: "b",
		version: [3, 4n],
		kind: "delete",
	});
	assert.deepEqual(s.calls[0]?.[0], { scope: "a", id: "b", version: [3n, 4n], kind: "delete" });
});

test("the unsafe options reach the store as rules", async () => {
	const s = spy();
	await new Guard({
		store: s,
		unsafeAllowRecreate: true,
		unsafeTombstoneExpiry: 5000,
		now: () => 7,
	}).advance(event);
	assert.deepEqual(s.calls[0]?.[1], { allowRecreate: true, tombstoneExpiry: 5000, now: 7 });
});

test("options are validated", () => {
	const bad: unknown[] = [
		undefined,
		null,
		{},
		{ store: {} },
		{ store: { advance: 1 } },
		{ store: store(), unsafeAllowRecreate: false },
		{ store: store(), unsafeAllowRecreate: "yes" },
		{ store: store(), unsafeTombstoneExpiry: 0 },
		{ store: store(), unsafeTombstoneExpiry: -1 },
		{ store: store(), unsafeTombstoneExpiry: 1.5 },
		{ store: store(), unsafeTombstoneExpiry: Number.NaN },
		{ store: store(), unsafeTombstoneExpiry: Number.POSITIVE_INFINITY },
		{ store: store(), now: 5 },
		{ store: store(), unsafeAllowRecreation: true },
	];
	for (const options of bad) {
		assert.throws(
			() => new Guard(options as GuardOptions),
			refusal("invalid-options"),
			JSON.stringify(options),
		);
	}
});

test("a misspelled option is named in the refusal", () => {
	assert.throws(
		() => new Guard({ store: store(), unsafeTombstoneExpire: 5 } as never),
		/unknown key "unsafeTombstoneExpire"/,
	);
});

test("events are validated before the store is touched", async () => {
	const s = spy();
	const g = new Guard({ store: s });
	const bad: unknown[] = [
		undefined,
		{ ...event, scope: "" },
		{ ...event, scope: 1 },
		{ ...event, id: "" },
		{ ...event, id: undefined },
		{ ...event, kind: "update" },
		{ ...event, version: -1 },
		{ ...event, version: 1.5 },
		{ ...event, version: Number.MAX_SAFE_INTEGER + 1 },
		{ ...event, version: Number.NaN },
		{ ...event, version: -1n },
		{ ...event, version: [] },
		{ ...event, version: "2026-11-29T00:00:00Z" },
		{ ...event, version: [1, "2"] },
		{ ...event, version: undefined },
		{ ...event, versoin: 1 },
	];
	for (const e of bad) {
		await assert.rejects(
			g.advance(e as never),
			refusal("invalid-event"),
			String(JSON.stringify(e, (_, x) => (typeof x === "bigint" ? `${x}n` : x))),
		);
	}
	assert.equal(s.calls.length, 0);
});

test("versions at the edges are accepted: zero, the largest safe integer, and a bigint beyond it", async () => {
	const g = guard();
	assert.equal(await g.advance({ ...event, id: "zero", version: 0 }), "apply");
	assert.equal(
		await g.advance({ ...event, id: "max", version: Number.MAX_SAFE_INTEGER }),
		"apply",
	);
	assert.equal(
		await g.advance({ ...event, id: "max", version: BigInt(Number.MAX_SAFE_INTEGER) + 1n }),
		"apply",
	);
	assert.equal(
		await g.advance({ ...event, id: "max", version: Number.MAX_SAFE_INTEGER }),
		"stale",
	);
});

test("a number and the same bigint are the same version", async () => {
	const g = guard();
	await g.advance({ ...event, version: 7 });
	assert.equal(await g.advance({ ...event, version: 7n }), "apply");
	assert.equal(await g.advance({ ...event, version: 6n }), "stale");
});

test("an error from the store is rethrown unchanged", async () => {
	const mine = new Error("connection reset");
	const g = new Guard({
		store: {
			advance: async () => {
				throw mine;
			},
		},
	});
	await assert.rejects(g.advance(event), (error) => error === mine);
});

test("a store that answers something other than a decision is nonconformant-store", async () => {
	const g = new Guard({ store: { advance: async () => "ok" as never } });
	await assert.rejects(g.advance(event), refusal("nonconformant-store"));
});

test("a clock that returns a non-number is refused rather than written into a tombstone", async () => {
	await assert.rejects(
		guard({ now: () => Number.NaN }).advance(event),
		refusal("invalid-options"),
	);
});

test("unsafeAllowRecreate brings a deleted entity back at or above the delete's version", async () => {
	const g = guard({ unsafeAllowRecreate: true });
	await g.advance({ ...event, version: 3, kind: "delete" });
	assert.equal(await g.advance({ ...event, version: 2 }), "deleted");
	assert.equal(await g.advance({ ...event, version: 3 }), "apply");
});

test("unsafeTombstoneExpiry lets anything through once the tombstone is older than it", async () => {
	let now = 0;
	const g = guard({ unsafeTombstoneExpiry: 1000, now: () => now });
	await g.advance({ ...event, version: 9, kind: "delete" });
	now = 1000;
	assert.equal(await g.advance({ ...event, version: 1 }), "deleted");
	now = 1001;
	assert.equal(await g.advance({ ...event, version: 1 }), "apply");
});
