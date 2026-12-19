/**
 * Why the guard refused.
 *
 * `invalid-options` and `invalid-event` are bad arguments and belong in your
 * code. `version-shape-mismatch` means one entity received versions of two
 * different tuple lengths. `store-full` comes from `MemoryStore`, which never
 * drops a record to make room. `nonconformant-store` comes from `checkStore`.
 */
export type BuryingBeetleErrorCode =
	| "invalid-options"
	| "invalid-event"
	| "version-shape-mismatch"
	| "store-full"
	| "nonconformant-store";

/**
 * Everything this package throws, so a consumer can tell a refusal from their
 * store failing without matching on message text. An error thrown by your
 * store is rethrown unchanged.
 */
export class BuryingBeetleError extends Error {
	override readonly name = "BuryingBeetleError";
	readonly code: BuryingBeetleErrorCode;
	/** The entity the refusal is about, when there is one. */
	readonly entity: { scope: string; id: string } | undefined;

	constructor(
		code: BuryingBeetleErrorCode,
		message: string,
		entity?: { scope: string; id: string },
	) {
		super(`burying-beetle: ${message}`);
		this.code = code;
		this.entity = entity;
	}
}
