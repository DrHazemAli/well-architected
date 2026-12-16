/** Injectable identifier source for deterministic application tests. */
export type IdGenerator = () => string;

/** Uses the Web Crypto UUID generator available in Node 22+ and browsers. */
export const randomUuid: IdGenerator = () => {
  const crypto = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (crypto?.randomUUID === undefined) {
    throw new Error("Web Crypto randomUUID is unavailable in this runtime");
  }
  return crypto.randomUUID();
};
