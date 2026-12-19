import assert from "node:assert/strict";
import { test } from "node:test";
import postgres from "postgres";

import { checkStore, Guard, type Store } from "../../index.js";
import { postgresStore } from "./store.js";

// Runs only with DATABASE_URL set; scripts/test-postgres.sh starts a database
// in a container and sets it.
const url = process.env.DATABASE_URL;

test("the Postgres store passes the store contract", { skip: url === undefined }, async () => {
	const sql = postgres(url as string, { max: 20, onnotice: () => {} });
	try {
		await sql`
			CREATE TABLE IF NOT EXISTS burying_beetle (
				scope text NOT NULL, id text NOT NULL, version numeric[] NOT NULL,
				deleted boolean NOT NULL, deleted_at bigint, PRIMARY KEY (scope, id))`;
		const store: Store = {
			advance: (event, rules) => sql.begin((tx) => postgresStore(tx).advance(event, rules)),
		};
		await checkStore({ store, scope: `conformance-${Date.now()}` });

		await sql`CREATE TABLE IF NOT EXISTS issues (id text PRIMARY KEY, title text NOT NULL)`;
		const failing = sql.begin(async (tx) => {
			const guard = new Guard({ store: postgresStore(tx) });
			assert.equal(
				await guard.advance({ scope: "rollback", id: "I_1", version: 5, kind: "write" }),
				"apply",
			);
			throw new Error("the caller's write failed");
		});
		await assert.rejects(failing, /the caller's write failed/);
		const after = await sql.begin((tx) =>
			new Guard({ store: postgresStore(tx) }).advance({
				scope: "rollback",
				id: "I_1",
				version: 5,
				kind: "write",
			}),
		);
		assert.equal(
			after,
			"apply",
			"a failed write must roll the record back, so the retry applies",
		);
	} finally {
		await sql.end();
	}
});
