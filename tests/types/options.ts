// Compiled by `tsc -p tests/tsconfig.json`, never run. Each `@ts-expect-error`
// is the assertion: if the line ever compiles, the type check fails.
import { Guard, MemoryStore } from "../../index.js";

const store = new MemoryStore({ maxEntries: 1 });

// @ts-expect-error maxEntries is required
new MemoryStore({});

// @ts-expect-error unsafeAllowRecreate takes only true
new Guard({ store, unsafeAllowRecreate: false });

const guard = new Guard({ store });

// @ts-expect-error strings are not versions
void guard.advance({ scope: "s", id: "e", version: "2026-11-29", kind: "write" });

// @ts-expect-error kind is write or delete
void guard.advance({ scope: "s", id: "e", version: 1, kind: "update" });

// @ts-expect-error kind is required
void guard.advance({ scope: "s", id: "e", version: 1 });

void guard.advance({ scope: "s", id: "e", version: [1, 2n], kind: "delete" });
