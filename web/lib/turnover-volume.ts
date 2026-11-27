export const DEFAULT_TURNOVER_USD = 1_000_000;
export const MAX_TURNOVER_FILL_USD = 10_000;

export function parseTurnoverUsd(input: string): number | null {
  const text = input.trim().replace(/^\$\s*/, "");
  const commaGrouped = /^\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?$/;
  const spaceGrouped = /^\d{1,3}(?:[ \u00a0\u202f]\d{3})+(?:[.,]\d{1,2})?$/;
  const decimal = /^(?:\d+(?:[.,]\d{1,2})?|[.,]\d{1,2})$/;
  const usesCommaGrouping = commaGrouped.test(text);
  if (!usesCommaGrouping && !spaceGrouped.test(text) && !decimal.test(text)) return null;
  const normalized = usesCommaGrouping ? text.replace(/,/g, "") : text.replace(/\s/g, "");
  const amount = Number(normalized.replace(",", "."));
  // Keep consecutive cent amounts distinguishable in a JavaScript number.
  return amount > 0 && amount <= Number.MAX_SAFE_INTEGER / 200 ? amount : null;
}
