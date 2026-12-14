// A training day's sessions on Today: each with its kind, size, time and
// whether it's done, skipped, put off or still to do, plus the sheet that
// starts, skips or puts one off.
import { Check, Clock, MoreHorizontal, Play, SkipForward, Timer } from "lucide-react";
import { useState } from "react";
import { ShortSheet } from "@/components/adapt-sheets";
import { Card, Row, Sheet } from "@/components/kit";
import { markSession, shortChoices, startSession } from "@/lib/actions.js";
import { SESSION_LABELS } from "@/lib/model.js";
import { go } from "@/lib/router.js";
import * as format from "@/lib/format.js";
import { cn } from "@/lib/utils";

const LABELS = SESSION_LABELS as Record<string, string>;
const STATUS: Record<string, string> = { done: "Completed", active: "In progress", skipped: "Skipped", later: "Later", remaining: "" };

export function sessionLine(row: any) {
  const { session, status, minutes } = row;
  const parts = [] as string[];
  if (session.exercises?.length) parts.push(format.plural(session.exercises.length, "exercise"));
  if (status === "done" && minutes) parts.push(`${minutes} min`);
  else if (session.minutes) parts.push(`~${session.minutes} min`);
  if (!session.required) parts.push("Optional");
  return parts.join(" · ");
}

// One row per session. Tapping starts it (or opens it once started or done);
// the trailing button opens skip / later.
export function SessionRows({ occurrence, onMore }: { occurrence: any; onMore: (row: any) => void }) {
  return (
    <ul className="divide-y divide-border border-y border-border">
      {occurrence.sessions.map((row: any) => {
        const { session, status } = row;
        const open = () => {
          if (row.workoutId && (status === "done" || status === "active")) go(status === "done" ? `history/${row.workoutId}` : `workout/${row.workoutId}`);
          else startSession(occurrence, session);
        };
        const settled = status === "done" || status === "skipped";
        return (
          <li className="flex items-center gap-2" key={session.id}>
            <button className="flex min-h-14 min-w-0 flex-1 items-center gap-3 py-2 text-left transition-opacity active:opacity-60" onClick={open} type="button">
              <span
                aria-hidden="true"
                className={cn(
                  "grid size-7 shrink-0 place-items-center rounded-full",
                  status === "done" ? "bg-success/15 text-success" : status === "active" ? "bg-primary/15 text-primary" : "bg-muted text-muted-foreground"
                )}
              >
                {status === "done" ? <Check className="size-4" strokeWidth={2} /> : status === "skipped" ? <SkipForward className="size-3.5" strokeWidth={1.75} /> : status === "later" ? <Clock className="size-3.5" strokeWidth={1.75} /> : <Play className="size-3.5 fill-current" strokeWidth={1.75} />}
              </span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="text-[12px] text-muted-foreground">{LABELS[session.category] || "Session"}</span>
                <span className={cn("truncate text-[15px]", settled && "text-muted-foreground")}>{session.name}</span>
                <span className="truncate text-[13px] text-muted-foreground">{sessionLine(row)}</span>
              </span>
              {STATUS[status] ? <span className={cn("shrink-0 text-[13px]", status === "done" ? "text-success" : status === "active" ? "text-primary" : "text-muted-foreground")}>{STATUS[status]}</span> : null}
            </button>
            {status !== "done" && status !== "active" ? (
              <button aria-label={`More for ${session.name}`} className="grid size-10 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors active:bg-accent" onClick={() => onMore(row)} type="button">
                <MoreHorizontal className="size-5" strokeWidth={1.75} />
              </button>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

// Start, skip, put off or bring back one session.
export function SessionSheet({ occurrence, row, onClose, onShort }: { occurrence: any; row: any; onClose: () => void; onShort: (session: any) => void }) {
  const session = row?.session;
  const canShorten = Boolean(session && shortChoices(occurrence, session).options.length);
  const act = async (status: string | null) => {
    onClose();
    await markSession(occurrence, session.id, status);
  };
  return (
    <Sheet description={session ? [LABELS[session.category], sessionLine(row)].filter(Boolean).join(" · ") : undefined} onClose={onClose} open={Boolean(row)} title={session?.name || ""}>
      {session ? (
        <>
          {session.description || session.instructions ? (
            <Card className="px-4 py-3 text-[15px] whitespace-pre-line text-muted-foreground">{[session.description, session.instructions].filter(Boolean).join("\n\n")}</Card>
          ) : null}
          <Card className="divide-y divide-border">
            <Row
              icon={Play}
              onClick={() => {
                onClose();
                startSession(occurrence, session);
              }}
              title="Start session"
              tone="action"
            />
            {canShorten ? (
              <Row
                icon={Timer}
                onClick={() => {
                  onClose();
                  onShort(session);
                }}
                subtitle="Trim it to the minutes you have"
                title="Short on time"
              />
            ) : null}
            {row.status === "skipped" || row.status === "later" ? (
              <Row icon={Clock} onClick={() => act(null)} subtitle="Count it as still to do" title={row.status === "skipped" ? "Undo skip" : "Back to today"} />
            ) : (
              <>
                <Row icon={SkipForward} onClick={() => act("skipped")} subtitle={session.required ? "The day can finish without it" : "Hide it for this day"} title="Skip" />
                <Row icon={Clock} onClick={() => act("later")} subtitle="Keep it under Unfinished; the day can move on" title="Do later" />
              </>
            )}
          </Card>
        </>
      ) : null}
    </Sheet>
  );
}

// Sessions of a day as a card body, with its sheet. Used for the day you're
// on and for earlier days left unfinished.
export function TrainingDaySessions({ occurrence }: { occurrence: any }) {
  const [more, setMore] = useState<any>(null);
  const [short, setShort] = useState<any>(null);
  return (
    <>
      <SessionRows occurrence={occurrence} onMore={setMore} />
      <ShortSheet occurrence={occurrence} onClose={() => setShort(null)} open={Boolean(short)} session={short} />
      <SessionSheet occurrence={occurrence} onClose={() => setMore(null)} onShort={setShort} row={more ? occurrence.sessions.find((r: any) => r.session.id === more.session.id) || more : null} />
    </>
  );
}
