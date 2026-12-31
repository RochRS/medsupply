import { BarList, WeekChart } from "@/components/global/ai-charts";
import { formatDate, toForecastBars, toWeekBars, type AiAnswer } from "@/lib/ai";
import { cn } from "@/lib/utils";

const PRIORITY = {
  high: { label: "Hoog", className: "bg-rkz-red text-white" },
  medium: { label: "Middel", className: "bg-amber-100 text-amber-900" },
  low: { label: "Laag", className: "bg-slate-100 text-slate-700" },
};

const TOP_ITEMS_SHOWN = 5;

/** The charts that belong to an answer, drawn from figures of the database. */
function AnswerCharts({ data }: { data: AiAnswer }) {
  const { chart, period, figures, daysLeft, forecast } = data;
  return (
    <>
      {chart && period ? (
        <>
          <WeekChart weeks={toWeekBars(chart.unitsPerWeek, period)} />
          <BarList
            title="Per artikel"
            unit="stuks"
            rows={chart.items.map((item) => ({
              name: item.name,
              value: item.unitsInPeriod,
              before: item.unitsInPeriodBefore,
            }))}
          />
        </>
      ) : null}
      {figures ? (
        <>
          <WeekChart weeks={toForecastBars(figures.weeks, forecast)} />
          <BarList
            title="Meest gevraagd, laatste 4 weken"
            unit="stuks"
            rows={figures.topItems.slice(0, TOP_ITEMS_SHOWN).map((item) => ({
              name: item.name,
              value: item.unitsLast4Weeks,
              before: item.units4WeeksBefore,
            }))}
          />
        </>
      ) : null}
      {daysLeft ? (
        <BarList
          title="Hoelang is er nog voorraad?"
          unit="dagen"
          rows={daysLeft.map((item) => ({ name: item.name, value: item.days }))}
        />
      ) : null}
    </>
  );
}

/** Shows any answer of the AI: a direct answer, trends, advice or a forecast. */
export function AiAnswerView({ data }: { data: AiAnswer }) {
  const { forecast } = data;
  return (
    <div className="flex flex-col gap-3 text-sm text-slate-800 dark:text-slate-100">
      <p className="whitespace-pre-line">{data.answer ?? data.summary}</p>

      <AnswerCharts data={data} />

      {data.trends?.length ? (
        <ul className="list-disc space-y-1 pl-5">
          {data.trends.map((trend) => (
            <li key={trend}>{trend}</li>
          ))}
        </ul>
      ) : null}

      {data.suggestions?.map((suggestion) => (
        <div
          key={`${suggestion.itemName}-${suggestion.action}-${suggestion.reason}`}
          className="rounded-xl border border-slate-200 p-3 dark:border-slate-700"
        >
          <p className="font-medium">
            <span
              className={cn(
                "mr-2 rounded px-1.5 py-0.5 text-[10px] font-bold uppercase",
                PRIORITY[suggestion.priority].className,
              )}
            >
              {PRIORITY[suggestion.priority].label}
            </span>
            {suggestion.itemName ? `${suggestion.itemName}: ` : ""}
            {suggestion.action}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{suggestion.reason}</p>
        </div>
      ))}

      {forecast ? (
        <div className="rounded-xl bg-sky-50 p-3 dark:bg-slate-900">
          <p className="font-medium">
            Schatting voor {forecast.weeks} weken: {forecast.expectedUnits} stuks (
            {forecast.lowUnits} tot {forecast.highUnits})
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{forecast.explanation}</p>
          {forecast.needsReview ? (
            <p className="mt-1 text-xs font-medium text-red-600">
              Wijkt sterk af van eerdere weken. Controleer dit zelf.
            </p>
          ) : null}
        </div>
      ) : null}

      <p className="text-[11px] text-slate-500 dark:text-slate-400">
        {data.period
          ? `Periode: ${formatDate(data.period.from)} t/m ${formatDate(data.period.to)}. `
          : ""}
        {data.basedOn?.length ? `Gebaseerd op: ${data.basedOn.join(", ")}. ` : ""}
        Antwoord van een AI, controleer belangrijke cijfers.
      </p>
    </div>
  );
}
