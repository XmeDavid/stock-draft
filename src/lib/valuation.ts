export function computeQuantity(allocation: number, price: number): number {
  if (price <= 0) throw new Error(`Invalid price: ${price}`);
  return allocation / price;
}

export function portfolioValue(
  positions: { quantity: number; price: number; allocation?: number; isMvp?: boolean; side?: string }[]
): number {
  return positions.reduce(
    (sum, p) => sum + positionValue(p.quantity, p.price, p.allocation, p.isMvp, p.side),
    0
  );
}

export function percentGain(current: number, starting: number): number {
  return ((current - starting) / starting) * 100;
}

export function positionGainPct(value: number, allocation: number, side?: string): number {
  if (allocation <= 0) return 0;
  return side === "short" ? value / allocation * 100 : percentGain(value, allocation);
}

/**
 * An MVP keeps its original allocation but scores twice its profit or loss.
 * The position is floored at zero so neither it nor the portfolio can create
 * debt when the underlying falls by more than 50%.
 */
export function positionValue(
  quantity: number,
  price: number,
  allocation?: number,
  isMvp = false,
  side = "long",
): number {
  const marketValue = quantity * price;
  if (allocation !== undefined && Math.abs(marketValue - allocation) < 1e-9) {
    return side === "short" ? 0 : allocation;
  }
  if (side === "short") {
    if (allocation === undefined) throw new Error("Short notional is required");
    return Math.min(allocation, Math.max(-allocation, allocation - marketValue));
  }
  if (!isMvp || allocation === undefined) return marketValue;
  return Math.max(0, allocation + 2 * (marketValue - allocation));
}
