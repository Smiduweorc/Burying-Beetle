// The `.js` extension is required: under `nodenext` resolution the specifier
// must match the emitted file, not the `.ts` source.

export { Guard } from "./src/guard.js";
export type { GuardEvent, GuardOptions } from "./src/guard.js";
export { MemoryStore } from "./src/memory-store.js";
export type { MemoryStoreOptions } from "./src/memory-store.js";
export { decide, recordFor } from "./src/decide.js";
export { checkStore } from "./src/conformance.js";
export type { CheckStoreOptions } from "./src/conformance.js";
export type { Decision, Rules, Store, StoredRecord, StoreEvent } from "./src/types.js";
export type { Version, VersionPart } from "./src/version.js";
export { BuryingBeetleError } from "./src/errors.js";
export type { BuryingBeetleErrorCode } from "./src/errors.js";
