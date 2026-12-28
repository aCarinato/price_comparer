export const MAX_BATCH_CODES = 10;

const PART_NUMBER_PATTERN = /^[\p{L}\p{N}./_+\- ]{1,64}$/u;

export function isValidPartNumber(value: unknown): value is string {
  return typeof value === "string" && value === value.trim() && PART_NUMBER_PATTERN.test(value);
}

export function parsePartNumberLines(value: string): string[] {
  return [...new Set(
    value
      .split(/\r?\n/)
      .map((item) => item.trim())
      .filter(Boolean),
  )];
}
