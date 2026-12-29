import { eq, gte, lt, sql } from "drizzle-orm";
import { db } from "../database/database.js";
import {
  categories,
  items,
  request,
  shipments,
} from "../database/schemas/schema.js";

const USAGE_DAYS = 30;
const MAX_ITEMS = 200; // keeps the AI request small and cheap

/** Everything the AI gets to see about one item. Never add user data here. */
export type StockItem = {
  itemId: number;
  itemName: string;
  category: string | null;
  inStock: number;
  requestedLast30Days: number;
  waitingForApproval: number;
  urgentWaiting: number;
  daysOfStockLeft: number | null;
  nextExpiryDate: string | null;
  /** Latest expiry date that has passed. How much of that delivery is left is not recorded. */
  lastExpiredDate: string | null;
};

/** Read stock, recent demand and expiry dates. Items that run out first come first. */
export async function getStockData(): Promise<StockItem[]> {
  const now = new Date();
  const usageStart = new Date(now);
  usageStart.setDate(usageStart.getDate() - USAGE_DAYS);

  const amount = request.requestedAmount;
  const expiry = shipments.experationDate;
  const isWaiting = sql`${request.status} = 'open' and not ${request.isCompleted}`;

  const [itemRows, demandRows, expiryRows] = await Promise.all([
    db
      .select({
        itemId: items.itemId,
        itemName: items.itemName,
        category: categories.categoryName,
        inStock: items.remainingAmount,
      })
      .from(items)
      .leftJoin(categories, eq(items.categoryId, categories.categoryId)),
    db
      .select({
        itemId: request.itemId,
        recent: sql<number>`coalesce(sum(${amount}) filter (where ${gte(request.createdAt, usageStart)}), 0)::int`,
        waiting: sql<number>`coalesce(sum(${amount}) filter (where ${isWaiting}), 0)::int`,
        urgent: sql<number>`coalesce(sum(${amount}) filter (where ${isWaiting} and ${request.isUrgent}), 0)::int`,
      })
      .from(request)
      .groupBy(request.itemId),
    db
      .select({
        itemId: shipments.itemId,
        next: sql<string | null>`(min(${expiry}) filter (where ${gte(expiry, now)}))::date::text`,
        lastExpired: sql<string | null>`(max(${expiry}) filter (where ${lt(expiry, now)}))::date::text`,
      })
      .from(shipments)
      .groupBy(shipments.itemId),
  ]);

  const demandByItem = new Map(demandRows.map((row) => [row.itemId, row]));
  const expiryByItem = new Map(expiryRows.map((row) => [row.itemId, row]));

  const stock = itemRows.map((item) => {
    const demand = demandByItem.get(item.itemId);
    const recent = demand?.recent ?? 0;

    return {
      ...item,
      requestedLast30Days: recent,
      waitingForApproval: demand?.waiting ?? 0,
      urgentWaiting: demand?.urgent ?? 0,
      daysOfStockLeft:
        recent > 0 ? Math.floor((item.inStock * USAGE_DAYS) / recent) : null,
      nextExpiryDate: expiryByItem.get(item.itemId)?.next ?? null,
      lastExpiredDate: expiryByItem.get(item.itemId)?.lastExpired ?? null,
    };
  });

  const daysLeft = (item: StockItem) => item.daysOfStockLeft ?? Infinity;
  return stock
    .sort((a, b) =>
      daysLeft(a) === daysLeft(b)
        ? a.inStock - b.inStock
        : daysLeft(a) - daysLeft(b),
    )
    .slice(0, MAX_ITEMS);
}
