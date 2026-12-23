import assert from "node:assert/strict";
import { test } from "node:test";
import * as fc from "fast-check";

import { Guard, MemoryStore } from "../index.js";

const events = fc.uniqueArray(
	fc.record({
		version: fc.bigInt({ min: 0n, max: 2n ** 70n }),
		kind: fc.constantFrom("write" as const, "delete" as const),
	}),
	{ minLength: 1, maxLength: 12, selector: (e) => e.version },
);
const endlessNats = fc.iterator(fc.nat(), { minLength: Number.POSITIVE_INFINITY });

test("with recreate allowed and distinct versions, every arrival order ends in the state of the newest event", async () => {
	await fc.assert(
		fc.asyncProperty(events, endlessNats, async (list, seeds) => {
			const shuffled = [...list];
			for (let i = shuffled.length - 1; i > 0; i--) {
				const j = (seeds.next().value as number) % (i + 1);
				[shuffled[i], shuffled[j]] = [
					shuffled[j] as (typeof list)[number],
					shuffled[i] as (typeof list)[number],
				];
			}
			const newest = list.reduce((a, b) => (b.version > a.version ? b : a));
			const guard = new Guard({
				store: new MemoryStore({ maxEntries: 4 }),
				unsafeAllowRecreate: true,
				now: () => 0,
			});
			for (const e of shuffled) await guard.advance({ scope: "s", id: "e", ...e });
			assert.equal(
				await guard.advance({
					scope: "s",
					id: "e",
					version: newest.version,
					kind: newest.kind,
				}),
				"apply",
			);
			if (newest.version > 0n) {
				const older = await guard.advance({
					scope: "s",
					id: "e",
					version: newest.version - 1n,
					kind: "write",
				});
				assert.equal(older, newest.kind === "delete" ? "deleted" : "stale");
			}
			assert.equal(
				await guard.advance({
					scope: "s",
					id: "e",
					version: newest.version + 1n,
					kind: "write",
				}),
				"apply",
			);
		}),
	);
});

test("with writes only, an event is applied exactly when it is newer than or equal to everything before it", async () => {
	await fc.assert(
		fc.asyncProperty(
			fc.array(fc.nat({ max: 50 }), { minLength: 1, maxLength: 30 }),
			async (versions) => {
				const guard = new Guard({
					store: new MemoryStore({ maxEntries: 1 }),
					now: () => 0,
				});
				let high = -1;
				for (const v of versions) {
					const got = await guard.advance({
						scope: "s",
						id: "e",
						version: v,
						kind: "write",
					});
					assert.equal(got, v >= high ? "apply" : "stale");
					high = Math.max(high, v);
				}
			},
		),
	);
});

test("by default, once any delete is applied nothing brings the entity back", async () => {
	await fc.assert(
		fc.asyncProperty(events, async (list) => {
			const guard = new Guard({ store: new MemoryStore({ maxEntries: 1 }), now: () => 0 });
			let deleted = false;
			for (const e of list) {
				const got = await guard.advance({ scope: "s", id: "e", ...e });
				if (deleted) assert.equal(got, "deleted");
				if (got === "apply" && e.kind === "delete") deleted = true;
			}
		}),
	);
});

test("garbage versions are always a clean refusal", async () => {
	const guard = new Guard({ store: new MemoryStore({ maxEntries: 1 }) });
	await fc.assert(
		fc.asyncProperty(
			fc.oneof(
				fc.string(),
				fc.double().filter((d) => !Number.isSafeInteger(d) || d < 0),
				fc.constant(null),
				fc.object(),
				fc.array(fc.string(), { minLength: 1 }),
			),
			async (version) => {
				await assert.rejects(
					guard.advance({
						scope: "s",
						id: "e",
						version: version as never,
						kind: "write",
					}),
					{ name: "BuryingBeetleError" },
				);
			},
		),
	);
});
