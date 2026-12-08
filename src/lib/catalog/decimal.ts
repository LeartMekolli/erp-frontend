/**
 * The decimals a Catalog form sends, checked the way erp-api's schemas check them before anything is sent
 * (`catalog/` Zod schemas). A decimal stays a string from the API to the field and back; nothing here turns
 * one into a number.
 */

/** Which of erp-api's decimal fields a typed text is for. */
export type DecimalRule = "price" | "percent" | "amount" | "factor" | "scale";

const PATTERN: Record<DecimalRule, RegExp> = {
  price: /^\d{1,12}(\.\d{1,6})?$/,
  percent: /^-?\d{1,4}(\.\d{1,4})?$/,
  amount: /^\d{1,12}(\.\d{1,6})?$/,
  factor: /^\d{1,9}(\.\d{1,9})?$/,
  scale: /^\d{1,3}(\.\d{1,4})?$/,
};

const MONEY_FORMAT = "Use a number such as 0.85, with a point and at most 6 decimals.";
const PERCENT_FORMAT = "Use a number such as 8 or -2.5, with a point and at most 4 decimals.";
const FACTOR_FORMAT = "Use a number such as 1.55517384, with at most 9 decimals.";
const SCALE_FORMAT = "Use a number from 0.01 to 100 with at most 4 decimals, such as 1.5.";
const MORE_THAN_ZERO = "Must be more than 0.";
const ABOVE_MINUS_100 = "Must be above -100%.";

const isZero = (decimal: string) => !/[1-9]/.test(decimal);

/**
 * Why a typed decimal can't be sent, in words, or null when it can. Checks erp-api's pattern (a point, never
 * a comma; the digits and decimals it allows) and its range: a price or factor above 0, a percent above
 * -100, a scale from 0.01 to 100. An amount may be 0.
 */
export function decimalProblem(rule: DecimalRule, text: string): string | null {
  const matches = PATTERN[rule].test(text);
  switch (rule) {
    case "price":
      if (!matches) return MONEY_FORMAT;
      return isZero(text) ? MORE_THAN_ZERO : null;
    case "amount":
      return matches ? null : MONEY_FORMAT;
    case "percent":
      if (!matches) return PERCENT_FORMAT;
      return compareDecimal(text, "-100") <= 0 ? ABOVE_MINUS_100 : null;
    case "factor":
      if (!matches) return FACTOR_FORMAT;
      return isZero(text) ? MORE_THAN_ZERO : null;
    case "scale":
      if (!matches) return SCALE_FORMAT;
      return compareDecimal(text, "0.01") < 0 || compareDecimal(text, "100") > 0 ? SCALE_FORMAT : null;
  }
}

/** A decimal's sign and its digits, whole part and fraction. */
function split(decimal: string): { negative: boolean; whole: string; fraction: string } {
  const negative = decimal.startsWith("-");
  const [whole = "", fraction = ""] = (negative ? decimal.slice(1) : decimal).split(".");
  return { negative: negative && !isZero(decimal), whole, fraction };
}

/**
 * -1, 0 or 1 as `a` is less than, equal to or more than `b`. Both are valid decimals, with an optional
 * leading "-". Works on the digits as text, padded to the same length, so no precision is lost.
 */
export function compareDecimal(a: string, b: string): -1 | 0 | 1 {
  const left = split(a);
  const right = split(b);
  if (left.negative !== right.negative) return left.negative ? -1 : 1;

  const wholeLength = Math.max(left.whole.length, right.whole.length);
  const fractionLength = Math.max(left.fraction.length, right.fraction.length);
  const digits = (part: typeof left) => part.whole.padStart(wholeLength, "0") + part.fraction.padEnd(fractionLength, "0");
  const x = digits(left);
  const y = digits(right);
  if (x === y) return 0;
  const magnitude = x < y ? -1 : 1;
  return left.negative ? (magnitude === -1 ? 1 : -1) : magnitude;
}
