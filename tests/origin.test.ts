import assert from "node:assert/strict";
import { test } from "node:test";

import { Guard, MemoryStore } from "../index.js";

// The first case the package was designed against: GitHub `issues` webhook
// events for one issue, delivered out of order. The version is
// `[updated_at in ms, tiebreaker]`. `updated_at` is to the second and GitHub
// sends no field that orders two edits within one second, so the tiebreaker
// here stands in for one the caller would need from elsewhere. Without one,
// two edits in the same second tie, and whichever arrives last is applied.

const issue = "I_kwDOAbc123";
const at = (iso: string): number => Date.parse(iso);
const events = {
	opened: { version: [at("2026-11-29T10:00:00Z"), 0], kind: "write" as const },
	firstEdit: { version: [at("2026-11-29T10:00:05Z"), 0], kind: "write" as const },
	secondEditSameSecond: { version: [at("2026-11-29T10:00:05Z"), 1], kind: "write" as const },
	deleted: { version: [at("2026-11-29T10:01:00Z"), 0], kind: "delete" as const },
};

function guard(): Guard {
	return new Guard({
		store: new MemoryStore({ maxEntries: 100 }),
		now: () => at("2026-11-29T10:02:00Z"),
	});
}
const send = (g: Guard, e: (typeof events)[keyof typeof events]): Promise<string> =>
	g.advance({ scope: "github:octo/repo", id: issue, ...e });

test("an edit delivered after the delete does not bring the issue back", async () => {
	const g = guard();
	assert.equal(await send(g, events.opened), "apply");
	assert.equal(await send(g, events.deleted), "apply");
	assert.equal(await send(g, events.firstEdit), "deleted");
	assert.equal(await send(g, events.secondEditSameSecond), "deleted");
});

test("two edits in the same second are ordered by the tiebreaker", async () => {
	const g = guard();
	assert.equal(await send(g, events.secondEditSameSecond), "apply");
	assert.equal(await send(g, events.firstEdit), "stale");
});

test("the opened event arriving last is stale", async () => {
	const g = guard();
	assert.equal(await send(g, events.firstEdit), "apply");
	assert.equal(await send(g, events.opened), "stale");
});

test("the delete arriving first still leaves a tombstone for everything after it", async () => {
	const g = guard();
	assert.equal(await send(g, events.deleted), "apply");
	for (const e of [events.opened, events.firstEdit, events.secondEditSameSecond])
		assert.equal(await send(g, e), "deleted");
});
