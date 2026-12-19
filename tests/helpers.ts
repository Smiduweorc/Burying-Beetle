import assert from "node:assert/strict";

import {
	BuryingBeetleError,
	type BuryingBeetleErrorCode,
	type Rules,
	type StoreEvent,
} from "../index.js";

/** Asserts a refusal is one of ours and says which one. */
export function refusal(code: BuryingBeetleErrorCode): (error: unknown) => true {
	return (error: unknown) => {
		assert.ok(
			error instanceof BuryingBeetleError,
			`expected a BuryingBeetleError, received ${String(error)}`,
		);
		assert.equal(error.code, code, error.message);
		assert.ok(error.message.startsWith("burying-beetle: "));
		return true;
	};
}

export const rules = (overrides: Partial<Rules> = {}): Rules => ({
	allowRecreate: false,
	tombstoneExpiry: undefined,
	now: 1_000_000,
	...overrides,
});

export const ev = (version: number | number[], kind: "write" | "delete" = "write"): StoreEvent => ({
	scope: "s",
	id: "e",
	version: (Array.isArray(version) ? version : [version]).map((n) => BigInt(n)),
	kind,
});

export const live = (
	version: number | number[],
): { version: readonly bigint[]; deleted: false; deletedAt: undefined } => ({
	version: (Array.isArray(version) ? version : [version]).map((n) => BigInt(n)),
	deleted: false,
	deletedAt: undefined,
});

export const tomb = (
	version: number,
	deletedAt = 1_000_000,
): { version: readonly bigint[]; deleted: true; deletedAt: number } => ({
	version: [BigInt(version)],
	deleted: true,
	deletedAt,
});
