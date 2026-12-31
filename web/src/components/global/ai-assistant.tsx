import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { HugeiconsIcon } from "@hugeicons/react";
import { AiChat02Icon, Cancel01Icon } from "@hugeicons/core-free-icons";
import { AiAnswerView } from "@/components/global/ai-answer-view";
import { WeekChart } from "@/components/global/ai-charts";
import { LoadingSpinner } from "@/components/global/loading-spinner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { apiClient } from "@/config/api";
import { aiErrorText, formatDate, toWeekBars, type AiAnswer, type Period } from "@/lib/ai";

const MIN_TEXT_LENGTH = 3;
const MAX_TEXT_LENGTH = 300;
const SEARCH_DELAY_MS = 300; // wait until the user stops typing
const ANSWER_FRESH_MS = 10 * 60_000; // the same question again costs no tokens in this time

/** Empty dates mean the last 4 weeks. */
type Question = { text: string; from: string; to: string };

type SearchResult = {
  period: Period;
  items: {
    itemName: string;
    inStock: number;
    unitsInPeriod: number;
    unitsInPeriodBefore: number;
    unitsPerWeek: number[];
    lastRequestedOn: string | null;
  }[];
};

function useDelayed(value: string, delayMs: number) {
  const [delayed, setDelayed] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDelayed(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return delayed;
}

/** Results from the database while typing. Uses no AI. */
function QuickSearch({ text, from, to }: Question) {
  const search = useQuery({
    queryKey: ["ai-search", text, from, to],
    queryFn: async () => {
      const query = new URLSearchParams({ q: text });
      if (from) query.set("from", from);
      if (to) query.set("to", to);
      return (await apiClient(`/ai/search?${query}`)) as SearchResult;
    },
  });

  if (search.isPending) return <LoadingSpinner label="Zoeken..." />;
  if (search.isError) {
    return <p className="text-sm text-red-600">Zoeken is niet gelukt.</p>;
  }

  const { period, items } = search.data;
  if (items.length === 0) {
    return (
      <p className="text-sm text-slate-500 dark:text-slate-400">
        Geen artikel gevonden. De AI krijgt dan een kort overzicht van alles.
      </p>
    );
  }

  return (
    <>
      <p className="text-xs text-slate-500 dark:text-slate-400">
        {formatDate(period.from)} t/m {formatDate(period.to)}
      </p>
      <ul className="divide-y divide-slate-100 dark:divide-slate-700">
        {items.map((item) => (
          <li key={item.itemName} className="py-2 text-sm">
            <p className="font-medium text-rkz-navy dark:text-white">{item.itemName}</p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {item.unitsInPeriod} stuks gevraagd (periode ervoor {item.unitsInPeriodBefore}) · nu{" "}
              {item.inStock} op voorraad · laatst gevraagd {formatDate(item.lastRequestedOn)}
            </p>
            <WeekChart small weeks={toWeekBars(item.unitsPerWeek, period)} />
          </li>
        ))}
      </ul>
    </>
  );
}

/** Floating window for one question about a chosen period. Stays open while scrolling. */
export function AiAssistant() {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [asked, setAsked] = useState<Question | null>(null);

  const question = text.trim();
  const searchText = useDelayed(question, SEARCH_DELAY_MS);
  const isPeriodValid = !from || !to || from <= to;
  const canAsk = question.length >= MIN_TEXT_LENGTH && isPeriodValid;
  const canSearch = searchText.length >= MIN_TEXT_LENGTH && isPeriodValid;

  const answer = useQuery({
    queryKey: ["ai-question", asked],
    queryFn: async () =>
      (await apiClient("/ai/question", {
        method: "POST",
        body: JSON.stringify({
          question: asked!.text,
          from: asked!.from || undefined,
          to: asked!.to || undefined,
        }),
      })) as AiAnswer,
    enabled: asked !== null,
    // Every call costs tokens, so never repeat one without a click
    staleTime: ANSWER_FRESH_MS,
    retry: false,
    refetchOnMount: false,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
  });

  const ask = () => {
    const isSame = asked?.text === question && asked.from === from && asked.to === to;
    if (!isSame) setAsked({ text: question, from, to });
    else if (answer.isError || answer.isStale) void answer.refetch();
  };

  if (!open) {
    return (
      <Button
        type="button"
        onClick={() => setOpen(true)}
        className="fixed right-4 bottom-4 z-60 h-12 gap-2 rounded-full bg-sky-700 px-4 text-sm text-white shadow-lg hover:bg-sky-800"
      >
        <HugeiconsIcon icon={AiChat02Icon} strokeWidth={2} className="size-5" />
        Vraag de AI
      </Button>
    );
  }

  return (
    <section
      aria-label="AI-assistent"
      onKeyDown={(event) => {
        if (event.key === "Escape") setOpen(false);
      }}
      className="fixed right-4 bottom-4 z-60 flex max-h-[min(40rem,calc(100dvh-2rem))] w-[min(24rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-800"
    >
      <header className="flex items-center justify-between border-b border-slate-100 px-4 py-3 dark:border-slate-700">
        <div>
          <h2 className="text-sm font-bold text-rkz-navy dark:text-white">Stel een vraag</h2>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Zoeken gaat vanzelf en is gratis. De AI antwoordt pas na een klik.
          </p>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon-lg"
          aria-label="AI-assistent sluiten"
          onClick={() => setOpen(false)}
        >
          <HugeiconsIcon icon={Cancel01Icon} strokeWidth={2} />
        </Button>
      </header>

      <form
        className="flex flex-col gap-3 border-b border-slate-100 p-4 dark:border-slate-700"
        onSubmit={(event) => {
          event.preventDefault();
          if (canAsk && !answer.isFetching) ask();
        }}
      >
        <div className="grid grid-cols-2 gap-2">
          <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
            Van
            <Input
              type="date"
              max={to || undefined}
              value={from}
              onChange={(event) => setFrom(event.target.value)}
              className="mt-1 h-9 dark:scheme-dark"
            />
          </label>
          <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
            Tot en met
            <Input
              type="date"
              min={from || undefined}
              value={to}
              onChange={(event) => setTo(event.target.value)}
              className="mt-1 h-9 dark:scheme-dark"
            />
          </label>
        </div>
        <p className="text-[11px] text-slate-500 dark:text-slate-400">
          {isPeriodValid
            ? "Zonder datums kijkt de AI naar de laatste 4 weken."
            : "De begindatum moet voor de einddatum liggen."}
        </p>
        <Input
          autoFocus
          aria-label="Zoek een artikel of stel een vraag"
          placeholder="Zoek een artikel of stel een vraag"
          maxLength={MAX_TEXT_LENGTH}
          value={text}
          onChange={(event) => setText(event.target.value)}
          className="h-10 rounded-xl px-3 md:text-sm"
        />
        <Button
          type="submit"
          size="lg"
          className="self-start bg-sky-700 text-white hover:bg-sky-800"
          disabled={!canAsk || answer.isFetching}
        >
          Vraag aan AI
        </Button>
      </form>

      <div className="flex flex-col gap-4 overflow-y-auto p-4">
        {asked ? (
          <div aria-live="polite">
            <h3 className="mb-1 text-xs font-semibold text-slate-500 dark:text-slate-400">
              {asked.text}
            </h3>
            {answer.isFetching ? <LoadingSpinner label="De AI denkt na..." /> : null}
            {answer.isError && !answer.isFetching ? (
              <p className="text-sm text-red-600">{aiErrorText(answer.error)}</p>
            ) : null}
            {answer.data && !answer.isFetching ? <AiAnswerView data={answer.data} /> : null}
          </div>
        ) : null}

        {canSearch ? (
          <div>
            <h3 className="mb-1 text-xs font-semibold text-slate-500 dark:text-slate-400">
              Snel gevonden in de geschiedenis
            </h3>
            <QuickSearch text={searchText} from={from} to={to} />
          </div>
        ) : null}

        {!asked && searchText.length < MIN_TEXT_LENGTH ? (
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Bijvoorbeeld: &ldquo;Hoeveel handschoenen zijn er gevraagd?&rdquo;
          </p>
        ) : null}
      </div>
    </section>
  );
}
