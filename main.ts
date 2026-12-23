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
// Strategy note (v1): bid the lowest legal price, floor = 3*size + 1,
// whenever a valid bid exists, and pass (null) only when none exists.
// In a lowest-bid-wins duel any higher bid can only turn a win into a
// loss (or a tie broken by seat), while floor still earns a strictly
// positive margin of exactly 1 point over cost if it wins. Passing
// voluntarily would forfeit that positive margin for no benefit, since
// unspent capacity is worth nothing at the end of the duel. The choice
// is a pure function of the inputs: no randomness, no clock, no state.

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
  return floor;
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
