import { z } from "zod";

const DEFAULT_BASE_URL = "https://api.openai.com/v1";
const DEFAULT_MODEL = "gpt-6-luna";
const TIMEOUT_MS = 60_000;

export type AiConfig = { apiKey: string; baseUrl: string; model: string };

const completionSchema = z.object({
  choices: z
    .array(z.object({ message: z.object({ content: z.string() }) }))
    .min(1),
});

/** Read the AI settings from the environment, or null when there is no API key. */
export function readAiConfig(): AiConfig | null {
  const apiKey = process.env.AI_API_KEY?.trim();
  if (!apiKey) return null;

  return {
    apiKey,
    baseUrl: (process.env.AI_BASE_URL?.trim() || DEFAULT_BASE_URL).replace(/\/$/, ""),
    model: process.env.AI_MODEL?.trim() || DEFAULT_MODEL,
  };
}

/** Send instructions and data to the AI and return its answer, checked against the schema. */
export async function askAi<T extends z.ZodType>(
  config: AiConfig,
  instructions: string,
  data: unknown,
  answerSchema: T,
): Promise<z.infer<T>> {
  const response = await fetch(`${config.baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${config.apiKey}`,
    },
    body: JSON.stringify({
      model: config.model,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: instructions },
        { role: "user", content: JSON.stringify(data) },
      ],
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });

  // Status only: the provider's error text can repeat part of the API key
  if (!response.ok) {
    throw new Error(`AI provider answered with status ${response.status}`);
  }

  const completion = completionSchema.parse(await response.json());
  return answerSchema.parse(
    JSON.parse(completion.choices[0]!.message.content),
  );
}
