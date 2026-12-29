# billing

Turns usage into invoices. All money is in whole cents.

- `tieredCost(units, tiers)`: each tier has `upTo` (its last unit, or `null` for no end) and `centsPerUnit`. Every unit is charged at the price of the tier it falls in. With tiers `upTo: 100` at 5 cents and `null` at 2 cents, 150 units cost 100 x 5 + 50 x 2 = 600.
- `applyDiscount(cents, percent)`: takes off a percentage and rounds to the nearest cent. The result is never below 0.
- `dueDate(issued, days)`: takes a date such as `2026-01-31`, adds days and returns a date in the same form. Months and years roll over. Dates have no time of day and no time zone, so calculate in UTC.
- `invoice(customer, tiers)`: returns `{ name, subtotal, total, due }`. Customers have `name`, `units`, `issued`, and may have `discountPercent` (0 if missing) and `termDays` (30 if missing).

`billing.mjs` has the code. `billing.test.mjs` has the tests, which are correct and must not be changed.
