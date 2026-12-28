export const MAX_BATCH_CODES = 10;

export function parsePartNumberLines(value: string): string[] {
  return [...new Set(
    value
      .split(/\r?\n/)
      .map((item) => item.trim())
      .filter(Boolean),
  )];
}
