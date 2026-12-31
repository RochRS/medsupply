import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "../database/database.js";
import {
  categories,
  items,
  request,
  shipments,
} from "../database/schemas/schema.js";

const MAX_MATCHES = 8; // keeps the AI question small and cheap
const TOP_ITEMS = 10;
const DEFAULT_DAYS = 28; // the period when the user picks none
const DEFAULT_WEEKS_SHOWN = 26;
const MAX_WEEKS_SHOWN = 53;
const DAY_MS = 24 * 60 * 60 * 1000;

// Common words in a question that say nothing about which item is meant
const IGNORED_WORDS = new Set(
  `aan aantal afgelopen als artikel artikelen besteld bij dagen dan dat deze die dit een gevraagd
  heeft hebben het hoe hoeveel jaar kan keer laatste maand maanden meer meest met minst moet moeten
  naar nodig nog onze over per stuks toe uit vaak van vandaag veel voor waarom wanneer was wat week
  weken welke wordt worden zijn and for how many much the what`.split(/\s+/),
);

/** The request history of one item. Never add user data here: the AI gets to see this. */
export type ItemHistory = {
  itemName: string;
  category: string | null;
  inStock: number;
  waitingForApproval: number;
  unitsInPeriod: number;
  /** The same number of days, directly before the period. */
  unitsInPeriodBefore: number;
  requestsInPeriod: number;
  urgentRequestsInPeriod: number;
  /** Units requested per week, oldest first. The last week ends on the last day of the period. */
  unitsPerWeek: number[];
  lastRequestedOn: string | null;
  lastDeliveredOn: string | null;
};

/** Both dates are included, written as 2026-12-31. */
export type Period = { from: string; to: string };

type Comparison = { name: string; unitsInPeriod: number; unitsInPeriodBefore: number };

/** All items together. Totals only, and never user data. */
export type HistoryOverview = Omit<
  ItemHistory,
  "itemName" | "category" | "inStock" | "lastRequestedOn" | "lastDeliveredOn"
> & { topItems: Comparison[]; categories: Comparison[] };

type SearchableItem = {
  itemName: string;
  description: string | null;
  category: string | null;
};

function sum(numbers: number[]): number {
  return numbers.reduce((total, number) => total + number, 0);
}

function splitWords(text: string): string[] {
  return text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

/** True for the same word, a part of it (mask in masks) or a longer form (masks for mask). */
function isSameWord(itemWord: string, term: string): boolean {
  return (
    itemWord === term ||
    (term.length >= 3 && itemWord.includes(term)) ||
    (itemWord.length >= 4 && term.startsWith(itemWord))
  );
}

/** Pick the items that a search text or question is about, best match first. */
export function matchItems<T extends SearchableItem>(text: string, list: T[]): T[] {
  const terms = splitWords(text).filter((word) => !IGNORED_WORDS.has(word));
  // Many items share a size such as 500mg, so a size only counts next to a matching word
  const words = terms.filter((term) => !/^\d/.test(term));
  const required = words.length > 0 ? words : terms;

  const countMatches = (itemText: string, wanted: string[]) => {
    const itemWords = splitWords(itemText);
    return wanted.filter((term) => itemWords.some((word) => isSameWord(word, term))).length;
  };

  return list
    .map((item) => {
      const allText = `${item.itemName} ${item.description ?? ""} ${item.category ?? ""}`;
      const isMatch = countMatches(allText, required) > 0;
      // A match in the name counts twice
      const score = countMatches(allText, terms) + countMatches(item.itemName, terms);
      return { item, score: isMatch ? score : 0 };
    })
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_MATCHES)
    .map(({ item }) => item);
}

type LoadedPeriod = {
  period: Period;
  historyStartsOn: string | null;
  days: number;
  weeksShown: number;
  daysShown: number;
};

