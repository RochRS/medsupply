import { useQuery } from "@tanstack/react-query";
import { AiAnswerView } from "@/components/global/ai-answer-view";
import { LoadingSpinner } from "@/components/global/loading-spinner";
import { Button } from "@/components/ui/button";
import { apiClient } from "@/config/api";
import { aiErrorText, type AiAnswer } from "@/lib/ai";
import { useAppUser } from "@/lib/roles";

const KEEP_ANSWER_MS = 60 * 60_000;

type OverviewPartProps = {
  title: string;
  description: string;
  path: "/ai/history" | "/ai/suggestions";
};

/** One AI answer that is only made after a click, because every call costs tokens. */
function OverviewPart({ title, description, path }: OverviewPartProps) {
  const answer = useQuery({
    queryKey: ["ai-overview", path],
    queryFn: async () => (await apiClient(path, { method: "POST" })) as AiAnswer,
    enabled: false,
    retry: false,
    gcTime: KEEP_ANSWER_MS, // the other page shows the same answer without a new call
  });

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-rkz-navy dark:text-white">{title}</h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {answer.data
              ? `Gemaakt op ${new Date(answer.data.generatedAt).toLocaleString("nl-NL", { dateStyle: "short", timeStyle: "short" })}`
              : description}
          </p>
        </div>
        <Button
          type="button"
          size="lg"
          variant={answer.data ? "outline" : "default"}
          className={answer.data ? undefined : "bg-sky-700 text-white hover:bg-sky-800"}
          aria-label={`${title}: ${answer.data ? "vernieuwen" : "maken"}`}
          disabled={answer.isFetching}
          onClick={() => void answer.refetch()}
        >
          {answer.data ? "Vernieuwen" : "Maken"}
        </Button>
      </div>

      <div aria-live="polite">
        {answer.isFetching ? <LoadingSpinner label="De AI denkt na..." /> : null}
        {answer.isError && !answer.isFetching ? (
          <p className="text-sm text-red-600">{aiErrorText(answer.error)}</p>
        ) : null}
        {answer.data && !answer.isFetching ? <AiAnswerView data={answer.data} /> : null}
      </div>
    </div>
  );
}

/** The whole picture at the top of a page. Only for admin and apotheker. */
export function AiOverview() {
  const { isApotheker } = useAppUser();
  if (!isApotheker) return null;

  return (
    <section
      aria-label="Het hele beeld"
      className="flex flex-col gap-4 rounded-2xl border border-slate-200/70 bg-white p-4 dark:border-slate-700 dark:bg-slate-800 sm:p-5"
    >
      <h2 className="font-bold text-rkz-navy dark:text-white">Het hele beeld</h2>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <OverviewPart
          title="Trends en verwachting"
          description="Wat laat de geschiedenis zien, en wat komt er in de volgende 4 weken?"
          path="/ai/history"
        />
        <OverviewPart
          title="Voorraadadvies"
          description="Wat heeft nu aandacht nodig?"
          path="/ai/suggestions"
        />
      </div>
    </section>
  );
}
