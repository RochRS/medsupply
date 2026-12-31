import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { answerQuestion, explainHistory, suggestStockActions } from "../ai/advice.js";
import { readAiConfig } from "../ai/ai-client.js";
import type { HistoryFigures } from "../ai/history-data.js";
import { matchItems } from "../ai/item-history.js";
import type { StockItem } from "../ai/stock-data.js";

// A local server plays the AI provider, so these tests need no key or internet

const stock: StockItem[] = [
  {
    itemId: 1,
    itemName: "Tissue Forceps",
    category: "Surgical",
    inStock: 4,
    requestedLast30Days: 25,
    waitingForApproval: 25,
    urgentWaiting: 25,
    daysOfStockLeft: 4,
    nextExpiryDate: null,
    lastExpiredDate: "2026-01-31",
  },
];

let server: Server;
let answer: { status: number; content: string };
let received: { url?: string; authorization?: string; body: string };

const config = () => ({
  apiKey: "test-key",
  baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
  model: "test-model",
});

const suggestion = (itemId: number) => ({
  itemId,
  priority: "high",
  action: "Reorder",
  reason: "4 left",
});

beforeAll(async () => {
  server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    received = { url: req.url, authorization: req.headers.authorization, body };
    res.writeHead(answer.status, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({ choices: [{ message: { content: answer.content } }] }),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
});

afterAll(() => {
  server.closeAllConnections();
  server.close();
});

describe("suggestStockActions", () => {
  it("sends the stock with the API key and returns the suggestions", async () => {
    answer = {
      status: 200,
      content: JSON.stringify({ summary: "Low", suggestions: [suggestion(1)] }),
    };

    const advice = await suggestStockActions(stock, config());

    expect(received.url).toBe("/chat/completions");
    expect(received.authorization).toBe("Bearer test-key");
    expect(JSON.parse(JSON.parse(received.body).messages[1].content)).toEqual(stock);
    expect(advice).toEqual({
      summary: "Low",
      suggestions: [{ ...suggestion(1), itemName: "Tissue Forceps" }],
    });
  });

  it("drops items that are not in the stock data", async () => {
    answer = {
      status: 200,
      content: JSON.stringify({ summary: "", suggestions: [suggestion(999)] }),
    };

    expect((await suggestStockActions(stock, config())).suggestions).toEqual([]);
  });

  it("rejects an answer that is not in the agreed shape", async () => {
    answer = { status: 200, content: "Sure! Order more forceps." };
    await expect(suggestStockActions(stock, config())).rejects.toThrow();
  });

  it("reports a provider error without the API key", async () => {
    answer = { status: 401, content: "bad key test-key" };
    await expect(suggestStockActions(stock, config())).rejects.toThrow(
      /^AI provider answered with status 401$/,
    );
  });
});

describe("explainHistory", () => {
  // Every week has 100 units, so 4 weeks normally add up to 400
  const history = (weeksOfHistory: number): HistoryFigures => ({
    weeksOfHistory,
    days: [],
    weeks: Array.from({ length: weeksOfHistory }, () => ({
      from: "2026-01-01",
      orders: 10,
      units: 100,
      urgentOrders: 1,
      largestOrder: 20,
    })),
    topItems: [],
    categories: [],
  });

  const answerWithForecast = (expectedUnits: number, highUnits = 5000) => {
    const forecast = { expectedUnits, lowUnits: 0, highUnits, explanation: "" };
    answer = {
      status: 200,
      content: JSON.stringify({
        summary: "Stable",
        trends: [],
        suggestions: [],
        forecast,
      }),
    };
  };

  it("labels the forecast as an estimate", async () => {
    answerWithForecast(420);
    const { forecast } = await explainHistory(history(8), config());
    expect(forecast).toMatchObject({
      expectedUnits: 420,
      weeks: 4,
      isEstimate: true,
      needsReview: false,
    });
  });

  it.each([801, 199])("flags an unusual forecast of %d units", async (units) => {
    answerWithForecast(units);
    const { forecast } = await explainHistory(history(8), config());
    expect(forecast?.needsReview).toBe(true);
  });

  it("gives no forecast with too little history, even if the AI does", async () => {
    answerWithForecast(420);
    expect((await explainHistory(history(7), config())).forecast).toBeNull();
  });

  it("rejects a forecast outside its own limits", async () => {
    answerWithForecast(420, 300);
    await expect(explainHistory(history(8), config())).rejects.toThrow();
  });
});

describe("answerQuestion", () => {
  it("sends the question with only the period and the matching items", async () => {
    answer = { status: 200, content: JSON.stringify({ answer: "12 stuks" }) };
    const items = [
      {
        itemName: "Paracetamol 500mg",
        category: "Medications",
        inStock: 75,
        waitingForApproval: 0,
        unitsInPeriod: 12,
        unitsInPeriodBefore: 0,
        requestsInPeriod: 2,
        urgentRequestsInPeriod: 0,
        unitsPerWeek: [4, 8],
        lastRequestedOn: "2026-01-31",
        lastDeliveredOn: null,
      },
    ];

    const data = {
      period: { from: "2026-01-04", to: "2026-01-31" },
      historyStartsOn: "2025-08-01",
      items,
    };

    expect(await answerQuestion("Hoeveel paracetamol?", data, config())).toEqual({
      answer: "12 stuks",
    });
    expect(JSON.parse(JSON.parse(received.body).messages[1].content)).toEqual({
      question: "Hoeveel paracetamol?",
      ...data,
    });
  });
});

describe("matchItems", () => {
  const list = [
    { itemName: "Paracetamol 500mg", description: "Tabletten", category: "Medications" },
    { itemName: "Metformine 500mg", description: "Tabletten", category: "Medications" },
    { itemName: "Surgical Face Masks", description: "Chirurgische maskers, 50 stuks", category: "PPE" },
    { itemName: "Nitrile Gloves", description: "Nitril handschoenen, 100 stuks", category: "PPE" },
  ];
  const namesFor = (text: string) => matchItems(text, list).map((item) => item.itemName);

  it.each([
    ["Hoeveel paracetamol is er deze maand gevraagd?", ["Paracetamol 500mg"]],
    ["paracetamol 500mg", ["Paracetamol 500mg"]],
    ["handschoen", ["Nitrile Gloves"]],
    ["Zijn er genoeg maskers?", ["Surgical Face Masks"]],
    ["500mg", ["Paracetamol 500mg", "Metformine 500mg"]],
    ["Hoeveel stuks zijn er vandaag gevraagd met spoed?", []],
  ])("finds the items for: %s", (text, expected) => {
    expect(namesFor(text)).toEqual(expected);
  });
});

describe("readAiConfig", () => {
  it("returns null without an API key", () => {
    delete process.env.AI_API_KEY;
    expect(readAiConfig()).toBeNull();
  });
});
