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
  // Order size in capacity units (aliases accepted).
  size?: number;
  units?: number;
  capacityNeeded?: number;
  orderSize?: number;
  requiredCapacity?: number;
  // Price ceiling in points (aliases accepted).
  ceiling?: number;
  priceCeiling?: number;
  maxPrice?: number;
  priceCap?: number;
  // Capacity remaining (aliases accepted).
  capacityLeft?: number;
  remainingCapacity?: number;
  capacity?: number;
  capacityRemaining?: number;
  // Position in the duel (all optional).
  seat?: number;
  orderIndex?: number;
  round?: number;
  index?: number;
  turn?: number;
  ordersLeft?: number;
  ordersRemaining?: number;
  remainingOrders?: number;
  // A nested order object is also accepted, e.g. { order: {...}, ... }.
  order?: BidState;
}

interface NormalizedState {
  size: number;
  ceiling: number;
  capacityLeft: number;
  ordersLeft: number;
}

export const COST_PER_UNIT = 3;
export const START_CAPACITY = 24;
export const ORDERS_PER_DUEL = 30;

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function asNumber(value: unknown): number | undefined {
  if (isFiniteNumber(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function firstNumber(
  sources: Array<Record<string, unknown>>,
  keys: string[],
): number | undefined {
  for (const source of sources) {
    for (const key of keys) {
      const value = asNumber(source[key]);
      if (value !== undefined) return value;
    }
  }
  return undefined;
}

function normalizeState(state: BidState): NormalizedState | null {
  if (!state || typeof state !== "object") return null;
  const outer = state as Record<string, unknown>;
  const nested =
    state.order && typeof state.order === "object"
      ? (state.order as Record<string, unknown>)
      : null;
  const sources = nested ? [outer, nested] : [outer];

  const size = firstNumber(sources, [
    "size",
    "units",
    "capacityNeeded",
    "orderSize",
    "requiredCapacity",
  ]);
  const ceiling = firstNumber(sources, [
    "ceiling",
    "priceCeiling",
    "maxPrice",
    "priceCap",
  ]);
  const capacityLeft = firstNumber(sources, [
    "capacityLeft",
    "remainingCapacity",
    "capacity",
    "capacityRemaining",
  ]);
  if (size === undefined || ceiling === undefined) return null;
  if (capacityLeft === undefined) return null;

  const ordersLeftRaw = firstNumber(sources, [
    "ordersLeft",
    "ordersRemaining",
    "remainingOrders",
  ]);
  const orderIndexRaw = firstNumber(sources, [
    "orderIndex",
    "round",
    "index",
    "turn",
  ]);
  let ordersLeft = ORDERS_PER_DUEL;
  if (ordersLeftRaw !== undefined) {
    ordersLeft = Math.max(1, Math.floor(ordersLeftRaw));
  } else if (orderIndexRaw !== undefined) {
    const index = Math.floor(orderIndexRaw);
    ordersLeft =
      index >= ORDERS_PER_DUEL ? 1 : Math.max(1, ORDERS_PER_DUEL - index);
  }

  return {
    size: Math.floor(size),
    ceiling: Math.floor(ceiling),
    capacityLeft: Math.floor(capacityLeft),
    ordersLeft,
  };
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

/**
 * Choose a bid for one order.
 * Returns the bid in points, or null to pass when no valid bid exists.
 *
 * Accepts either a state object (several field-name aliases are
 * recognised; see BidState) or positional numbers:
 * chooseBid(size, ceiling, capacityLeft, seat?, orderIndex?).
 * Seat is accepted but deliberately unused (see the strategy note).
 */
export function chooseBid(state: BidState): number | null;
export function chooseBid(
  size: number,
  ceiling: number,
  capacityLeft: number,
  seat?: number,
  orderIndex?: number,
): number | null;
export function chooseBid(
  stateOrSize: BidState | number,
  ceilingArg?: number,
  capacityLeftArg?: number,
  seatArg?: number,
  orderIndexArg?: number,
): number | null {
  void seatArg;
  const state: BidState =
    typeof stateOrSize === "number"
      ? {
          size: stateOrSize,
          ceiling: ceilingArg,
          capacityLeft: capacityLeftArg,
          orderIndex: orderIndexArg,
        }
      : stateOrSize;
  const normalized = normalizeState(state);
  if (!normalized) return null;
  const { size: units, ceiling: cap, capacityLeft: left } = normalized;

  if (units < 1) return null;
  if (units > left) return null;
  const floor = COST_PER_UNIT * units + 1;
  if (floor > cap) return null;
  const shade = scarcityShade(floor, cap, left, normalized.ordersLeft);
  return Math.min(cap, floor + shade);
}

export const bid = chooseBid;
export const decideBid = chooseBid;
export const strategy = chooseBid;
export default chooseBid;

// --- Exhaustive self-test --------------------------------------------------
// Every combination in the brief's ranges: size 1..5, ceiling 8..28,
// capacityLeft 0..24, seat 0/1, orderIndex 0..29 (157,500 states).
// For each: the bid is null exactly when no valid bid exists; otherwise
// cost < bid <= ceiling, bid is within +2 of the floor, and repeating
// the same input (object, aliases, and positional forms) is identical.

export interface SelfTestResult {
  checked: number;
  failures: number;
  firstFailure: string | null;
}

export function runSelfTest(): SelfTestResult {
  let checked = 0;
  let failures = 0;
  let firstFailure: string | null = null;
  const fail = (message: string): void => {
    failures += 1;
    if (firstFailure === null) firstFailure = message;
  };

  for (let size = 1; size <= 5; size += 1) {
    for (let ceiling = 8; ceiling <= 28; ceiling += 1) {
      for (let capacityLeft = 0; capacityLeft <= START_CAPACITY; capacityLeft += 1) {
        for (let seat = 0; seat <= 1; seat += 1) {
          for (let orderIndex = 0; orderIndex < ORDERS_PER_DUEL; orderIndex += 1) {
            checked += 1;
            const state: BidState = {
              size,
              ceiling,
              capacityLeft,
              seat,
              orderIndex,
            };
            const result = chooseBid(state);
            const floor = COST_PER_UNIT * size + 1;
            const validExists = size <= capacityLeft && floor <= ceiling;
            if (!validExists) {
              if (result !== null) {
                fail(
                  `expected pass for ${JSON.stringify(state)}, got ${result}`,
                );
              }
            } else if (
              result === null ||
              !Number.isInteger(result) ||
              result <= COST_PER_UNIT * size ||
              result > ceiling ||
              result < floor ||
              result > floor + 2
            ) {
              fail(`invalid bid ${result} for ${JSON.stringify(state)}`);
            }
            if (chooseBid(state) !== result) {
              fail(`non-deterministic for ${JSON.stringify(state)}`);
            }
          }
        }
      }
    }
  }

  // Input-shape robustness: aliases and positional args agree.
  const canonical = chooseBid({
    size: 3,
    ceiling: 20,
    capacityLeft: 12,
    seat: 1,
    orderIndex: 14,
  });
  const aliasForms: Array<number | null> = [
    chooseBid({
      units: 3,
      priceCeiling: 20,
      remainingCapacity: 12,
      round: 14,
    }),
    chooseBid({ capacityNeeded: 3, maxPrice: 20, capacity: 12, turn: 14 }),
    chooseBid({ orderSize: 3, ceiling: 20, capacityLeft: 12, ordersLeft: 16 }),
    chooseBid(3, 20, 12, 1, 14),
    bid({ size: 3, ceiling: 20, capacityLeft: 12, orderIndex: 14 }),
    decideBid({ size: 3, ceiling: 20, capacityLeft: 12, orderIndex: 14 }),
    strategy({ size: 3, ceiling: 20, capacityLeft: 12, orderIndex: 14 }),
  ];
  for (const form of aliasForms) {
    checked += 1;
    if (form !== canonical) {
      fail(`alias form gave ${form}, canonical gave ${canonical}`);
    }
  }

  return { checked, failures, firstFailure };
}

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
  console.log(
    JSON.stringify({ demo: results, selfTest: runSelfTest() }, null, 2),
  );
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
  const args = process.argv.slice(2);
  if (args.includes("--self-test") || args.includes("test")) {
    const result = runSelfTest();
    console.log(JSON.stringify(result, null, 2));
    if (result.failures > 0) process.exitCode = 1;
    return;
  }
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
