import { Hono, type Context } from "hono";
import { z } from "zod";
import { ERROR_CODE_MAP } from "../constants/http-status-codes.js";
import { ROLE_NAMES } from "../database/seed/seed-roles.js";
import { requireRole } from "../middleware/auth.js";
import type { AppEnv } from "../types/hono.js";
import {
  answerQuestion,
  explainHistory,
  suggestStockActions,
  type QuestionData,
} from "./advice.js";
import { readAiConfig, type AiConfig } from "./ai-client.js";
import { getHistoryFigures } from "./history-data.js";
import { getHistoryOverview, searchItemHistory, type Period } from "./item-history.js";
import { getStockData } from "./stock-data.js";

const ITEMS_IN_OVERVIEW = 10;
const ITEMS_IN_CHART = 8;

const textSchema = z.string().trim().min(3).max(300);
const periodFields = { from: z.iso.date().optional(), to: z.iso.date().optional() };
const isPeriodInOrder = ({ from, to }: { from?: string | undefined; to?: string | undefined }) =>
  !from || !to || from <= to;

const searchSchema = z.object({ q: textSchema, ...periodFields }).refine(isPeriodInOrder);
const questionSchema = z
  .object({ question: textSchema, ...periodFields })
  .refine(isPeriodInOrder);

export const ai = new Hono<AppEnv>();

ai.use("*", requireRole(ROLE_NAMES.ADMIN, ROLE_NAMES.APOTHEKER));

/** Run one AI question and turn a missing key or a failure into a clear response. */
async function respondWithAdvice(
  c: Context<AppEnv>,
  getAdvice: (config: AiConfig) => Promise<object>,
) {
  const config = readAiConfig();
  if (!config) {
    return c.json(
      { message: "AI is not configured", error: "AI_NOT_CONFIGURED" },
      ERROR_CODE_MAP.SERVICE_UNAVAILABLE,
    );
  }

  try {
    const advice = await getAdvice(config);
    return c.json({ generatedAt: new Date().toISOString(), ...advice });
  } catch (error) {
    console.error(`ai ${c.req.path} error:`, error);
    return c.json(
      { message: "Could not get suggestions", error: "AI_REQUEST_FAILED" },
      ERROR_CODE_MAP.BAD_GATEWAY,
    );
  }
}

// Quick search in the history. Uses no AI, so it is free and works without a key
ai.get("/search", async (c) => {
  const query = searchSchema.safeParse(c.req.query());
  if (!query.success) {
    return c.json(
      { message: "Search needs 3 to 300 characters and a valid period", error: "INVALID_SEARCH" },
      ERROR_CODE_MAP.BAD_REQUEST,
    );
  }

  try {
    const { q, ...period } = query.data;
    return c.json(await searchItemHistory(q, period));
  } catch (error) {
    console.error("ai GET /search error:", error);
    return c.json(
      { message: "Could not search the history", error: "SEARCH_FAILED" },
      ERROR_CODE_MAP.INTERNAL_SERVER_ERROR,
    );
  }
});

// POST, not GET: every call below costs money at the AI provider

// What needs attention now
ai.post("/suggestions", (c) =>
  respondWithAdvice(c, async (config) => {
    const stock = await getStockData();
    const advice = await suggestStockActions(stock, config);
    const daysLeft = stock.flatMap(({ itemName, daysOfStockLeft }) =>
      daysOfStockLeft === null ? [] : [{ name: itemName, days: daysOfStockLeft }],
    );
    return {
      itemsAnalysed: stock.length,
      ...advice,
      daysLeft: daysLeft.slice(0, ITEMS_IN_CHART),
    };
  }),
);

// What the request history shows, and what may come next
ai.post("/history", (c) =>
  respondWithAdvice(c, async (config) => {
    const figures = await getHistoryFigures();
    const advice = await explainHistory(figures, config);
    return { ...advice, figures };
  }),
);

/** Only the matching items, or a short overview when the question names no item. */
async function getQuestionData(
  question: string,
  period: Partial<Period>,
): Promise<QuestionData> {
  const search = await searchItemHistory(question, period);
  if (search.items.length > 0) return search;

  const [history, stock] = await Promise.all([getHistoryOverview(period), getStockData()]);
  const runsOutFirst = stock
    .slice(0, ITEMS_IN_OVERVIEW)
    .map(({ itemName, inStock, daysOfStockLeft, nextExpiryDate, lastExpiredDate }) => ({
      itemName,
      inStock,
      daysOfStockLeft,
      nextExpiryDate,
      lastExpiredDate,
    }));
  return { ...history, runsOutFirst };
}

/** The figures for the charts. They come from the database, never from the AI. */
function getChartFigures(data: QuestionData) {
  if ("overview" in data) {
    const { unitsPerWeek, topItems } = data.overview;
    return { unitsPerWeek, items: topItems.slice(0, ITEMS_IN_CHART) };
  }
  const weekCount = data.items[0]?.unitsPerWeek.length ?? 0;
  return {
    unitsPerWeek: Array.from({ length: weekCount }, (_, week) =>
      data.items.reduce((total, item) => total + item.unitsPerWeek[week]!, 0),
    ),
    items: data.items.map(({ itemName, unitsInPeriod, unitsInPeriodBefore }) => ({
      name: itemName,
      unitsInPeriod,
      unitsInPeriodBefore,
    })),
  };
}

// One question about the history
ai.post("/question", async (c) => {
  const body = questionSchema.safeParse(await c.req.json().catch(() => null));
  if (!body.success) {
    return c.json(
      { message: "Question needs 3 to 300 characters and a valid period", error: "INVALID_QUESTION" },
      ERROR_CODE_MAP.BAD_REQUEST,
    );
  }

  return respondWithAdvice(c, async (config) => {
    const { question, ...period } = body.data;
    const data = await getQuestionData(question, period);
    const { answer } = await answerQuestion(question, data, config);
    return {
      answer,
      period: data.period,
      basedOn: "items" in data ? data.items.map((item) => item.itemName) : [],
      chart: getChartFigures(data),
    };
  });
});
