/** What a store holds for one entity. */
export interface StoredRecord {
	/** The newest version applied, normalized. */
	version: readonly bigint[];
	/** Whether that version was a delete. */
	deleted: boolean;
	/** For a tombstone, when it was written, in milliseconds from the guard's clock. */
	deletedAt: number | undefined;
}

/** An event as a store receives it, already validated and normalized. */
export interface StoreEvent {
	scope: string;
	id: string;
	version: readonly bigint[];
	kind: "write" | "delete";
}

/** The guard's settings at the instant of one decision. */
export interface Rules {
	/** A write at or above a tombstone's version brings the entity back. */
	allowRecreate: boolean;
	/** Milliseconds after which a tombstone counts as absent, or `undefined` for never. */
	tombstoneExpiry: number | undefined;
	/** The guard's clock, in milliseconds. */
	now: number;
}

/**
 * What to do with an event.
 *
 * - `apply`: it is the newest; make your write. The store has recorded it.
 * - `stale`: something newer was already applied; drop it.
 * - `deleted`: the entity is deleted; drop it.
 */
export type Decision = "apply" | "stale" | "deleted";

/**
 * Where records live. One method, and it MUST be atomic: read the record for
 * `(scope, id)`, run {@link decide} on it, and if the answer is `apply`,
 * write the record that `recordFor` returns, all as one operation. Anything
 * less lets two events for one entity both pass.
 *
 * To keep the record and your own write together, run `advance` inside the
 * same database transaction as your write, so a failed write rolls the record
 * back too. `checkStore` runs the contract against an implementation.
 */
export interface Store {
	advance(event: StoreEvent, rules: Rules): Promise<Decision>;
}
