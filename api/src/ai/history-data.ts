import { eq, sql } from "drizzle-orm";
import { db } from "../database/database.js";
import { categories, items, request } from "../database/schemas/schema.js";

const DAYS_SHOWN = 14;
const WEEKS_SHOWN = 26;
const COMPARE_DAYS = 28; // the last 4 weeks next to the 4 weeks before
const TOP_ITEMS = 10;

/** Request totals for one day or week. */
export type PeriodTotals = {
  from: string;
  orders: number;
  units: number;
  urgentOrders: number;
  largestOrder: number;
};

type Comparison = { name: string; unitsLast4Weeks: number; units4WeeksBefore: number };

/** Totals only: no single orders, and never user data. */
export type HistoryFigures = {
  weeksOfHistory: number;
  days: PeriodTotals[];
  weeks: PeriodTotals[];
  topItems: Comparison[];
  categories: Comparison[];
};

type DayRow = Omit<PeriodTotals, "from"> & { daysAgo: number };

const daysAgo = sql<number>`(localtimestamp::date - ${request.createdAt}::date)`;

/** Add up the days into periods, oldest first. Periods without requests count as zero. */
function totalsPerPeriod(
  rows: DayRow[],
  today: string,
  daysPerPeriod: number,
  periodCount: number,
): PeriodTotals[] {
  const periods = Array.from({ length: periodCount }, (_, index) => {
    const from = new Date(`${today}T00:00:00Z`);
    from.setUTCDate(from.getUTCDate() - (index + 1) * daysPerPeriod + 1);
    return {
      from: from.toISOString().slice(0, 10),
      orders: 0,
      units: 0,
      urgentOrders: 0,
      largestOrder: 0,
    };
  });

  for (const row of rows) {
    const period = periods[Math.floor(row.daysAgo / daysPerPeriod)];
    if (!period) continue;
    period.orders += row.orders;
    period.units += row.units;
    period.urgentOrders += row.urgentOrders;
    period.largestOrder = Math.max(period.largestOrder, row.largestOrder);
  }

  return periods.reverse();
}

function totalsPerCategory(
  rows: (Comparison & { category: string | null })[],
): Comparison[] {
  const totals = new Map<string, Comparison>();
  for (const row of rows) {
    const name = row.category ?? "No category";
    const total = totals.get(name) ?? {
      name,
      unitsLast4Weeks: 0,
      units4WeeksBefore: 0,
    };
    total.unitsLast4Weeks += row.unitsLast4Weeks;
    total.units4WeeksBefore += row.units4WeeksBefore;
    totals.set(name, total);
  }
  return [...totals.values()].sort(
    (a, b) => b.unitsLast4Weeks - a.unitsLast4Weeks,
  );
}

/** Summarise the request history. The database adds up the orders per day and per item. */
export async function getHistoryFigures(): Promise<HistoryFigures> {
  const units = request.requestedAmount;

  const [spanRows, dayRows, itemRows] = await Promise.all([
    db
      .select({
        today: sql<string>`localtimestamp::date::text`,
        oldestDaysAgo: sql<number>`coalesce(max(${daysAgo}), 0)`,
      })
      .from(request),
    db
      .select({
        daysAgo,
        orders: sql<number>`count(*)::int`,
        units: sql<number>`sum(${units})::int`,
        urgentOrders: sql<number>`(count(*) filter (where ${request.isUrgent}))::int`,
        largestOrder: sql<number>`max(${units})`,
      })
      .from(request)
      .where(sql`${daysAgo} between 0 and ${WEEKS_SHOWN * 7 - 1}`)
      .groupBy(daysAgo),
    db
      .select({
        name: items.itemName,
        category: categories.categoryName,
        unitsLast4Weeks: sql<number>`coalesce(sum(${units}) filter (where ${daysAgo} < ${COMPARE_DAYS}), 0)::int`,
        units4WeeksBefore: sql<number>`coalesce(sum(${units}) filter (where ${daysAgo} >= ${COMPARE_DAYS}), 0)::int`,
      })
      .from(request)
      .innerJoin(items, eq(request.itemId, items.itemId))
      .leftJoin(categories, eq(items.categoryId, categories.categoryId))
      .where(sql`${daysAgo} between 0 and ${COMPARE_DAYS * 2 - 1}`)
      .groupBy(items.itemId, items.itemName, categories.categoryName),
  ]);

  const { today, oldestDaysAgo } = spanRows[0]!;
  const daysOfHistory = oldestDaysAgo + 1;
  const weeksOfHistory = Math.floor(daysOfHistory / 7);

  return {
    weeksOfHistory,
    days: totalsPerPeriod(dayRows, today, 1, Math.min(DAYS_SHOWN, daysOfHistory)),
    // Full weeks only, so a half week at the start does not look like low demand
    weeks: totalsPerPeriod(dayRows, today, 7, Math.min(WEEKS_SHOWN, weeksOfHistory)),
    topItems: itemRows
      .map(({ category: _category, ...item }) => item)
      .sort((a, b) => b.unitsLast4Weeks - a.unitsLast4Weeks)
      .slice(0, TOP_ITEMS),
    categories: totalsPerCategory(itemRows),
  };
}
