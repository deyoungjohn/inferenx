export function tieredCost(units, tiers) {
  let cost = 0;
  let previous = 0;
  for (const { upTo, centsPerUnit } of tiers) {
    const end = upTo ?? Infinity;
    if (units > previous) {
      cost += Math.min(units, end) * centsPerUnit;
    }
    previous = end;
  }
  return cost;
}

export function applyDiscount(cents, percent) {
  return Math.floor(cents - (cents * percent) / 100);
}

export function dueDate(issued, days) {
  const [year, month, day] = issued.split("-").map(Number);
  const pad = (n) => String(n).padStart(2, "0");
  return `${year}-${pad(month)}-${pad(day + days)}`;
}

export function invoice(customer, tiers) {
  const subtotal = tieredCost(customer.units, tiers);
  return {
    name: customer.name,
    subtotal,
    total: applyDiscount(subtotal, customer.discountPercent),
    due: dueDate(customer.issued, customer.termDays),
  };
}
