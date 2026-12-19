import assert from "node:assert/strict";
import { test } from "node:test";

import {
	checkStore,
	type Decision,
	decide,
	type Rules,
	recordFor,
	type Store,
	type StoredRecord,
	type StoreEvent,
} from "../index.js";
import { refusal } from "./helpers.js";

/** Builds a store from a map and a few deliberate faults, to prove checkStore catches each. */
function faulty(
	fault:
		| "none"
		| "split-read-write"
		| "doubles"
		| "ignore-tombstones"
		| "one-scope"
		| "swallow-mismatch",
): Store {
	const records = new Map<string, StoredRecord>();
	return {
		async advance(event: StoreEvent, rules: Rules): Promise<Decision> {
			const key = fault === "one-scope" ? event.id : `${event.scope}\0${event.id}`;
			let stored = records.get(key);
			if (fault === "split-read-write") await new Promise((resolve) => setImmediate(resolve));
			if (fault === "ignore-tombstones" && stored?.deleted)
				stored = { ...stored, deleted: false };
			let version = event.version;
			if (fault === "doubles") version = version.map((p) => BigInt(Number(p)));
			if (fault === "doubles" && stored !== undefined)
				stored = { ...stored, version: stored.version.map((p) => BigInt(Number(p))) };
			let decision: Decision;
			try {
				decision = decide(stored, { ...event, version }, rules);
			} catch (error) {
				if (fault === "swallow-mismatch") return "stale";
				throw error;
			}
			if (decision === "apply") records.set(key, recordFor(event, rules));
			return decision;
		},
	};
}

test("a correct store passes", async () => {
	await checkStore({ store: faulty("none"), scope: "s" });
});

for (const [fault, check] of [
	["split-read-write", "concurrent-writes"],
	["doubles", "beyond-64-bits"],
	["ignore-tombstones", "final-tombstone"],
	["one-scope", "scopes-apart"],
	["swallow-mismatch", "shape-mismatch"],
] as const) {
	test(`a store with the fault "${fault}" fails, naming ${check}`, async () => {
		await assert.rejects(
			checkStore({ store: faulty(fault), scope: "s" }),
			(error: unknown) =>
				refusal("nonconformant-store")(error) &&
				String((error as Error).message).includes(check),
		);
	});
}

test("an error the store throws is rethrown unchanged", async () => {
	const mine = new Error("db gone");
	await assert.rejects(
		checkStore({
			store: {
				advance: async () => {
					throw mine;
				},
			},
			scope: "s",
		}),
		(error) => error === mine,
	);
});

test("checkStore needs a store and a scope", async () => {
	for (const options of [
		undefined,
		{},
		{ store: faulty("none") },
		{ store: faulty("none"), scope: "" },
		{ scope: "s" },
	]) {
		await assert.rejects(checkStore(options as never), refusal("invalid-options"));
	}
});
