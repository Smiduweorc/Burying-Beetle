import { BuryingBeetleError } from "./errors.js";

/** One component of a version: a non-negative integer. */
export type VersionPart = number | bigint;

/**
 * An event's version: a non-negative integer, or a tuple of them compared left
 * to right. Every event for one entity must use the same tuple length.
 *
 * Strings are not versions. Postgres orders them by collation and JavaScript
 * by UTF-16 code units, so the store and this package could disagree. Turn an
 * ISO date into a number with `Date.parse` first.
 */
export type Version = VersionPart | readonly VersionPart[];

/**
 * Turns a version into the form stores receive: a non-empty array of
 * `bigint`. Throws `invalid-event` for anything that is not a version.
 */
export function normalize(version: unknown): readonly bigint[] {
	const parts = Array.isArray(version) ? version : [version];
	if (parts.length === 0)
		throw new BuryingBeetleError("invalid-event", "version must not be an empty tuple");
	return parts.map((part: unknown) => {
		if (typeof part === "bigint") {
			if (part < 0n)
				throw new BuryingBeetleError("invalid-event", "version parts must not be negative");
			return part;
		}
		if (typeof part === "number") {
			if (!Number.isSafeInteger(part) || part < 0) {
				throw new BuryingBeetleError(
					"invalid-event",
					`version parts must be non-negative safe integers or bigint, received ${String(part)}; pass a bigint for larger values`,
				);
			}
			return BigInt(part);
		}
		throw new BuryingBeetleError(
			"invalid-event",
			`version parts must be numbers or bigints, received ${typeof part}`,
		);
	});
}

/**
 * Compares two normalized versions of the same length: negative, zero or
 * positive. Returns `undefined` when the lengths differ, which the caller
 * turns into `version-shape-mismatch`.
 */
export function compare(a: readonly bigint[], b: readonly bigint[]): number | undefined {
	if (a.length !== b.length) return undefined;
	for (let i = 0; i < a.length; i++) {
		const x = a[i] as bigint;
		const y = b[i] as bigint;
		if (x !== y) return x < y ? -1 : 1;
	}
	return 0;
}
