import { BuryingBeetleError } from "./errors.js";
import type { Decision, Rules, Store } from "./types.js";

export interface CheckStoreOptions {
	/** The store under test. */
	store: Store;
	/**
	 * A scope nothing else uses. Records are written under it and under
	 * `${scope}/other`, with random IDs, and are not cleaned up.
	 */
	scope: string;
}

type Step = {
	id: string;
	version: readonly bigint[];
	kind: "write" | "delete";
	rules?: Partial<Rules>;
	expect: Decision;
};

/**
 * Runs the {@link Store} contract against a real store and throws
 * `nonconformant-store` listing every check that failed. An error the store
 * itself throws is rethrown unchanged.
 *
 * | check | what it sends | expects |
 * | --- | --- | --- |
 * | `first-write` | write v1 | `apply` |
 * | `stale-write` | write v2, then v1 | `stale` |
 * | `equal-version` | write v1, then v1 | `apply` |
 * | `newer-write` | write v1, then v2 | `apply` |
 * | `stale-delete` | write v5, delete v3, then write v5 | `stale`, then `apply` |
 * | `final-tombstone` | write v1, delete v2, then write v3 | `deleted` |
 * | `older-than-tombstone` | delete v3, then write v2 with recreate allowed | `deleted` |
 * | `recreate` | delete v3, then write v3 with recreate allowed | `apply` |
 * | `delete-missing` | delete v1 of an id never written, then write v1 | `apply`, then `deleted` |
 * | `tuple-order` | write [1,2], then [1,1], then [2,0] | `stale`, then `apply` |
 * | `beyond-64-bits` | write 2^64 + 1, then 2^64 | `stale` |
 * | `expiry-edge` | delete at t, write v1 at t + expiry, then t + expiry + 1 | `deleted`, then `apply` |
 * | `shape-mismatch` | write v1, then [1,2] | rejects with `version-shape-mismatch` |
 * | `scopes-apart` | write v5 in one scope, v1 of the same id in another | `apply` |
 * | `concurrent-writes` | write v20 down to v1, all at once; then v19 and v20 | `stale`, then `apply` |
 * | `concurrent-delete` | write v1; delete v3 and write v2 at once; then write v3 | `deleted` |
 */
export async function checkStore(options: CheckStoreOptions): Promise<void> {
	if (
		typeof options !== "object" ||
		options === null ||
		typeof options.store?.advance !== "function"
	) {
		throw new BuryingBeetleError("invalid-options", "checkStore needs { store, scope }");
	}
	if (typeof options.scope !== "string" || options.scope === "") {
		throw new BuryingBeetleError(
			"invalid-options",
			"checkStore needs a scope nothing else uses",
		);
	}
	const { store, scope } = options;
	const run = crypto.randomUUID();
	const failures: string[] = [];
	const base: Rules = { allowRecreate: false, tombstoneExpiry: undefined, now: 1_000_000 };
	const v = (...parts: (number | bigint)[]): readonly bigint[] => parts.map((p) => BigInt(p));

	const send = (step: Step, inScope = scope): Promise<Decision> =>
		store.advance(
			{ scope: inScope, id: `${run}:${step.id}`, version: step.version, kind: step.kind },
			{ ...base, ...step.rules },
		);

	async function sequence(check: string, steps: Step[]): Promise<void> {
		for (const [i, step] of steps.entries()) {
			const got = await send(step);
			if (got !== step.expect) {
				failures.push(
					`${check}: step ${i + 1} returned ${String(got)}, expected ${step.expect}`,
				);
				return;
			}
		}
	}

	const w = (
		id: string,
		version: readonly bigint[],
		expect: Decision,
		rules?: Partial<Rules>,
	): Step => ({ id, version, kind: "write", expect, rules });
	const d = (
		id: string,
		version: readonly bigint[],
		expect: Decision,
		rules?: Partial<Rules>,
	): Step => ({ id, version, kind: "delete", expect, rules });
	const recreate = { allowRecreate: true };

	await sequence("first-write", [w("first-write", v(1), "apply")]);
	await sequence("stale-write", [
		w("stale-write", v(2), "apply"),
		w("stale-write", v(1), "stale"),
	]);
	await sequence("equal-version", [
		w("equal-version", v(1), "apply"),
		w("equal-version", v(1), "apply"),
	]);
	await sequence("newer-write", [
		w("newer-write", v(1), "apply"),
		w("newer-write", v(2), "apply"),
	]);
	await sequence("stale-delete", [
		w("stale-delete", v(5), "apply"),
		d("stale-delete", v(3), "stale"),
		w("stale-delete", v(5), "apply"),
	]);
	await sequence("final-tombstone", [
		w("final-tombstone", v(1), "apply"),
		d("final-tombstone", v(2), "apply"),
		w("final-tombstone", v(3), "deleted"),
	]);
	await sequence("older-than-tombstone", [
		d("older-than-tombstone", v(3), "apply"),
		w("older-than-tombstone", v(2), "deleted", recreate),
	]);
	await sequence("recreate", [
		d("recreate", v(3), "apply"),
		w("recreate", v(3), "apply", recreate),
	]);
	await sequence("delete-missing", [
		d("delete-missing", v(1), "apply"),
		w("delete-missing", v(1), "deleted"),
	]);
	await sequence("tuple-order", [
		w("tuple-order", v(1, 2), "apply"),
		w("tuple-order", v(1, 1), "stale"),
		w("tuple-order", v(2, 0), "apply"),
	]);
	await sequence("beyond-64-bits", [
		w("beyond-64-bits", v(2n ** 64n + 1n), "apply"),
		w("beyond-64-bits", v(2n ** 64n), "stale"),
	]);
	await sequence("expiry-edge", [
		d("expiry-edge", v(5), "apply", { tombstoneExpiry: 1000, now: 1_000_000 }),
		w("expiry-edge", v(1), "deleted", { tombstoneExpiry: 1000, now: 1_001_000 }),
		w("expiry-edge", v(1), "apply", { tombstoneExpiry: 1000, now: 1_001_001 }),
	]);

	await send(w("shape-mismatch", v(1), "apply"));
	try {
		const got = await send(w("shape-mismatch", v(1, 2), "apply"));
		failures.push(
			`shape-mismatch: returned ${String(got)}, expected a version-shape-mismatch rejection`,
		);
	} catch (error) {
		if (!(error instanceof BuryingBeetleError)) throw error;
		if (error.code !== "version-shape-mismatch")
			failures.push(`shape-mismatch: rejected with ${error.code}`);
	}

	await send(w("scopes-apart", v(5), "apply"));
	const other = await send(w("scopes-apart", v(1), "apply"), `${scope}/other`);
	if (other !== "apply")
		failures.push(`scopes-apart: the other scope returned ${String(other)}, expected apply`);

	await Promise.all(
		Array.from({ length: 20 }, (_, i) => send(w("concurrent-writes", v(20 - i), "apply"))),
	);
	await sequence("concurrent-writes", [
		w("concurrent-writes", v(19), "stale"),
		w("concurrent-writes", v(20), "apply"),
	]);

	await send(w("concurrent-delete", v(1), "apply"));
	await Promise.all([
		send(d("concurrent-delete", v(3), "apply")),
		send(w("concurrent-delete", v(2), "apply")),
	]);
	await sequence("concurrent-delete", [w("concurrent-delete", v(3), "deleted")]);

	if (failures.length > 0) {
		throw new BuryingBeetleError(
			"nonconformant-store",
			`store failed ${failures.length} check(s):\n${failures.join("\n")}`,
		);
	}
}
