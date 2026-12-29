# AI advice

This part of the API reads the stock and the request history, and asks an AI what stands out,
what to expect and what to do about it. The advice is for the pharmacist, who always decides.

## How it works

The database does the counting. The AI only gets the totals and explains them.

```mermaid
flowchart TB
    user(["Admin or apotheker"])
    route["AI endpoint<br/>checks login, role and key"]
    db[("PostgreSQL<br/>adds up the orders")]
    figures["Totals<br/>per day, week and item"]
    ai["AI provider<br/>explains and estimates"]
    check["Our checks<br/>shape, items, forecast"]
    result(["Advice + real figures"])

    user -->|"POST"| route
    route -->|"read only"| db
    db -->|"sums and counts"| figures
    figures -->|"totals, no staff data"| ai
    ai -->|"JSON answer"| check
    check -->|"approved answer"| result
    figures -->|"history only: the same figures"| result

    classDef ours fill:#dbeafe,stroke:#1d4ed8,color:#0f172a
    classDef outside fill:#ffedd5,stroke:#c2410c,color:#0f172a
    class route,db,figures,check ours
    class ai outside
```

Blue runs in MedSupply. Orange is an outside company.

For example, 100 orders in one day become one line for the AI:

```json
{ "from": "2026-12-25", "orders": 100, "units": 650, "urgentOrders": 10, "largestOrder": 8 }
```

## The two endpoints

| | `POST /api/ai/suggestions` | `POST /api/ai/history` |
| --- | --- | --- |
| Question | What needs attention now? | What does the past show, and what comes next? |
| The AI gets | One line per item: stock, demand, waiting requests, days left, next expiry date, last expired date | Totals for the last 14 days and up to 26 weeks, the top 10 items, all categories |
| You get back | Summary and suggestions | Summary, trends, suggestions, a 4-week forecast and the figures |

Both need a login as admin or apotheker, and neither needs a request body.
The AI writes its texts in Dutch. The field names and priorities stay in English.

An expired delivery is a reason to check the shelf. The database does not record how much of a delivery is left.

## Limits we built in

| Risk | What the code does |
| --- | --- |
| The AI makes up an item | Suggestions for unknown items are dropped (`/suggestions`). |
| There is too little history | `forecast` is `null` with less than 8 weeks of history. |
| The forecast is strange | `needsReview` is `true` when it is more than double the busiest 4 weeks, or less than half of the quietest. |
| The answer is not in the agreed format | It is refused, and the caller gets an error. |
| Private data leaks | Names, email addresses and departments are never sent. |
| The AI changes something | It cannot. This part only reads from the database. |

The forecast is still an estimate by an AI. The same figures can give a different answer next time.

## Turn it on

Add a key to `api/.env` and restart the API. Never commit this file.

| Variable | Needed? | Default |
| --- | --- | --- |
| `AI_API_KEY` | Yes | None, the feature is off without it |
| `AI_BASE_URL` | No | `https://api.openai.com/v1` |
| `AI_MODEL` | No | `gpt-6-luna` |

Other providers work too if they offer the same chat completions API. Every call costs money.

## Errors

| Status | Error | Meaning |
| --- | --- | --- |
| 401 | `AUTHENTICATION_REQUIRED` | Not logged in |
| 403 | `INSUFFICIENT_ROLE` | Not an admin or apotheker |
| 502 | `AI_REQUEST_FAILED` | Reading the data or asking the AI failed, see the API log |
| 503 | `AI_NOT_CONFIGURED` | `AI_API_KEY` is empty |

## Files

| File | What it does |
| --- | --- |
| `ai.route.ts` | The two endpoints |
| `stock-data.ts` | Reads the current stock |
| `history-data.ts` | Adds up the request history |
| `advice.ts` | The instructions for the AI and the checks on its answer |
| `ai-client.ts` | Sends the request to the AI provider |

To remove the feature, delete this folder, `src/test/ai-advice.test.ts` and the `ai` lines in `src/index.ts`.

## Not built yet

- A button or page in the web app
- History for one item or category
- Letting the AI ask for more detail by itself
