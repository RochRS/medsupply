import { formatDate, type WeekBar } from "@/lib/ai";
import { cn } from "@/lib/utils";

const BAR_COLOR = {
  period: "bg-sky-700 dark:bg-sky-400",
  before: "bg-slate-300 dark:bg-slate-600",
  forecast: "border border-dashed border-sky-700 bg-sky-100 dark:border-sky-400 dark:bg-slate-900",
};

function Legend({ color, label }: { color: string; label: string }) {
  return (
    <span className="flex items-center gap-1">
      <span className={cn("size-2.5 rounded-sm", color)} />
      {label}
    </span>
  );
}

/** Units per week as standing bars. "small" leaves out the title and legend. */
export function WeekChart({ weeks, small = false }: { weeks: WeekBar[]; small?: boolean }) {
  const highest = Math.max(...weeks.map((week) => week.units));
  if (weeks.length < 2 || highest === 0) return null;

  const busiest = weeks.find((week) => week.units === highest)!;
  const hasKind = (kind: WeekBar["kind"]) => weeks.some((week) => week.kind === kind);

  return (
    <figure className="flex flex-col gap-1 text-[11px] text-slate-500 dark:text-slate-400">
      {small ? null : (
        <figcaption className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="text-xs font-semibold text-rkz-navy dark:text-white">
            Stuks per week
          </span>
          {hasKind("before") ? (
            <>
              <Legend color={BAR_COLOR.period} label="gekozen periode" />
              <Legend color={BAR_COLOR.before} label="ervoor" />
            </>
          ) : null}
          {hasKind("forecast") ? (
            <Legend color={BAR_COLOR.forecast} label="schatting AI, gemiddeld per week" />
          ) : null}
        </figcaption>
      )}
      <div
        role="img"
        aria-label={`Stuks per week vanaf ${formatDate(weeks[0].from)}. Hoogste week: ${busiest.units} stuks, vanaf ${formatDate(busiest.from)}.`}
        className={cn(
          "flex items-end gap-0.5 border-b border-slate-200 dark:border-slate-600",
          small ? "h-8" : "h-28",
        )}
      >
        {weeks.map((week) => (
          <div
            key={week.from}
            title={`Week vanaf ${formatDate(week.from)}: ${week.units} stuks`}
            className="flex h-full min-w-0 flex-1 items-end"
          >
            <div
              className={cn("w-full rounded-t-sm", BAR_COLOR[week.kind ?? "period"])}
              style={{ height: `${(week.units / highest) * 100}%` }}
            />
          </div>
        ))}
      </div>
      {small ? null : (
        <div className="flex justify-between gap-2">
          <span>{formatDate(weeks[0].from)}</span>
          <span>hoogste week: {highest} stuks</span>
          <span>{formatDate(weeks.at(-1)!.from)}</span>
        </div>
      )}
    </figure>
  );
}

type BarListProps = {
  title: string;
  unit: string;
  rows: { name: string; value: number; before?: number }[];
};

/** Lying bars to compare items, with an optional second bar for the period before. */
export function BarList({ title, unit, rows }: BarListProps) {
  const highest = Math.max(...rows.flatMap((row) => [row.value, row.before ?? 0]));
  if (rows.length === 0 || highest === 0) return null;

  const width = (value: number) => ({ width: `${(value / highest) * 100}%` });
  const hasBefore = rows.some((row) => row.before !== undefined);

  return (
    <figure className="flex flex-col gap-2 text-xs text-slate-500 dark:text-slate-400">
      <figcaption className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
        <span className="text-xs font-semibold text-rkz-navy dark:text-white">{title}</span>
        {hasBefore ? (
          <>
            <Legend color={BAR_COLOR.period} label="periode" />
            <Legend color={BAR_COLOR.before} label="ervoor" />
          </>
        ) : null}
      </figcaption>
      <ul className="flex flex-col gap-2">
        {rows.map((row) => (
          <li key={row.name}>
            <div className="flex justify-between gap-2">
              <span className="truncate">{row.name}</span>
              <span className="shrink-0 tabular-nums">
                {row.value} {unit}
                {row.before === undefined ? "" : ` (ervoor ${row.before})`}
              </span>
            </div>
            <div className={cn("mt-0.5 h-2 rounded-sm", BAR_COLOR.period)} style={width(row.value)} />
            {row.before === undefined ? null : (
              <div
                className={cn("mt-0.5 h-1.5 rounded-sm", BAR_COLOR.before)}
                style={width(row.before)}
              />
            )}
          </li>
        ))}
      </ul>
    </figure>
  );
}