/** Fill in the dates the user left out: today as the end, and 4 weeks as the length. */
async function loadPeriod(chosen: Partial<Period>): Promise<LoadedPeriod> {
  const [row] = await db
    .select({
      today: sql<string>`localtimestamp::date::text`,
      historyStartsOn: sql<string | null>`min(${request.createdAt})::date::text`,
    })
    .from(request);

  const to = chosen.to ?? row!.today;
  const defaultFrom = new Date(Date.parse(to) - (DEFAULT_DAYS - 1) * DAY_MS);
  const from = chosen.from ?? defaultFrom.toISOString().slice(0, 10);
  const days = Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS) + 1;

  // Without a chosen start, the weeks also show the time before the period
  const weeksShown = chosen.from
    ? Math.min(MAX_WEEKS_SHOWN, Math.ceil(days / 7))
    : DEFAULT_WEEKS_SHOWN;

  return {
    period: { from, to },
    historyStartsOn: row!.historyStartsOn,
    days,
    weeksShown,
    daysShown: chosen.from ? Math.min(days, weeksShown * 7) : weeksShown * 7,
  };
}

/** Request totals per item. With item ids: only those items. */
async function loadRequestTotals({ period, days }: LoadedPeriod, itemIds?: number[]) {
  const daysBeforeEnd = sql`(${period.to}::date - ${request.createdAt}::date)`;
  const inPeriod = sql`${daysBeforeEnd} between 0 and ${days - 1}`;
  const inPeriodBefore = sql`${daysBeforeEnd} between ${days} and ${2 * days - 1}`;
  const isWaiting = sql`${request.status} = 'open' and not ${request.isCompleted}`;
  const units = request.requestedAmount;

  return db
    .select({
      itemId: request.itemId,
      waitingForApproval: sql<number>`coalesce(sum(${units}) filter (where ${isWaiting}), 0)::int`,
      unitsInPeriod: sql<number>`coalesce(sum(${units}) filter (where ${inPeriod}), 0)::int`,
      unitsInPeriodBefore: sql<number>`coalesce(sum(${units}) filter (where ${inPeriodBefore}), 0)::int`,
      requestsInPeriod: sql<number>`(count(*) filter (where ${inPeriod}))::int`,
      urgentRequestsInPeriod: sql<number>`(count(*) filter (where ${inPeriod} and ${request.isUrgent}))::int`,
      lastRequestedOn: sql<string | null>`max(${request.createdAt})::date::text`,
    })
    .from(request)
    .where(itemIds && inArray(request.itemId, itemIds))
    .groupBy(request.itemId);
}

/** Units per item and week, counted back from the last day of the period. */
async function loadWeeks({ period, daysShown }: LoadedPeriod, itemIds?: number[]) {
  const daysBeforeEnd = sql`(${period.to}::date - ${request.createdAt}::date)`;

  return db
    .select({
      itemId: request.itemId,
      weeksBeforeEnd: sql<number>`${daysBeforeEnd} / 7`.as("weeks_before_end"),
      units: sql<number>`sum(${request.requestedAmount})::int`,
    })
    .from(request)
    .where(
      and(
        sql`${daysBeforeEnd} between 0 and ${daysShown - 1}`,
        itemIds && inArray(request.itemId, itemIds),
      ),
    )
    .groupBy(request.itemId, sql`weeks_before_end`);
}

function toUnitsPerWeek(
  rows: { weeksBeforeEnd: number; units: number }[],
  weeksShown: number,
): number[] {
  const unitsPerWeek = Array<number>(weeksShown).fill(0);
  for (const row of rows) unitsPerWeek[weeksShown - 1 - row.weeksBeforeEnd]! += row.units;
  return unitsPerWeek;
}

function loadItems() {
  return db
    .select({
      itemId: items.itemId,
      itemName: items.itemName,
      description: items.description,
      category: categories.categoryName,
      inStock: items.remainingAmount,
    })
    .from(items)
    .leftJoin(categories, eq(items.categoryId, categories.categoryId));
}

