import { BuryingBeetleError } from "./errors.js";
import type { Decision, Store } from "./types.js";
import { normalize, type Version } from "./version.js";

/** One event, described by four values you read out of your own payload. */
export interface GuardEvent {
	/** Whose entities these are: a tenant, an account, a source. Entities in different scopes never meet. */
	scope: string;
	/** The entity's ID within the scope. */
	id: string;
	/** The event's version. See {@link Version}. */
	version: Version;
	/** Whether the event writes the entity or deletes it. */
	kind: "write" | "delete";
}

/**
 * The store, and the two ways to loosen the default. Without either, a
 * deleted entity stays deleted forever: its tombstone is never dropped and
 * nothing brings it back. The cost is one record per deleted entity, kept for
 * good.
 */
export interface GuardOptions {
	/** Where records live. `MemoryStore` for one process, or your own. */
	store: Store;
	/**
	 * A write at or above a tombstone's version brings the entity back, as in
	 * Argia. For entities whose IDs are reused after a delete. Without it, a
	 * late write after a delete is dropped no matter its version.
	 */
	unsafeAllowRecreate?: true;
	/**
	 * Milliseconds after which a tombstone counts as absent. Saves the storage,
	 * at a price: any event for the entity that arrives later, however old,
	 * brings it back. Set it longer than the latest any event can arrive.
	 */
	unsafeTombstoneExpiry?: number;
	/** Milliseconds since the epoch. Defaults to `Date.now`. */
	now?: () => number;
}

const DECISIONS: readonly Decision[] = ["apply", "stale", "deleted"];

/**
 * Decides, per entity, whether an event is the newest one, and records it if
 * so. Construct it next to the store it uses; it holds no state of its own.
 *
 * ```ts
 * const decision = await guard.advance({ scope: "github", id: issue.node_id, version: [updatedAtMs, deliverySeq], kind: "write" });
 * if (decision === "apply") await saveIssue(issue);
 * ```
 */
export class Guard {
	readonly #store: Store;
	readonly #allowRecreate: boolean;
	readonly #tombstoneExpiry: number | undefined;
	readonly #now: () => number;

	constructor(options: GuardOptions) {
		if (typeof options !== "object" || options === null) {
			throw new BuryingBeetleError("invalid-options", "options are required");
		}
		for (const key of Object.keys(options)) {
			if (!["store", "unsafeAllowRecreate", "unsafeTombstoneExpiry", "now"].includes(key)) {
				throw new BuryingBeetleError(
					"invalid-options",
					`options has an unknown key "${key}"`,
				);
			}
		}
		const { store, unsafeAllowRecreate, unsafeTombstoneExpiry, now } = options;
		if (typeof store !== "object" || store === null || typeof store.advance !== "function") {
			throw new BuryingBeetleError(
				"invalid-options",
				"store is required and must have an advance method",
			);
		}
		if (unsafeAllowRecreate !== undefined && unsafeAllowRecreate !== true) {
			throw new BuryingBeetleError(
				"invalid-options",
				"unsafeAllowRecreate takes only true; leave it out for the default",
			);
		}
		if (
			unsafeTombstoneExpiry !== undefined &&
			(!Number.isSafeInteger(unsafeTombstoneExpiry) || unsafeTombstoneExpiry < 1)
		) {
			throw new BuryingBeetleError(
				"invalid-options",
				`unsafeTombstoneExpiry must be whole milliseconds, at least 1, received ${String(unsafeTombstoneExpiry)}`,
			);
		}
		if (now !== undefined && typeof now !== "function") {
			throw new BuryingBeetleError("invalid-options", "now must be a function");
		}
		this.#store = store;
		this.#allowRecreate = unsafeAllowRecreate === true;
		this.#tombstoneExpiry = unsafeTombstoneExpiry;
		this.#now = now ?? Date.now;
	}

	/**
	 * Decides and records one event. On `apply`, make your write; run this in
	 * the same transaction as that write when your store can. An error from the
	 * store is rethrown unchanged.
	 */
	async advance(event: GuardEvent): Promise<Decision> {
		if (typeof event !== "object" || event === null) {
			throw new BuryingBeetleError("invalid-event", "event is required");
		}
		for (const key of Object.keys(event)) {
			if (!["scope", "id", "version", "kind"].includes(key)) {
				throw new BuryingBeetleError("invalid-event", `event has an unknown key "${key}"`);
			}
		}
		const { scope, id, kind } = event;
		if (typeof scope !== "string" || scope === "")
			throw new BuryingBeetleError("invalid-event", "scope must be a non-empty string");
		if (typeof id !== "string" || id === "")
			throw new BuryingBeetleError("invalid-event", "id must be a non-empty string");
		if (kind !== "write" && kind !== "delete") {
			throw new BuryingBeetleError("invalid-event", 'kind must be "write" or "delete"', {
				scope,
				id,
			});
		}
		const version = normalize(event.version);
		const now = this.#now();
		if (!Number.isFinite(now))
			throw new BuryingBeetleError(
				"invalid-options",
				"now() returned a value that is not a finite number",
			);

		const decision = await this.#store.advance(
			{ scope, id, version, kind },
			{ allowRecreate: this.#allowRecreate, tombstoneExpiry: this.#tombstoneExpiry, now },
		);
		if (!DECISIONS.includes(decision)) {
			throw new BuryingBeetleError(
				"nonconformant-store",
				`store.advance returned ${String(decision)}`,
				{ scope, id },
			);
		}
		return decision;
	}
}
