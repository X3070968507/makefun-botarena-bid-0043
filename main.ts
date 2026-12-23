// Deterministic BotArena bidding strategy.
//
// Rules modelled (from the brief):
// - A duel has 30 delivery orders; each order needs 1..5 capacity units
//   and has a price ceiling of 8..28 points.
// - Each bot starts with 24 capacity units.
// - A valid bid is above the bot's cost of 3 points per capacity unit,
//   not above the price ceiling, and the bot must have enough capacity left.
// - The lowest valid bid wins; equal bids use fixed seat priority.
// - The same orders are played twice with seats swapped.
//
// Strategy note: bid whenever a valid bid exists, and pass (null) only
// when none exists. The lowest legal bid is floor = 3*size + 1, which
// still earns a strictly positive margin over cost if it wins. Because
// the lowest valid bid wins, the bid stays at or near the floor: a small
// deterministic scarcity shade of at most +2 is added only when the
// remaining capacity is tight relative to the orders still to come (so
// losing this order preserves scarce capacity for later ones) and the
// ceiling leaves ample headroom above the floor. When capacity is
// plentiful relative to the orders left, or on the last order, the bid
// is exactly the floor, maximising the chance to convert capacity that
// would otherwise expire worthless. Passing voluntarily would forfeit a
// positive margin for no benefit. Seat is deliberately ignored: equal
// bids are broken by fixed seat priority and the duel is replayed with
// seats swapped, so a seat-dependent shade would only add variance.
// The choice is a pure function of the inputs: no randomness, no clock,
// no hidden state.

export interface BidState {
  size?: number;
  ceiling?: number;
  capacityLeft?: number;
  seat?: number;
  orderIndex?: number;
  ordersLeft?: number;
}

export const COST_PER_UNIT = 3;
export const START_CAPACITY = 24;
export const ORDERS_PER_DUEL = 30;

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/**
 * Deterministic scarcity shade: 0, 1 or 2 points above the floor.
 *
 * `capacityPerOrder` is the remaining capacity divided by the orders
 * still to come (including this one). At 2+ units per remaining order
 * capacity is plentiful, so bid the floor and win. Below that, capacity
 * is the binding resource and losing an order is cheap (the capacity
 * can serve a later order), so shade up a little for extra margin --
 * but only when the ceiling is far above the floor, i.e. the order is
 * valuable enough that a near-floor bid is still very competitive.
 */
export function scarcityShade(
  floor: number,
  ceiling: number,
  capacityLeft: number,
  ordersLeft: number,
): number {
  if (ordersLeft <= 1) return 0;
  const headroom = ceiling - floor;
  if (headroom < 6) return 0;
  const capacityPerOrder = capacityLeft / ordersLeft;
  if (capacityPerOrder >= 2) return 0;
  if (capacityPerOrder < 0.6 && headroom >= 12) return 2;
  if (capacityPerOrder < 1.25) return 1;
  return 0;
}

function resolveOrdersLeft(state: BidState): number {
  if (isFiniteNumber(state.ordersLeft)) {
    return Math.max(1, Math.floor(state.ordersLeft));
  }
  if (isFiniteNumber(state.orderIndex)) {
    const index = Math.floor(state.orderIndex);
    if (index >= 0 && index < ORDERS_PER_DUEL) return ORDERS_PER_DUEL - index;
    if (index >= ORDERS_PER_DUEL) return 1;
  }
  // Unknown position in the duel: assume the opening, the most
  // capacity-scarce point, which keeps any shade at its modest cap.
  return ORDERS_PER_DUEL;
}

/**
 * Choose a bid for one order.
 * Returns the bid in points, or null to pass when no valid bid exists.
 */
export function chooseBid(state: BidState): number | null {
  if (!state || typeof state !== "object") return null;
  const size = state.size;
  const ceiling = state.ceiling;
  const capacityLeft = state.capacityLeft;
  if (!isFiniteNumber(size) || !isFiniteNumber(ceiling)) return null;
  if (!isFiniteNumber(capacityLeft)) return null;

  const units = Math.floor(size);
  const cap = Math.floor(ceiling);
  const left = Math.floor(capacityLeft);

  if (units < 1) return null;
  if (units > left) return null;
  const floor = COST_PER_UNIT * units + 1;
  if (floor > cap) return null;
  const shade = scarcityShade(floor, cap, left, resolveOrdersLeft(state));
  return Math.min(cap, floor + shade);
}

export const bid = chooseBid;
export const decideBid = chooseBid;
export const strategy = chooseBid;
export default chooseBid;

// --- CLI -----------------------------------------------------------------
// `node main.ts` with no stdin prints a small deterministic demo.
// With JSON on stdin (a single state, an array of states, or
// { "orders": [...] }) it prints the bid(s) as JSON; null means pass.

function demo(): void {
  const samples: BidState[] = [
    { size: 1, ceiling: 8, capacityLeft: 24, seat: 0, orderIndex: 0 },
    { size: 3, ceiling: 20, capacityLeft: 12, seat: 1, orderIndex: 14 },
    { size: 5, ceiling: 28, capacityLeft: 5, seat: 0, orderIndex: 29 },
    { size: 5, ceiling: 15, capacityLeft: 24, seat: 0, orderIndex: 3 },
    { size: 2, ceiling: 8, capacityLeft: 1, seat: 1, orderIndex: 20 },
  ];
  const results = samples.map((s) => ({ state: s, bid: chooseBid(s) }));
  console.log(JSON.stringify({ demo: results }, null, 2));
}

async function readStdin(): Promise<string> {
  if (process.stdin.isTTY) return "";
  process.stdin.setEncoding("utf8");
  // If stdin is an open pipe with no data (e.g. a harness that just runs
  // `node main.ts`), do not block forever: fall back to the demo after a
  // short wait for the first chunk. Piped input arrives immediately.
  return await new Promise<string>((resolve) => {
    let input = "";
    let settled = false;
    const finish = (): void => {
      if (settled) return;
      settled = true;
      resolve(input);
    };
    const timer = setTimeout(() => {
      if (!input) {
        process.stdin.pause();
        finish();
      }
    }, 300);
    process.stdin.on("data", (chunk: string) => {
      input += chunk;
    });
    process.stdin.on("end", () => {
      clearTimeout(timer);
      finish();
    });
    process.stdin.on("error", () => {
      clearTimeout(timer);
      finish();
    });
  });
}

async function main(): Promise<void> {
  const input = await readStdin();
  if (!input.trim()) {
    demo();
    return;
  }
  const parsed: unknown = JSON.parse(input);
  if (Array.isArray(parsed)) {
    console.log(JSON.stringify(parsed.map((s) => chooseBid(s as BidState))));
  } else if (
    parsed !== null &&
    typeof parsed === "object" &&
    Array.isArray((parsed as { orders?: unknown }).orders)
  ) {
    const orders = (parsed as { orders: BidState[] }).orders;
    console.log(JSON.stringify(orders.map((s) => chooseBid(s))));
  } else {
    console.log(JSON.stringify(chooseBid(parsed as BidState)));
  }
}

const invokedDirectly =
  typeof process !== "undefined" &&
  Array.isArray(process.argv) &&
  typeof process.argv[1] === "string" &&
  /main\.(ts|js|mjs)$/.test(process.argv[1]);

if (invokedDirectly) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
