import { describe, expect, it } from "vitest";

import { compareDecimal, decimalProblem } from "./decimal";

const PRICE_FORMAT = "Use a number such as 0.85, with a point and at most 6 decimals.";
const SCALE = "Use a number from 0.01 to 100 with at most 4 decimals, such as 1.5.";

describe("decimalProblem", () => {
  it("accepts a price with a point and up to 6 decimals", () => {
    expect(decimalProblem("price", "0.85")).toBeNull();
    expect(decimalProblem("price", "12")).toBeNull();
    expect(decimalProblem("price", "999999999999.123456")).toBeNull();
  });

  it("refuses a price typed with a comma, a sign, letters or too many places", () => {
    expect(decimalProblem("price", "0,85")).toBe(PRICE_FORMAT);
    expect(decimalProblem("price", "0.0000001")).toBe(PRICE_FORMAT);
    expect(decimalProblem("price", "-1")).toBe(PRICE_FORMAT);
    expect(decimalProblem("price", "1e3")).toBe(PRICE_FORMAT);
    expect(decimalProblem("price", "")).toBe(PRICE_FORMAT);
    expect(decimalProblem("price", " 1")).toBe(PRICE_FORMAT);
    expect(decimalProblem("price", "1234567890123")).toBe(PRICE_FORMAT);
  });

  it("refuses a price of nothing", () => {
    expect(decimalProblem("price", "0")).toBe("Must be more than 0.");
    expect(decimalProblem("price", "0.000")).toBe("Must be more than 0.");
  });

  it("accepts a percent with a sign down to just above -100", () => {
    expect(decimalProblem("percent", "8")).toBeNull();
    expect(decimalProblem("percent", "0")).toBeNull();
    expect(decimalProblem("percent", "-99.9999")).toBeNull();
    expect(decimalProblem("percent", "1234.5678")).toBeNull();
  });

  it("refuses a percent of -100 or below, and one that isn't a number", () => {
    expect(decimalProblem("percent", "-100")).toBe("Must be above -100%.");
    expect(decimalProblem("percent", "-150")).toBe("Must be above -100%.");
    expect(decimalProblem("percent", "8,5")).toMatch(/at most 4 decimals/);
    expect(decimalProblem("percent", "8.12345")).toMatch(/at most 4 decimals/);
  });

  it("accepts an amount of nothing but not a negative or a comma", () => {
    expect(decimalProblem("amount", "0")).toBeNull();
    expect(decimalProblem("amount", "0.05")).toBeNull();
    expect(decimalProblem("amount", "-0.05")).toBe(PRICE_FORMAT);
    expect(decimalProblem("amount", "0,05")).toBe(PRICE_FORMAT);
  });

  it("accepts a unit factor with up to 9 decimals and refuses one of nothing", () => {
    expect(decimalProblem("factor", "1.55517384")).toBeNull();
    expect(decimalProblem("factor", "0")).toBe("Must be more than 0.");
    expect(decimalProblem("factor", "1.0000000001")).toBe("Use a number such as 1.55517384, with at most 9 decimals.");
    expect(decimalProblem("factor", "1,5")).toBe("Use a number such as 1.55517384, with at most 9 decimals.");
  });

  it("accepts a scale from 0.01 to 100", () => {
    expect(decimalProblem("scale", "0.01")).toBeNull();
    expect(decimalProblem("scale", "1.5")).toBeNull();
    expect(decimalProblem("scale", "100")).toBeNull();
    expect(decimalProblem("scale", "100.0000")).toBeNull();
  });

  it("refuses a scale outside the range or with too many places", () => {
    expect(decimalProblem("scale", "100.0001")).toBe(SCALE);
    expect(decimalProblem("scale", "0.009")).toBe(SCALE);
    expect(decimalProblem("scale", "0")).toBe(SCALE);
    expect(decimalProblem("scale", "1.00001")).toBe(SCALE);
    expect(decimalProblem("scale", "1,5")).toBe(SCALE);
  });
});

describe("compareDecimal", () => {
  it("orders by value, not by text", () => {
    expect(compareDecimal("0.9", "0.85")).toBe(1);
    expect(compareDecimal("0.85", "0.9")).toBe(-1);
    expect(compareDecimal("10", "9.99")).toBe(1);
    expect(compareDecimal("2", "10")).toBe(-1);
  });

  it("treats trailing and leading zeros as the same value", () => {
    expect(compareDecimal("1.50", "1.5")).toBe(0);
    expect(compareDecimal("01", "1")).toBe(0);
    expect(compareDecimal("0.000000001", "0.000000002")).toBe(-1);
  });

  it("handles a sign", () => {
    expect(compareDecimal("-5", "3")).toBe(-1);
    expect(compareDecimal("3", "-5")).toBe(1);
    expect(compareDecimal("-5", "-3")).toBe(-1);
    expect(compareDecimal("-3.5", "-3.50")).toBe(0);
    expect(compareDecimal("-0", "0")).toBe(0);
    expect(compareDecimal("-100", "-99.9999")).toBe(-1);
  });

  it("stays exact beyond what a float holds", () => {
    expect(compareDecimal("123456789012.123456", "123456789012.123457")).toBe(-1);
  });
});