/** Find the items a text is about, with their request history. Uses no AI. */
export async function searchItemHistory(text: string, chosen: Partial<Period> = {}) {
  const [loaded, list] = await Promise.all([loadPeriod(chosen), loadItems()]);
  const { period, historyStartsOn, weeksShown } = loaded;
  const matches = matchItems(text, list);
  if (matches.length === 0) return { period, historyStartsOn, items: [] };

  const itemIds = matches.map((item) => item.itemId);
  const [totals, weeks, deliveries] = await Promise.all([
    loadRequestTotals(loaded, itemIds),
    loadWeeks(loaded, itemIds),
    db
      .select({
        itemId: shipments.itemId,
        lastDeliveredOn: sql<string | null>`(max(${shipments.deliveryDate}) filter (where ${shipments.deliveryDate} <= localtimestamp))::date::text`,
      })
      .from(shipments)
      .where(inArray(shipments.itemId, itemIds))
      .groupBy(shipments.itemId),
  ]);

  const history = matches.map(({ itemId, itemName, category, inStock }): ItemHistory => {
    const requested = totals.find((row) => row.itemId === itemId);
    const delivered = deliveries.find((row) => row.itemId === itemId);
    return {
      itemName,
      category,
      inStock,
      waitingForApproval: requested?.waitingForApproval ?? 0,
      unitsInPeriod: requested?.unitsInPeriod ?? 0,
      unitsInPeriodBefore: requested?.unitsInPeriodBefore ?? 0,
      requestsInPeriod: requested?.requestsInPeriod ?? 0,
      urgentRequestsInPeriod: requested?.urgentRequestsInPeriod ?? 0,
      unitsPerWeek: toUnitsPerWeek(
        weeks.filter((row) => row.itemId === itemId),
        weeksShown,
      ),
      lastRequestedOn: requested?.lastRequestedOn ?? null,
      lastDeliveredOn: delivered?.lastDeliveredOn ?? null,
    };
  });
  return { period, historyStartsOn, items: history };
}

/** Add up rows with the same name, most requested first. */
function compareByName(rows: Comparison[]): Comparison[] {
  const totals = new Map<string, Comparison>();
  for (const row of rows) {
    const total = totals.get(row.name) ?? {
      name: row.name,
      unitsInPeriod: 0,
      unitsInPeriodBefore: 0,
    };
    total.unitsInPeriod += row.unitsInPeriod;
    total.unitsInPeriodBefore += row.unitsInPeriodBefore;
    totals.set(row.name, total);
  }
  return [...totals.values()].sort((a, b) => b.unitsInPeriod - a.unitsInPeriod);
}

/** The history of all items together, for a question that names no item. */
export async function getHistoryOverview(chosen: Partial<Period> = {}) {
  const loaded = await loadPeriod(chosen);
  const [list, totals, weeks] = await Promise.all([
    loadItems(),
    loadRequestTotals(loaded),
    loadWeeks(loaded),
  ]);

  const itemById = new Map(list.map((item) => [item.itemId, item]));
  const requestedItems = totals.flatMap((row) => {
    const item = row.itemId === null ? undefined : itemById.get(row.itemId);
    return item ? [{ ...row, item }] : [];
  });

  const overview: HistoryOverview = {
    waitingForApproval: sum(totals.map((row) => row.waitingForApproval)),
    unitsInPeriod: sum(totals.map((row) => row.unitsInPeriod)),
    unitsInPeriodBefore: sum(totals.map((row) => row.unitsInPeriodBefore)),
    requestsInPeriod: sum(totals.map((row) => row.requestsInPeriod)),
    urgentRequestsInPeriod: sum(totals.map((row) => row.urgentRequestsInPeriod)),
    unitsPerWeek: toUnitsPerWeek(weeks, loaded.weeksShown),
    topItems: compareByName(
      requestedItems.map(({ item, ...row }) => ({ ...row, name: item.itemName })),
    ).slice(0, TOP_ITEMS),
    categories: compareByName(
      requestedItems.map(({ item, ...row }) => ({ ...row, name: item.category ?? "No category" })),
    ),
  };
  return { period: loaded.period, historyStartsOn: loaded.historyStartsOn, overview };
}
