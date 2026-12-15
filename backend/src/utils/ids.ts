/**
 * Coerce an id that may arrive as a number or a numeric string.
 *
 * Database `bigint`/`int8` columns and JWTs signed before the int8 type parser
 * was added hand back ids as strings, while the rest of the app compares ids
 * with `===` against numbers.
 */
export function toPositiveInt(value: unknown): number | null {
  const parsed = typeof value === "string" ? Number(value) : value;
  return typeof parsed === "number" && Number.isSafeInteger(parsed) && parsed > 0
    ? parsed
    : null;
}
