import assert from "node:assert/strict";
import { applyDiscount, dueDate, invoice, tieredCost } from "./billing.mjs";

const TIERS = [
  { upTo: 100, centsPerUnit: 5 },
  { upTo: 1000, centsPerUnit: 3 },
  { upTo: null, centsPerUnit: 1 },
];

const tests = {
  "charges one tier": () => assert.equal(tieredCost(40, TIERS), 200),
  "charges each unit at the price of its own tier": () => assert.equal(tieredCost(250, TIERS), 950),
  "charges the open-ended last tier": () => assert.equal(tieredCost(1500, TIERS), 3700),
  "takes off a discount": () => assert.equal(applyDiscount(1000, 10), 900),
  "rounds to the nearest cent": () => assert.equal(applyDiscount(995, 15), 846),
  "never goes below zero": () => assert.equal(applyDiscount(500, 120), 0),
  "adds days within a month": () => assert.equal(dueDate("2026-03-01", 14), "2026-03-15"),
  "rolls over into the next month": () => assert.equal(dueDate("2026-01-31", 30), "2026-03-02"),
  "builds an invoice": () =>
    assert.deepEqual(
      invoice({ name: "Ada", units: 250, issued: "2026-12-15", discountPercent: 10, termDays: 30 }, TIERS),
      { name: "Ada", subtotal: 950, total: 855, due: "2027-01-14" },
    ),
  "uses the defaults for discount and term": () =>
    assert.deepEqual(invoice({ name: "Lin", units: 100, issued: "2026-06-01" }, TIERS), {
      name: "Lin",
      subtotal: 500,
      total: 500,
      due: "2026-07-01",
    }),
};

let failed = 0;
for (const [name, run] of Object.entries(tests)) {
  try {
    run();
    console.log(`PASS ${name}`);
  } catch (err) {
    failed += 1;
    const detail =
      err.code === "ERR_ASSERTION"
        ? `expected ${JSON.stringify(err.expected)}, got ${JSON.stringify(err.actual)}`
        : err.message;
    console.log(`FAIL ${name}: ${detail}`);
  }
}
console.log(`${Object.keys(tests).length - failed} of ${Object.keys(tests).length} tests passed`);
process.exit(failed ? 1 : 0);
