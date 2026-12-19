import { BuryingBeetleError } from "./errors.js";
import type { Decision, Rules, StoredRecord, StoreEvent } from "./types.js";
import { compare } from "./version.js";

/**
 * The whole policy, over one record and one event, at one instant. Pure: no
 * store, no clock, no promises.
 *
 * | Stored | Event | `allowRecreate` | Decision |
 * | --- | --- | --- | --- |
 * | nothing | write or delete | either | `apply` |
 * | live at v | older than v | either | `stale` |
 * | live at v | v or newer | either | `apply` |
 * | tombstone at v | older than v | either | `deleted` |
 * | tombstone at v | v or newer | `false` | `deleted` |
 * | tombstone at v | v or newer | `true` | `apply` |
 * | tombstone older than `tombstoneExpiry` | anything | either | `apply` |
 *
 * An equal version applies, so a sender's retry of an event you already
 * applied is applied again; that matches Argia's store contract. A tombstone
 * whose `deletedAt` is in the future (a clock that went backwards) has a
 * negative age and holds until the clock passes it again. The expiry edge is inclusive: a tombstone
 * exactly `tombstoneExpiry` old still holds.
 *
 * Throws `version-shape-mismatch` when the stored version and the event's
 * have different tuple lengths, except against an expired tombstone, which
 * counts as nothing stored.
 */
export function decide(
	stored: StoredRecord | undefined,
	event: StoreEvent,
	rules: Rules,
): Decision {
	if (stored === undefined) return "apply";

	if (stored.deleted && rules.tombstoneExpiry !== undefined) {
		const age = rules.now - (stored.deletedAt ?? rules.now);
		if (age > rules.tombstoneExpiry) return "apply";
	}

	const order = compare(event.version, stored.version);
	if (order === undefined) {
		throw new BuryingBeetleError(
			"version-shape-mismatch",
			`version has ${event.version.length} parts but the stored one has ${stored.version.length}`,
			{ scope: event.scope, id: event.id },
		);
	}

	if (!stored.deleted) return order < 0 ? "stale" : "apply";
	if (order < 0 || !rules.allowRecreate) return "deleted";
	return "apply";
}

/** The record a store writes when {@link decide} says `apply`. */
export function recordFor(event: StoreEvent, rules: Rules): StoredRecord {
	const deleted = event.kind === "delete";
	return { version: [...event.version], deleted, deletedAt: deleted ? rules.now : undefined };
}
