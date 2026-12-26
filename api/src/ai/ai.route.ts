import { Hono, type Context } from "hono";
import { ERROR_CODE_MAP } from "../constants/http-status-codes.js";
import { ROLE_NAMES } from "../database/seed/seed-roles.js";
import { requireRole } from "../middleware/auth.js";
import type { AppEnv } from "../types/hono.js";
import { explainHistory, suggestStockActions } from "./advice.js";
import { readAiConfig, type AiConfig } from "./ai-client.js";
import { getHistoryFigures } from "./history-data.js";
import { getStockData } from "./stock-data.js";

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

// POST, not GET: every call costs money at the AI provider

// What needs attention now
ai.post("/suggestions", (c) =>
  respondWithAdvice(c, async (config) => {
    const stock = await getStockData();
    const advice = await suggestStockActions(stock, config);
    return { itemsAnalysed: stock.length, ...advice };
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
