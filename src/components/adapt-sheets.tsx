// Changing today's workout without changing the plan: Short on time (Today's
// timer button) trims a session to the minutes you have, and Try something
// different (an exercise card) changes the load or reps on a stuck lift.
import { Check, Play, Timer } from "lucide-react";
import { useMemo, useState } from "react";
import { Card, Section, Segmented, Sheet } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { shortChoices, startSession } from "@/lib/actions.js";
import { exerciseIndex, exerciseName, sessions } from "@/lib/store.js";
import * as format from "@/lib/format.js";
import { useValue } from "@/lib/use-signal";

// Left and right sets are one planned set.
const plannedSets = (entry: any) => {
  const sets = entry.sets.filter((set: any) => set.type !== "warmup");
  const of = (side: string) => sets.filter((set: any) => set.side === side).length;
  return Math.max(of("L"), of("R")) + sets.filter((set: any) => !set.side).length;
};

function useShort(occurrence: any, session: any) {
  const history = useValue(sessions);
  const index = useValue(exerciseIndex);
  return useMemo(() => (occurrence && session ? (shortChoices(occurrence, session) as any) : { full: 0, options: [] }), [occurrence, session, history, index]);
}

// Beside Start, when a shorter version of the session would save real time.
export function ShortButton({ occurrence, session, disabled }: { occurrence: any; session: any; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const { options } = useShort(occurrence, session);
  if (!options.length) return null;
  return (
    <>
      <Button aria-label={`Short on time? Shorten ${session.name}`} className="w-12 shrink-0 px-0 has-[>svg]:px-0" disabled={disabled} onClick={() => setOpen(true)} size="lg" variant="secondary">
        <Timer className="size-5" strokeWidth={1.75} />
      </Button>
      <ShortSheet occurrence={occurrence} onClose={() => setOpen(false)} open={open} session={session} />
    </>
  );
}

export function ShortSheet({ occurrence, session, open, onClose }: { occurrence: any; session: any; open: boolean; onClose: () => void }) {
  const { full, options } = useShort(occurrence, session);
  const [picked, setPicked] = useState<number | null>(null);
  const option = options.find((item: any) => item.minutes === picked) || options[options.length - 1];
  const left = option?.workout.shortened.left || [];
  return (
    <Sheet description={`Pick how long you have for ${session?.name}`} onClose={onClose} open={open} title="Short on time">
      {option ? (
        <>
          <div className="flex flex-col gap-3">
            <p className="px-1 text-[15px] text-muted-foreground">
              {session.name} usually takes about {full} min. How long do you have?
            </p>
            <Segmented label="Minutes you have" onChange={setPicked} options={options.map((item: any) => ({ value: item.minutes, label: `${item.minutes} min` }))} value={option.minutes} />
          </div>
          <Section title={`You'll do · about ${option.about} min`}>
            <Card className="divide-y divide-border">
              {option.workout.entries.map((entry: any) => (
                <div className="flex min-h-11 items-center justify-between gap-3 px-4 py-2 text-[15px]" key={entry.id}>
                  <span className="min-w-0 truncate">{exerciseName(entry.exerciseId)}</span>
                  <span className="shrink-0 text-[14px] text-muted-foreground">{format.plural(plannedSets(entry), "set")}</span>
                </div>
              ))}
            </Card>
          </Section>
          {left.length ? (
            <p className="px-1 text-[14px] text-muted-foreground">Left out: {left.map((entry: any) => exerciseName(entry.exerciseId)).join(", ")}. You can add them back during the workout.</p>
          ) : null}
          <div className="flex flex-col gap-2">
            <Button
              onClick={() => {
                onClose();
                startSession(occurrence, session, { short: option.workout });
              }}
              size="lg"
            >
              <Play className="size-4 fill-current" strokeWidth={1.75} /> Start short workout
            </Button>
            <p className="px-1 text-center text-[13px] text-muted-foreground">It counts as doing the session. Your split stays as it is.</p>
          </div>
        </>
      ) : null}
    </Sheet>
  );
}

const WHY: Record<string, string> = {
  flat: "It's holding steady, so a change of reps is worth a try.",
  down: "It's been slipping, so a lighter day to recover is the best bet.",
  break: "It's been a while since you did it, so ease back in."
};

const COPY: Record<string, { title: (option: any) => string; body: string; source: string }> = {
  reset: { title: () => "Go lighter, then build back up", body: "About 10% less today for clean reps. Add weight again over the next few sessions.", source: "Bell et al., 2023" },
  range: { title: (option) => `Switch to ${option.repMin}–${option.repMax} reps`, body: "Heavy and light sets build muscle about equally when they're hard, so new reps are a fresh push.", source: "Schoenfeld et al., 2017; Kassiano et al., 2022" },
  backoff: { title: () => "One heavy set, then lighter", body: "Put everything into the first set, then drop about 10% and get more reps.", source: "A common coaching approach; lighter hard sets still count (Lopez et al., 2021)" }
};

const uniqueRows = (option: any) => {
  const groups = new Map<string, { side: string | null; weight: number; reps: number; count: number }>();
  for (const row of option.rows) {
    const key = `${row.side}-${row.weight}-${row.reps}`;
    const group = groups.get(key);
    if (group) group.count += 1;
    else groups.set(key, { ...row, count: 1 });
  }
  return [...groups.values()];
};
const rowsText = (option: any, unit: string) =>
  uniqueRows(option)
    .map((row) => `${row.side ? `${row.side}: ` : ""}${format.plural(row.count, "set")} of ${row.reps} at ${format.weight(row.weight)} ${unit}`)
    .join(", then ");

// What's in effect on the card once chosen.
export function unstickText(unstick: any) {
  if (unstick.kind === "range") return `Trying ${unstick.repMin}–${unstick.repMax} reps today`;
  return unstick.kind === "reset" ? "Lighter today, then build back up" : "One heavy set, then lighter";
}

export function UnstickSheet({ name, offer, unit, open, onClose, onPick }: { name: string; offer: any; unit: string; open: boolean; onClose: () => void; onPick: (option: any) => void }) {
  const options = offer ? [...offer.options].sort((a: any, b: any) => Number(b.best) - Number(a.best)) : [];
  return (
    <Sheet description={`Ways to change ${name} today`} onClose={onClose} open={open} title={name}>
      {offer ? (
        <>
          <p className="px-1 text-[15px] text-muted-foreground">
            No new best in {offer.since} sessions. {WHY[offer.why]}
          </p>
          <div className="flex flex-col gap-3">
            {options.map((option: any) => (
              <button
                className={`surface flex flex-col gap-1.5 rounded-2xl p-4 text-left transition-colors active:bg-accent ${option.best ? "border-primary!" : ""}`}
                key={option.kind}
                onClick={() => onPick(option)}
                type="button"
              >
                <span className="flex items-start justify-between gap-3">
                  <span className="text-[16px] font-medium">{COPY[option.kind].title(option)}</span>
                  {option.best ? (
                    <span className="flex shrink-0 items-center gap-1 text-[13px] font-medium text-primary">
                      <Check className="size-3.5" strokeWidth={2} /> Best fit
                    </span>
                  ) : null}
                </span>
                <span className="sets text-[14px]">{rowsText(option, unit)}</span>
                <span className="text-[14px] leading-snug text-muted-foreground">{COPY[option.kind].body}</span>
                <span className="text-[12px] text-muted-foreground">{COPY[option.kind].source}</span>
              </button>
            ))}
          </div>
          <p className="px-1 text-[13px] text-muted-foreground">This changes today's workout only.</p>
        </>
      ) : null}
    </Sheet>
  );
}
