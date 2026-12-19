// A Postgres store for burying-beetle, using the `postgres` driver. This file
// is the one guides/postgres.md points to, and tests/postgres/store.test.ts
// runs checkStore against it on a real database.
//
// CREATE TABLE burying_beetle (
// 	scope text NOT NULL,
// 	id text NOT NULL,
// 	version numeric[] NOT NULL,
// 	deleted boolean NOT NULL,
// 	deleted_at bigint,
// 	PRIMARY KEY (scope, id)
// );

import type { TransactionSql } from "postgres";

import {
	type Decision,
	decide,
	type Rules,
	recordFor,
	type Store,
	type StoreEvent,
} from "../../index.js";

/**
 * Builds a store on an open transaction. Run your own write in the same
 * transaction, after `advance` says `apply`, so both commit or neither does.
 *
 * The advisory lock is held until the transaction ends and serialises
 * `advance` for one entity, including the first event, when there is no row
 * yet to lock with `SELECT ... FOR UPDATE`.
 */
export function postgresStore(tx: TransactionSql): Store {
	return {
		async advance(event: StoreEvent, rules: Rules): Promise<Decision> {
			await tx`SELECT pg_advisory_xact_lock(hashtext(${event.scope}), hashtext(${event.id}))`;
			const [row] = await tx<
				{ version: string[]; deleted: boolean; deleted_at: string | null }[]
			>`
				SELECT version::text[] AS version, deleted, deleted_at::text AS deleted_at
				FROM burying_beetle WHERE scope = ${event.scope} AND id = ${event.id}`;
			const stored =
				row === undefined
					? undefined
					: {
							version: row.version.map((part) => BigInt(part)),
							deleted: row.deleted,
							deletedAt: row.deleted_at === null ? undefined : Number(row.deleted_at),
						};
			const decision = decide(stored, event, rules);
			if (decision !== "apply") return decision;

			const record = recordFor(event, rules);
			await tx`
				INSERT INTO burying_beetle (scope, id, version, deleted, deleted_at)
				VALUES (${event.scope}, ${event.id}, ${record.version.map(String)}::numeric[], ${record.deleted}, ${record.deletedAt ?? null})
				ON CONFLICT (scope, id) DO UPDATE
				SET version = excluded.version, deleted = excluded.deleted, deleted_at = excluded.deleted_at`;
			return decision;
		},
	};
}
