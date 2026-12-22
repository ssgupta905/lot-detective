/**
 * Ids for rows a person adds through the lot register.
 *
 * Readable rather than random, so a factor id in a Rovo answer or a log line still
 * says what it is. Pure: no Forge imports.
 */

/** Lower-case, alphanumeric and hyphens only. */
export const slug = (raw: string): string =>
  raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

/**
 * A short, stable, non-cryptographic digest, used only to keep an id inside the
 * VARCHAR(64) key columns when a name is long. Paired with a readable prefix, never
 * used alone.
 */
export const shortHash = (raw: string): string => {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < raw.length; i += 1) {
    const c = raw.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 + c, 0x85ebca6b) >>> 0;
  }
  return (h1.toString(36) + h2.toString(36)).slice(0, 12);
};

const MAX_ID = 64;

/** `prefix-slug`, shortened with a digest if it would overflow the column. */
export const makeId = (prefix: string, ...parts: string[]): string => {
  const body = parts.map(slug).filter((part) => part !== '').join('-');
  if (body === '') return `${prefix}-${shortHash(parts.join('|'))}`;
  const full = `${prefix}-${body}`;
  if (full.length <= MAX_ID) return full;
  const digest = shortHash(body);
  return `${prefix}-${body.slice(0, MAX_ID - prefix.length - digest.length - 2)}-${digest}`;
};

/** Appends a counter until the id is free, so two materials can share a name. */
export const uniqueId = (candidate: string, taken: ReadonlySet<string>): string => {
  if (!taken.has(candidate)) return candidate;
  for (let n = 2; n < 1000; n += 1) {
    const next = `${candidate.slice(0, MAX_ID - 5)}-${n}`;
    if (!taken.has(next)) return next;
  }
  return `${candidate.slice(0, MAX_ID - 13)}-${shortHash(candidate)}`;
};
