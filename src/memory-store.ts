import { decide, recordFor } from "./decide.js";
import { BuryingBeetleError } from "./errors.js";
import type { Decision, Rules, Store, StoredRecord, StoreEvent } from "./types.js";

export interface MemoryStoreOptions {
	/**
	 * The most records held, live entities and tombstones together. Required.
	 * A new entity past this is refused with `store-full`; nothing is evicted,
	 * because evicting a tombstone would let a deleted entity come back.
	 */
	maxEntries: number;
}

/**
 * In-process store. `advance` is atomic here because there is no `await`
 * between the read and the write. That is a fact about one process: two
 * replicas with two of these keep two different histories, which is why the
 * {@link Store} interface exists.
 */
export class MemoryStore implements Store {
	readonly #records = new Map<string, Map<string, StoredRecord>>();
	readonly #maxEntries: number;
	#size = 0;

	constructor(options: MemoryStoreOptions) {
		if (typeof options !== "object" || options === null) {
			throw new BuryingBeetleError(
				"invalid-options",
				"MemoryStore options are required; maxEntries has no default",
			);
		}
		const { maxEntries } = options;
		if (!Number.isSafeInteger(maxEntries) || maxEntries < 1) {
			throw new BuryingBeetleError(
				"invalid-options",
				`MemoryStore maxEntries must be an integer >= 1, received ${String(maxEntries)}`,
			);
		}
		this.#maxEntries = maxEntries;
	}

	/** How many records are held. For tests and health checks, not a policy input. */
	get size(): number {
		return this.#size;
	}

	async advance(event: StoreEvent, rules: Rules): Promise<Decision> {
		let scope = this.#records.get(event.scope);
		const stored = scope?.get(event.id);
		const decision = decide(stored, event, rules);
		if (decision !== "apply") return decision;

		if (stored === undefined) {
			if (this.#size >= this.#maxEntries) this.#dropExpired(rules);
			if (this.#size >= this.#maxEntries) {
				throw new BuryingBeetleError(
					"store-full",
					`MemoryStore holds ${this.#maxEntries} records, its maxEntries`,
					{
						scope: event.scope,
						id: event.id,
					},
				);
			}
			this.#size++;
		}
		if (scope === undefined) {
			scope = new Map();
			this.#records.set(event.scope, scope);
		}
		scope.set(event.id, recordFor(event, rules));
		return decision;
	}

	/** Tombstones past the expiry count as absent anyway; dropping them is only reclaiming space. */
	#dropExpired(rules: Rules): void {
		if (rules.tombstoneExpiry === undefined) return;
		const expiry = rules.tombstoneExpiry;
		for (const [name, scope] of this.#records) {
			for (const [id, record] of scope) {
				if (record.deleted && rules.now - (record.deletedAt ?? rules.now) > expiry) {
					scope.delete(id);
					this.#size--;
				}
			}
			if (scope.size === 0) this.#records.delete(name);
		}
	}
}
