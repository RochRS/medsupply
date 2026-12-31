/** Both dates are included, written as 2026-12-31. */
export type Period = { from: string; to: string };

/** One bar: "before" is outside the chosen period, "forecast" is an estimate of the AI. */
export type WeekBar = { from: string; units: number; kind?: "before" | "forecast" };

type Suggestion = {
  itemName?: string;
  priority: "high" | "medium" | "low";
  action: string;
  reason: string;
};

export type AiAnswer = {
  generatedAt: string;
  answer?: string;
  basedOn?: string[];
  period?: Period;
  /** Figures from the database for the charts. */
  chart?: {
    unitsPerWeek: number[];
    items: { name: string; unitsInPeriod: number; unitsInPeriodBefore: number }[];
  };
  daysLeft?: { name: string; days: number }[];
  figures?: {
    weeks: { from: string; units: number }[];
    topItems: { name: string; unitsLast4Weeks: number; units4WeeksBefore: number }[];
  };
  summary?: string;
  trends?: string[];
  suggestions?: Suggestion[];
  forecast?: {
    expectedUnits: number;
    lowUnits: number;
    highUnits: number;
    weeks: number;
    explanation: string;
    needsReview: boolean;
  } | null;
};

export function formatDate(value: string | null) {
  return value ? new Date(`${value}T00:00:00`).toLocaleDateString("nl-NL") : "nooit";
}

function addDays(date: string, days: number) {
  const result = new Date(`${date}T00:00:00Z`);
  result.setUTCDate(result.getUTCDate() + days);
  return result.toISOString().slice(0, 10);
}

/**
 * Give each week its start date. The last week ends on the last day of the period,
 * so the first week can be shorter and then starts on the first day.
 */
export function toWeekBars(unitsPerWeek: number[], period: Period): WeekBar[] {
  return unitsPerWeek.map((units, index) => {
    const from = addDays(period.to, -7 * (unitsPerWeek.length - index) + 1);
    if (addDays(from, 6) < period.from) return { from, units, kind: "before" };
    return { from: from < period.from ? period.from : from, units };
  });
}

/** The past weeks, followed by the forecast spread evenly over the coming weeks. */
export function toForecastBars(
  weeks: { from: string; units: number }[],
  forecast: AiAnswer["forecast"],
): WeekBar[] {
  const lastWeek = weeks.at(-1);
  if (!forecast || !lastWeek) return weeks;
  const coming = Array.from({ length: forecast.weeks }, (_, index) => ({
    from: addDays(lastWeek.from, 7 * (index + 1)),
    units: Math.round(forecast.expectedUnits / forecast.weeks),
    kind: "forecast" as const,
  }));
  return [...weeks, ...coming];
}

export function aiErrorText(error: Error) {
  return error.message === "AI is not configured"
    ? "De AI staat uit: er is nog geen API-sleutel ingesteld."
    : "De AI gaf geen bruikbaar antwoord. Wacht een minuut en probeer het opnieuw.";
}
