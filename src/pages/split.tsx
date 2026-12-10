// Split: your splits with the current one marked, the days in one's rotation
// (drag to reorder) with the weekly sets it gives each muscle, and the editor
// for one day's exercises with sets, rep range, rest and supersets.
import { signal } from "@preact/signals-core";
import { Check, ChevronDown, ChevronUp, Copy, GripVertical, Layers, Link2, ListOrdered, MessageSquareText, Moon, Pencil, Plus, Trash2 } from "lucide-react";
import { Reorder, useDragControls } from "motion/react";
import { type ReactNode, useEffect, useState } from "react";
import WheelPicker from "@/components/kokonutui/wheel-picker";
import { EditExerciseSheet, ExercisePicker } from "@/components/exercise-picker";
import { MuscleBars } from "@/components/insights";
import { Card, Chip, Empty, Page, Row, Section, Sheet, SheetAction, StatTiles, Stepper, Toggle, TopBar } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { addDay, applyTemplate, createSplit, saveSessionExercises } from "@/lib/actions.js";
import { notify } from "@/lib/notify";
import { ask } from "@/lib/dialogs";
import { TEMPLATES } from "@/lib/exercises.js";
import { copySessions, daySessions, fromAssistant, indirectMuscles, isUnilateral, lastDoneAt, MAIN_MUSCLES, MAIN_SESSION, nextSplitDay, programSummary, SESSION_CATEGORIES, SESSION_LABELS, splitIdOf, splitWeeklySets, supersetLabels, trackOf, uid, VOLUME_RANGE } from "@/lib/model.js";
import { go, route } from "@/lib/router.js";
import { exerciseIndex, exerciseName, finishedWorkouts, occurrences, records, remove, removeSplit, routines, saveMany, saveSettings, saveSplit, settings, splits, update, workouts as allWorkouts } from "@/lib/store.js";
import * as format from "@/lib/format.js";
import { syncNow } from "@/lib/sync.js";
import { useValue } from "@/lib/use-signal";

// A row you can drag by its grip; the rest of the row stays tappable and
// scrolls normally.
function DragRow({ value, children, onDragEnd }: { value: any; children: ReactNode; onDragEnd: () => void }) {
  const controls = useDragControls();
  return (
    <Reorder.Item
      as="div"
      className="relative flex items-center bg-card"
      dragControls={controls}
      dragListener={false}
      onDragEnd={onDragEnd}
      value={value}
      whileDrag={{ scale: 1.02, boxShadow: "0 20px 40px -16px rgba(0,0,0,0.5)", zIndex: 10 }}
    >
      <div className="min-w-0 flex-1">{children}</div>
      <button aria-label="Drag to reorder" className="grid h-14 w-11 shrink-0 cursor-grab touch-none place-items-center text-muted-foreground/60 active:cursor-grabbing" onPointerDown={(e) => controls.start(e)} type="button">
        <GripVertical className="size-5" />
      </button>
    </Reorder.Item>
  );
}

// The split being looked at. It outlives the page, so coming back from a day's
// editor returns to the same split. Looking at one never makes it current.
const viewing = signal<string | null>(null);

const ASSISTANTS: Record<string, string> = { chatgpt: "ChatGPT", claude: "Claude" };

function CurrentBadge() {
  return (
    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-primary px-2.5 py-1 text-[12px] font-medium text-primary-foreground">
      <Check className="size-3.5" strokeWidth={2} /> Current
    </span>
  );
}

export function Split() {
  const all = useValue(splits) as any[];
  const chosen = useValue(viewing);
  const current = all.find((split) => split.current);
  const shown = all.find((split) => split.id === chosen) || current;
  const days = shown.days as any[];
  const done = useValue(finishedWorkouts) as any[];
  const [order, setOrder] = useState(days);
  const [starting, setStarting] = useState(false);
  const [naming, setNaming] = useState<"new" | "rename" | null>(null);
  useEffect(() => setOrder(days), [days]);
  // Splits from an assistant arrive through sync, so check for new ones on open.
  useEffect(() => {
    syncNow();
  }, []);
  const routineList = useValue(routines) as any[];
  const occurrenceList = useValue(occurrences) as any[];
  const workoutList = useValue(allWorkouts) as any[];
  const [previewing, setPreviewing] = useState(false);
  const next = shown.current ? nextSplitDay(days, workoutList, occurrenceList, routineList) : null;
  const summary = programSummary(days, routineList);
  const programmed = days.some((day: any) => Array.isArray(day.sessions));

  const persist = () => saveMany(order.map((day: any, position: number) => ({ ...day, position })));
  const index = useValue(exerciseIndex) as Map<string, any>;
  const weekly = splitWeeklySets(days, index, routineList);
  const volumeRows = [...MAIN_MUSCLES, ...[...weekly.keys()].filter((m) => !MAIN_MUSCLES.includes(m) && !["cardio", "full body", "other"].includes(m))].map((muscle) => ({ muscle, sets: weekly.get(muscle) || 0 }));
  const under = volumeRows.filter((row) => row.sets < VOLUME_RANGE[0]);

  const makeCurrent = async () => {
    await saveSettings({ currentSplit: shown.id });
    viewing.value = null;
  };
  const del = async () => {
    if (!(await ask({ title: `Delete ${shown.name}?`, message: "Its days go too. Past workouts stay in History.", confirm: "Delete", danger: true }))) return;
    await removeSplit(shown);
    viewing.value = null;
  };
  // A new split stays aside until it's made current, so nothing mixes with the days you're on.
  const startFrom = async (template: any) => {
    const split = await createSplit(template.name);
    await applyTemplate(template, split.id);
    viewing.value = split.id;
    setStarting(false);
  };
  const saveName = async (name: string) => {
    if (naming === "new") viewing.value = (await createSplit(name)).id;
    else await saveSplit(shown.id, { name });
    setNaming(null);
  };

  return (
    <Page>
      <TopBar subtitle={`Current split: ${current.name}`} title="Split" />
      <Section footer="Today follows your current split. Each split remembers its place in the rotation, and your history stays whichever you use." title="Your splits">
        <Card className="divide-y divide-border">
          {all.map((split) => (
            <Row
              className={split.id === shown.id && all.length > 1 ? "bg-accent/60" : undefined}
              key={split.id}
              onClick={() => (viewing.value = split.id)}
              subtitle={[format.plural(split.days.length, "day"), fromAssistant(split) ? `from ${ASSISTANTS[split.source]}` : null].filter(Boolean).join(" · ")}
              title={split.name}
            >
              {split.current ? <CurrentBadge /> : null}
            </Row>
          ))}
          <Row icon={Plus} onClick={() => setStarting(true)} title="New split" tone="action" />
        </Card>
      </Section>
      {!shown.current ? (
        <Card className="flex flex-col gap-3 p-4">
          <p className="flex items-start gap-2 text-[14px] text-muted-foreground">
            {fromAssistant(shown) ? <MessageSquareText className="mt-0.5 size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} /> : null}
            <span><b className="font-medium text-foreground">{shown.name}</b> isn't current. Today keeps following {current.name} until you switch.</span>
          </p>
          <Button onClick={makeCurrent}>
            <Check className="size-4" strokeWidth={1.75} /> Make current
          </Button>
        </Card>
      ) : null}
      {!days.length ? (
        <Empty icon={ListOrdered} title="No days yet">
          Add your training days in the order you rotate through them, rest days included.
        </Empty>
      ) : (
        <Section footer="Drag to reorder. After the last day it starts over. Doing a different day than suggested moves the rotation along." title={all.length > 1 ? `${shown.name}: rotation` : "Rotation"}>
          <Reorder.Group as="div" axis="y" className="surface divide-y divide-border overflow-hidden rounded-2xl" onReorder={setOrder} values={order}>
            {order.map((day: any) => {
              const last = lastDoneAt(day.id, done);
              const isNext = next?.day.id === day.id;
              return (
                <DragRow key={day.id} onDragEnd={persist} value={day}>
                  <Row onClick={() => go(`split/${day.id}`)} subtitle={`${Array.isArray(day.sessions) ? (day.sessions.length ? format.plural(day.sessions.length, "session") : "Rest day") : day.rest ? "Rest day" : format.plural(day.exercises?.length || 0, "exercise")}${last ? ` · ${format.relativeDay(last)}` : ""}`} title={day.name}>
                    {isNext ? <span className="text-[13px] text-primary">Next</span> : null}
                  </Row>
                </DragRow>
              );
            })}
          </Reorder.Group>
        </Section>
      )}
      {programmed ? (
        <Section action={<button className="text-primary" onClick={() => setPreviewing(true)} type="button">Preview</button>} footer={`Weekly time counts the estimated time of required sessions, scaled from this ${format.plural(summary.days, "day")} rotation to 7 days. Sessions without an estimate add nothing.`} title="Program">
          <StatTiles
            items={[
              { label: "Days", value: summary.days, sub: `${format.plural(summary.sessions, "session")}, ${summary.requiredSessions} required` },
              { label: "Per week", value: minutesText(summary.minutesPerWeek), sub: `${minutesText(summary.minutes)} a rotation` },
              { label: "Resistance", value: summary.strengthSessions, sub: "sessions a rotation" },
              { label: "Corrective", value: summary.correctiveSessions, sub: "sessions a rotation" }
            ]}
          />
        </Section>
      ) : null}
      {days.some((day: any) => !day.rest && day.exercises?.length) ? (
        <Section
          action={<a className="text-primary" href="#/coach">Coach</a>}
          footer={`What this rotation gives each muscle in a 7-day week from your target sets, counting half a set for assisted muscles. The green band is 10–20 hard sets, the range with the best evidence for growth.${under.length ? ` Under it: ${under.map((row) => row.muscle).join(", ")}.` : ""}`}
          title="Sets per muscle"
        >
          <MuscleBars rows={volumeRows} />
        </Section>
      ) : null}
      <Card className="divide-y divide-border">
        <Row icon={Plus} onClick={async () => go(`split/${(await addDay({ splitId: shown.id })).id}`)} title="Add training day" tone="action" />
        <Row icon={Moon} onClick={() => addDay({ rest: true, splitId: shown.id })} title="Add rest day" tone="action" />
        <Row icon={Pencil} onClick={() => setNaming("rename")} title="Rename split" tone="action" />
        {!shown.current ? <Row icon={Trash2} iconClass="text-destructive" onClick={del} title="Delete split" tone="danger" /> : null}
      </Card>

      <Sheet onClose={() => setPreviewing(false)} open={previewing} tall title={shown.name}>
        {days.map((day: any, i: number) => {
          const list = daySessions(day, routineList);
          return (
            <Section key={day.id} title={`Day ${i + 1}: ${day.name}`}>
              {list.length ? (
                <Card className="divide-y divide-border">
                  {list.map((session: any) => (
                    <div className="flex flex-col gap-1 px-4 py-3" key={session.id}>
                      <span className="text-[15px] font-medium">{session.name}</span>
                      <span className="text-[13px] text-muted-foreground">{sessionSubtitle(session)}</span>
                      {session.exercises?.length ? (
                        <ol className="mt-1 list-decimal pl-5 text-[14px] text-muted-foreground">
                          {session.exercises.map((item: any, k: number) => (
                            <li key={`${item.exerciseId}-${k}`}>
                              {exerciseName(item.exerciseId)} · {item.targetSets || 3} × {item.repMin && item.repMax && trackOf(index.get(item.exerciseId)) === "strength" ? `${item.repMin}–${item.repMax}` : trackOf(index.get(item.exerciseId))}
                            </li>
                          ))}
                        </ol>
                      ) : null}
                    </div>
                  ))}
                </Card>
              ) : (
                <p className="px-1 text-[14px] text-muted-foreground">Rest day</p>
              )}
            </Section>
          );
        })}
      </Sheet>
      <NameSheet initial={naming === "rename" ? shown.name : ""} onClose={() => setNaming(null)} onSave={saveName} open={naming !== null} title={naming === "new" ? "New split" : "Rename split"} />
      <Sheet onClose={() => setStarting(false)} open={starting} title="New split">
        <Card className="divide-y divide-border">
          {TEMPLATES.map((template: any) => (
            <Row chevron key={template.id} onClick={() => startFrom(template)} subtitle={template.blurb} title={template.name} />
          ))}
          <Row
            chevron
            onClick={() => {
              setStarting(false);
              setNaming("new");
            }}
            subtitle="Name it and add your own days"
            title="Blank split"
          />
        </Card>
        <p className="px-1 text-[13px] text-muted-foreground">It gets its own days. Today keeps following {current.name} until you make the new one current.</p>
      </Sheet>
    </Page>
  );
}

function NameSheet({ open, initial, title, onClose, onSave }: { open: boolean; initial: string; title: string; onClose: () => void; onSave: (name: string) => void }) {
  const [name, setName] = useState(initial);
  useEffect(() => {
    if (open) setName(initial);
  }, [open, initial]);
  const submit = () => {
    if (name.trim()) onSave(name.trim().slice(0, 60));
  };
  return (
    <Sheet left={<SheetAction onClick={onClose}>Cancel</SheetAction>} onClose={onClose} open={open} right={<SheetAction bold onClick={submit}>Save</SheetAction>} title={title}>
      <Card>
        <Row title="Name">
          <input
            aria-label="Split name"
            className="w-44 bg-transparent text-right text-[15px] text-muted-foreground outline-none"
            maxLength={60}
            onChange={(e) => setName(e.currentTarget.value)}
            onKeyDown={(e) => e.key === "Enter" && submit()}
            placeholder="Ski season prep"
            value={name}
          />
        </Row>
      </Card>
    </Sheet>
  );
}

const CATEGORY = SESSION_LABELS as Record<string, string>;
const minutesText = (n: number) => (n >= 60 ? `${Math.floor(n / 60)} h${n % 60 ? ` ${n % 60} min` : ""}` : `${n} min`);
const sessionSubtitle = (session: any) =>
  [CATEGORY[session.category], format.plural(session.exercises?.length || 0, "exercise"), session.minutes ? `~${session.minutes} min` : null, session.required ? null : "Optional", session.routine ? "Shared" : null].filter(Boolean).join(" · ");
const newSession = () => ({ id: uid("ses"), name: "New session", category: "corrective", required: true, minutes: null, exercises: [] });
// The main session stands for a day's own exercise list when it gets more sessions.
const mainSession = (_day: any) => ({ id: MAIN_SESSION, name: "Gym", category: "strength", required: true, minutes: null });

// A session's (or a one-list day's) exercises: tap for targets, drag the grip
// to reorder, add from the library, move one to another session.
function ExerciseList({ items, onSave, others = [], onMove, footer }: { items: any[]; onSave: (items: any[]) => void; others?: any[]; onMove?: (index: number, sessionId: string) => void; footer?: string }) {
  const s = useValue(settings) as any;
  const [adding, setAdding] = useState(false);
  const [target, setTarget] = useState<number | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const keyed = (list: any[]) => list.map((item: any, i: number) => ({ ...item, key: `${item.exerciseId}-${i}` }));
  const [order, setOrder] = useState<any[]>(keyed(items));
  const signature = JSON.stringify(items);
  useEffect(() => setOrder(keyed(items)), [signature]);
  const labels = supersetLabels(order);
  const persistOrder = () => onSave(order.map(({ key, ...item }) => item));
  return (
    <>
      <Section footer={footer || "Tap an exercise for sets, rep range, rest and supersets. Drag the grip to reorder."} title="Exercises">
        {order.length ? (
          <Reorder.Group as="div" axis="y" className="surface divide-y divide-border overflow-hidden rounded-2xl" onReorder={setOrder} values={order}>
            {order.map((item, index) => (
              <DragRow key={item.key} onDragEnd={persistOrder} value={item}>
                <Row
                  onClick={() => setTarget(index)}
                  subtitle={`${item.targetSets || 3} × ${trackOf(exerciseIndex.value.get(item.exerciseId)) !== "strength" ? (trackOf(exerciseIndex.value.get(item.exerciseId)) === "cardio" ? "cardio" : "timed") : item.repMin && item.repMax ? (item.repMin === item.repMax ? item.repMin : `${item.repMin}–${item.repMax}`) : "?"} · rest ${format.rest(item.restSec ?? s.defaultRest)}`}
                  title={
                    <span className="flex items-center gap-2">
                      {labels[index] ? (
                        <span className="sets rounded-[4px] bg-muted px-1 text-[12px] text-muted-foreground">
                          {labels[index].group}
                          {labels[index].position}
                        </span>
                      ) : null}
                      <span className="truncate">{exerciseName(item.exerciseId)}</span>
                    </span>
                  }
                />
              </DragRow>
            ))}
          </Reorder.Group>
        ) : null}
        <Button onClick={() => setAdding(true)} variant="tinted">
          <Plus className="size-4" strokeWidth={1.75} /> Add exercise
        </Button>
      </Section>
      <ExercisePicker
        exclude={items.map((item: any) => item.exerciseId)}
        onClose={() => setAdding(false)}
        onPick={(exercise) => onSave([...items, { exerciseId: exercise.id, targetSets: trackOf(exercise) === "cardio" ? 1 : 3, repMin: 8, repMax: 12, restSec: s.defaultRest }])}
        open={adding}
      />
      <TargetSheet
        index={target}
        items={items}
        onClose={() => setTarget(null)}
        onEdit={(exerciseId) => {
          setTarget(null);
          setEditing(exerciseId);
        }}
        onMove={onMove ? (index, sessionId) => onMove(index, sessionId) : undefined}
        onSave={onSave}
        open={target !== null}
        others={others}
      />
      {editing ? <EditExerciseSheet id={editing} onClose={() => setEditing(null)} open /> : null}
    </>
  );
}

function DayNotFound({ title }: { title: string }) {
  return (
    <Page>
      <TopBar backLabel="Split" backTo="split" large={false} title={title} />
      <Empty icon={ListOrdered} title={`${title} not found`} />
    </Page>
  );
}

export function DayEditor({ id }: { id: string }) {
  const all = useValue(records) as Map<string, any>;
  const where = useValue(route) as any;
  const routineList = useValue(routines) as any[];
  const day = all.get(id);
  const sessionId = where.query.get("session");
  const [name, setName] = useState(day?.name || "");
  useEffect(() => setName(day?.name || ""), [id]);

  if (!day || day.deleted) return <DayNotFound title="Day" />;
  if (sessionId) return <SessionEditor day={day} key={sessionId} sessionId={sessionId} />;

  const change = (fn: (d: any) => void) => update(id, fn);
  const multi = Array.isArray(day.sessions);
  const list = daySessions(day, routineList);
  const items = day.exercises || [];
  const siblings = () => (splits.value as any[]).find((split) => split.id === splitIdOf(day))?.days || [];

  const addSession = async () => {
    const fresh = newSession();
    await change((d) => {
      d.sessions = [...(Array.isArray(d.sessions) ? d.sessions : d.rest ? [] : [mainSession(d)]), fresh];
    });
    go(`split/${id}?session=${fresh.id}`);
  };
  const moveSession = (index: number, by: number) =>
    change((d) => {
      const next = [...d.sessions];
      const [item] = next.splice(index, 1);
      next.splice(index + by, 0, item);
      d.sessions = next;
    });
  const duplicate = async () => {
    const { id: _id, updatedAt, ...rest } = day;
    const copy = { ...structuredClone(rest), id: uid("d"), name: `${day.name} copy`, position: (day.position ?? 0) + 1, ...(multi ? { sessions: copySessions(list) } : {}) };
    await saveMany([...siblings().filter((d: any) => (d.position ?? 0) > (day.position ?? 0)).map((d: any) => ({ ...d, position: (d.position ?? 0) + 1 })), copy]);
    go(`split/${copy.id}`, { replace: true });
  };
  const del = async () => {
    if (!(await ask({ title: `Delete ${day.name}?`, message: "Past workouts stay in History.", confirm: "Delete", danger: true }))) return;
    await remove(id);
    await saveMany(siblings().filter((d: any) => d.id !== id).map((d: any, position: number) => ({ ...d, position })));
    go("split", { replace: true });
  };

  return (
    <Page>
      <TopBar backLabel="Split" backTo="split" subtitle={multi ? format.plural(list.length, "session") : day.rest ? "Rest day" : format.plural(items.length, "exercise")} title={day.name || "Untitled"} />
      <Card className="divide-y divide-border">
        <Row title="Name">
          <input
            aria-label="Day name"
            className="w-44 bg-transparent text-right text-[15px] text-muted-foreground outline-none"
            onBlur={() => name.trim() && name.trim() !== day.name && change((d) => (d.name = name.trim()))}
            onChange={(e) => setName(e.currentTarget.value)}
            placeholder="Push, Pull, Legs…"
            value={name}
          />
        </Row>
        <Row subtitle={multi ? "No resistance training planned" : undefined} title="Rest day">
          <Toggle checked={Boolean(day.rest)} label="Rest day" onChange={(value) => change((d) => (d.rest = value))} />
        </Row>
      </Card>

      {multi ? (
        <Section footer="Each session is tracked on its own and can be done in any order. The day moves on once its required sessions are done or skipped; optional ones never hold it up." title="Sessions">
          {list.length ? (
            <Card className="divide-y divide-border">
              {list.map((session: any, index: number) => (
                <div className="flex items-center pr-2" key={session.id}>
                  <Row chevron className="min-w-0 flex-1 pr-1" onClick={() => go(`split/${id}?session=${session.id}`)} subtitle={sessionSubtitle(session)} title={session.name} />
                  <span className="flex shrink-0 items-center">
                    <button aria-label={`Move ${session.name} up`} className="grid size-9 place-items-center rounded-full text-muted-foreground transition-colors active:bg-accent disabled:opacity-30" disabled={index === 0} onClick={(e) => { e.stopPropagation(); moveSession(index, -1); }} type="button">
                      <ChevronUp className="size-4" strokeWidth={1.75} />
                    </button>
                    <button aria-label={`Move ${session.name} down`} className="grid size-9 place-items-center rounded-full text-muted-foreground transition-colors active:bg-accent disabled:opacity-30" disabled={index === list.length - 1} onClick={(e) => { e.stopPropagation(); moveSession(index, 1); }} type="button">
                      <ChevronDown className="size-4" strokeWidth={1.75} />
                    </button>
                  </span>
                </div>
              ))}
            </Card>
          ) : null}
          <Button onClick={addSession} variant="tinted">
            <Plus className="size-4" strokeWidth={1.75} /> Add session
          </Button>
        </Section>
      ) : day.rest ? (
        <p className="px-1 text-[14px] text-muted-foreground">Rest days keep their place in the rotation. Tap “Done resting” on Today to move on.</p>
      ) : (
        <ExerciseList items={items} onSave={(next) => change((d) => (d.exercises = next))} />
      )}

      <Card className="divide-y divide-border">
        {!multi ? <Row icon={Layers} onClick={addSession} subtitle={day.rest ? "Light correctives or mobility on a rest day" : "Track a gym session and a home routine on the same day"} title="Add another session" tone="action" /> : null}
        <Row icon={Copy} onClick={duplicate} title="Duplicate day" tone="action" />
        <Row icon={Trash2} iconClass="text-destructive" onClick={del} title="Delete day" tone="danger" />
      </Card>
    </Page>
  );
}

// One session of a day: its name, kind, whether it's required, time,
// instructions, whether it's a shared routine, and its exercises.
function SessionEditor({ day, sessionId }: { day: any; sessionId: string }) {
  const routineList = useValue(routines) as any[];
  const allSplits = useValue(splits) as any[];
  const list = daySessions(day, routineList);
  const index = list.findIndex((item: any) => item.id === sessionId);
  const session = list[index];
  const [name, setName] = useState(session?.name || "");
  const [description, setDescription] = useState(session?.description || "");
  const [instructions, setInstructions] = useState(session?.instructions || "");
  const [picking, setPicking] = useState(false);
  // Keep the fields in step when a routine or another device changes them.
  useEffect(() => {
    setName(session?.name || "");
    setDescription(session?.description || "");
    setInstructions(session?.instructions || "");
  }, [session?.name, session?.description, session?.instructions]);
  if (!session) return <DayNotFound title="Session" />;

  const main = session.id === MAIN_SESSION;
  const change = (patch: any) => update(day.id, (d: any) => (d.sessions = d.sessions.map((item: any) => (item.id === sessionId ? { ...item, ...patch } : item))));
  // The routine's own fields change with it, so every day using it agrees.
  const changeShared = (patch: any) => (session.routine ? update(session.routine.id, (r: any) => Object.assign(r, patch)) : change(patch));
  const usedBy = session.routineId ? allSplits.flatMap((split) => split.days).filter((d: any) => (d.sessions || []).some((item: any) => item.routineId === session.routineId)).length : 0;
  const others = list.filter((item: any) => item.id !== sessionId);

  const share = async () => {
    const routine = { id: uid("rt"), kind: "routine", name: session.name, category: session.category, minutes: session.minutes, description: session.description, instructions: session.instructions, exercises: session.exercises, deleted: false };
    // The day keeps only what's its own: the name and whether it's required.
    const own = day.sessions.find((item: any) => item.id === sessionId);
    await saveMany([routine, { ...day, sessions: day.sessions.map((item: any) => (item.id === sessionId ? { id: own.id, name: own.name, required: own.required !== false, routineId: routine.id } : item)) }]);
  };
  const unshare = () => change({ routineId: null, category: session.category, minutes: session.minutes, description: session.description, instructions: session.instructions, exercises: structuredClone(session.exercises || []) });
  const move = async (from: number, to: string) => {
    const item = session.exercises[from];
    const target = list.find((other: any) => other.id === to);
    if (!item || !target) return;
    await saveSessionExercises(day.id, to, [...(target.exercises || []), item]);
    await saveSessionExercises(day.id, sessionId, session.exercises.filter((_: any, i: number) => i !== from));
    notify(`Moved to ${target.name}`);
  };
  const moveBy = (by: number) =>
    update(day.id, (d: any) => {
      const next = [...d.sessions];
      const [item] = next.splice(index, 1);
      next.splice(index + by, 0, item);
      d.sessions = next;
    });
  const duplicate = async () => {
    const [copy] = copySessions([session]) as any[];
    copy.id = uid("ses");
    copy.name = `${session.name} copy`;
    if (main) copy.exercises = structuredClone(session.exercises || []);
    await update(day.id, (d: any) => d.sessions.splice(index + 1, 0, copy));
    go(`split/${day.id}?session=${copy.id}`, { replace: true });
  };
  const del = async () => {
    if (!(await ask({ title: `Delete ${session.name}?`, message: "Past workouts from it stay in History.", confirm: "Delete", danger: true }))) return;
    await update(day.id, (d: any) => {
      d.sessions = d.sessions.filter((item: any) => item.id !== sessionId);
      if (main) d.exercises = [];
    });
    go(`split/${day.id}`, { replace: true });
  };

  return (
    <Page>
      <TopBar backLabel={day.name} backTo={`split/${day.id}`} subtitle={sessionSubtitle(session)} title={session.name || "Untitled"} />
      <Card className="divide-y divide-border">
        <Row title="Name">
          <input aria-label="Session name" className="w-48 bg-transparent text-right text-[15px] text-muted-foreground outline-none" maxLength={60} onBlur={() => name.trim() && name.trim() !== session.name && change({ name: name.trim() })} onChange={(e) => setName(e.currentTarget.value)} placeholder="Upper-body correctives" value={name} />
        </Row>
        <Row subtitle={session.required ? "The day waits for it, or for a skip" : "Never holds the day up"} title="Required">
          <Toggle checked={session.required} label="Required" onChange={(value) => change({ required: value })} />
        </Row>
        <Row title="Estimated time">
          <Stepper format={(v) => (v ? `${v} min` : "—")} label="minutes" max={240} min={0} onChange={(v) => changeShared({ minutes: v || null })} step={5} value={Number(session.minutes) || 0} />
        </Row>
      </Card>
      <Section title="Kind">
        <div className="flex flex-wrap gap-2">
          {SESSION_CATEGORIES.map((category: string) => (
            <Chip key={category} on={session.category === category} onClick={() => changeShared({ category })}>
              {CATEGORY[category]}
            </Chip>
          ))}
        </div>
        <p className="px-1 text-[13px] text-muted-foreground">Only strength and custom sessions count toward weekly sets per muscle.</p>
      </Section>
      <Section title="Description and instructions">
        <Card className="flex flex-col divide-y divide-border">
          <input aria-label="Description" className="h-12 bg-transparent px-4 text-[15px] outline-none" maxLength={200} onBlur={() => description !== session.description && changeShared({ description: description.trim() })} onChange={(e) => setDescription(e.currentTarget.value)} placeholder="What it's for" value={description} />
          <textarea aria-label="Instructions" className="min-h-24 resize-none bg-transparent px-4 py-3 text-[15px] outline-none" maxLength={2000} onBlur={() => instructions !== session.instructions && changeShared({ instructions: instructions.trim() })} onChange={(e) => setInstructions(e.currentTarget.value)} placeholder="Shown when you open the session" value={instructions} />
        </Card>
      </Section>
      {!main ? (
        <Section footer={session.routine ? `Shared with ${format.plural(usedBy, "day")}: editing its exercises changes every one of them. Workouts already logged keep the plan they were done to.` : "A shared routine is one exercise list used on several days, like a daily mobility routine."} title="Shared routine">
          <Card className="divide-y divide-border">
            {session.routine ? (
              <>
                <Row icon={Link2} subtitle={format.plural(session.exercises.length, "exercise")} title={session.routine.name} />
                <Row onClick={unshare} subtitle="Give this day its own copy" title="Stop sharing" tone="action" />
              </>
            ) : (
              <>
                <Row icon={Link2} onClick={share} subtitle="Reuse it on other days" title="Make this a shared routine" tone="action" />
                {routineList.length ? <Row chevron onClick={() => setPicking(true)} title="Use a shared routine" tone="action" /> : null}
              </>
            )}
          </Card>
        </Section>
      ) : null}
      <ExerciseList items={session.exercises || []} onMove={others.length ? move : undefined} onSave={(next) => saveSessionExercises(day.id, sessionId, next)} others={others} />
      <Card className="divide-y divide-border">
        {index > 0 ? <Row icon={ChevronUp} onClick={() => moveBy(-1)} title="Move up" tone="action" /> : null}
        {index < list.length - 1 ? <Row icon={ChevronDown} onClick={() => moveBy(1)} title="Move down" tone="action" /> : null}
        <Row icon={Copy} onClick={duplicate} title="Duplicate session" tone="action" />
        <Row icon={Trash2} iconClass="text-destructive" onClick={del} title="Delete session" tone="danger" />
      </Card>
      <Sheet onClose={() => setPicking(false)} open={picking} title="Shared routines">
        <Card className="divide-y divide-border">
          {routineList.map((routine: any) => (
            <Row
              key={routine.id}
              onClick={async () => {
                setPicking(false);
                if (session.exercises?.length && !(await ask({ title: `Use ${routine.name}?`, message: `${session.name}'s own ${format.plural(session.exercises.length, "exercise")} will be replaced by the routine's.`, confirm: "Use routine" }))) return;
                await update(day.id, (d: any) => (d.sessions = d.sessions.map((item: any) => (item.id === sessionId ? { id: item.id, name: item.name === "New session" ? routine.name : item.name, required: item.required !== false, routineId: routine.id } : item))));
              }}
              subtitle={[CATEGORY[routine.category], format.plural(routine.exercises?.length || 0, "exercise")].filter(Boolean).join(" · ")}
              title={routine.name}
            />
          ))}
        </Card>
      </Sheet>
    </Page>
  );
}

const RESTS = [30, 45, 60, 90, 120, 150, 180, 240, 300];
// "Chest · also triceps, shoulders"
const musclesText = (exercise: any) => {
  const also = indirectMuscles(exercise);
  return `${format.capitalize(exercise?.muscle || "other")}${also.length ? ` · also ${also.join(", ")}` : ""}`;
};
const REPS = Array.from({ length: 30 }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }));

function TargetSheet({ open, index, items, onClose, onSave, onEdit, others = [], onMove }: { open: boolean; index: number | null; items: any[]; onClose: () => void; onSave: (items: any[]) => void; onEdit: (exerciseId: string) => void; others?: any[]; onMove?: (index: number, sessionId: string) => void }) {
  const s = useValue(settings) as any;
  const [draft, setDraft] = useState<any>(null);
  const [linked, setLinked] = useState(false);
  useEffect(() => {
    if (!open || index === null || !items[index]) return;
    setDraft({ targetSets: 3, repMin: 8, repMax: 12, restSec: s.defaultRest, ...items[index] });
    setLinked(Boolean(items[index].supersetId && items[index + 1]?.supersetId === items[index].supersetId));
  }, [open, index]);
  if (!draft || index === null) return null;
  const hasNext = index < items.length - 1;
  const track = trackOf(exerciseIndex.value.get(draft.exerciseId));

  const exercise = exerciseIndex.value.get(draft.exerciseId);
  const sided = isUnilateral(exercise);
  const put = (patch: any) => setDraft({ ...draft, ...patch });
  const saveIt = () => {
    const list = items.map((item) => ({ ...item }));
    // Empty optional targets are left out rather than stored blank.
    const clean = Object.fromEntries(Object.entries({ ...draft, repMax: Math.max(draft.repMin, draft.repMax) }).filter(([, v]) => v !== "" && v !== null && v !== undefined && v !== false));
    list[index] = clean;
    if (hasNext) {
      const together = list[index].supersetId && list[index + 1].supersetId === list[index].supersetId;
      if (linked && !together) {
        const sid = list[index].supersetId || list[index + 1].supersetId || uid("ss");
        const old = list[index + 1].supersetId;
        for (const item of list) if (old && item.supersetId === old) item.supersetId = sid;
        list[index].supersetId = sid;
        list[index + 1].supersetId = sid;
      } else if (!linked && together) {
        const sid = list[index].supersetId;
        const fresh = uid("ss");
        for (let i = index + 1; i < list.length && list[i].supersetId === sid; i += 1) list[i].supersetId = fresh;
      }
    }
    onSave(list);
    onClose();
  };

  return (
    <Sheet left={<SheetAction onClick={onClose}>Cancel</SheetAction>} onClose={onClose} open={open} right={<SheetAction bold onClick={saveIt}>Save</SheetAction>} title={exerciseName(draft.exerciseId)}>
      <Card className="divide-y divide-border">
        <Row title="Sets">
          <Stepper label="sets" max={12} min={1} onChange={(v) => setDraft({ ...draft, targetSets: v })} value={draft.targetSets || 3} />
        </Row>
        <Row chevron icon={Pencil} onClick={() => onEdit(draft.exerciseId)} subtitle={musclesText(exerciseIndex.value.get(draft.exerciseId))} title="Edit exercise" tone="action" />
      </Card>
      {track === "strength" ? (
      <Section footer={`When every set reaches the top of the range, Lift suggests adding ${format.weight(s.step)} ${s.unit}.`} title="Rep range">
        <Card className="flex justify-center py-2">
          <WheelPicker
            columns={[
              { id: "min", label: "Fewest reps", className: "w-20", options: REPS },
              { id: "max", label: "Most reps", className: "w-20", options: REPS }
            ]}
            label="Rep range"
            onValueChange={(v) => setDraft({ ...draft, repMin: Number(v.min), repMax: Math.max(Number(v.min), Number(v.max)) })}
            value={{ min: String(draft.repMin || 8), max: String(draft.repMax || 12) }}
          />
        </Card>
      </Section>
      ) : (
        <p className="px-1 text-[13px] text-muted-foreground">{track === "cardio" ? "Cardio sets log incline, speed and time." : "Timed sets log a time, with optional reps."} Each set can use the built-in timer.</p>
      )}
      {track === "timed" || track === "distance" ? (
        <Section footer="Per set (and per side for one-sided exercises). Leave at — for no target." title="Time target">
          <Card className="divide-y divide-border">
            <Row title="At least">
              <Stepper format={(v) => (v ? `${v} s` : "—")} label="seconds, least" max={600} min={0} onChange={(v) => put({ secMin: v || null, secMax: draft.secMax && v > draft.secMax ? v : draft.secMax })} step={5} value={draft.secMin || 0} />
            </Row>
            <Row title="Up to">
              <Stepper format={(v) => (v ? `${v} s` : "—")} label="seconds, most" max={600} min={0} onChange={(v) => put({ secMax: v || null })} step={5} value={draft.secMax || 0} />
            </Row>
          </Card>
        </Section>
      ) : null}
      {sided ? (
        <Section footer="Nothing is added to a side unless you set it here." title="Sides">
          <div className="flex flex-wrap gap-2">
            {[["", "Both sides"], ["left", "Left only"], ["right", "Right only"]].map(([value, label]) => (
              <Chip key={label} on={(draft.side || "") === value} onClick={() => put({ side: value || null })}>
                {label}
              </Chip>
            ))}
          </div>
          {!draft.side ? (
            <Card className="divide-y divide-border">
              <Row title="Start with">
                <span className="flex gap-1">
                  {["left", "right"].map((side) => (
                    <Chip key={side} on={(draft.startSide || "left") === side} onClick={() => put({ startSide: side })}>
                      {format.capitalize(side)}
                    </Chip>
                  ))}
                </span>
              </Row>
              <Row title="Match the load on both sides">
                <Toggle checked={Boolean(draft.matchLoad)} label="Match load" onChange={(v) => put({ matchLoad: v })} />
              </Row>
              <Row title="Match reps or time">
                <Toggle checked={Boolean(draft.matchReps)} label="Match reps" onChange={(v) => put({ matchReps: v })} />
              </Row>
              <Row title="Each side progresses on its own">
                <Toggle checked={Boolean(draft.independentProgression)} label="Independent progression" onChange={(v) => put({ independentProgression: v })} />
              </Row>
            </Card>
          ) : null}
        </Section>
      ) : null}
      <Section title="Effort and tempo">
        <Card className="divide-y divide-border">
          <Row title="Reps in reserve">
            <Stepper format={(v) => (v < 0 ? "—" : String(v))} label="reps in reserve" max={6} min={-1} onChange={(v) => put({ rir: v < 0 ? null : v })} value={draft.rir ?? -1} />
          </Row>
          <Row title="Tempo">
            <input aria-label="Tempo" className="w-28 bg-transparent text-right text-[15px] text-muted-foreground outline-none" maxLength={12} onChange={(e) => put({ tempo: e.currentTarget.value })} placeholder="3-1-1-0" value={draft.tempo || ""} />
          </Row>
        </Card>
      </Section>
      <Section footer="Shown on the exercise during the workout." title="Notes for the workout">
        <Card className="flex flex-col divide-y divide-border">
          {[
            ["instructions", "How to do it"],
            ["purpose", "What it's for"],
            ["progression", "Progress when…"],
            ["regression", "If it's too hard…"]
          ].map(([key, label]) => (
            <input aria-label={label} className="h-12 bg-transparent px-4 text-[15px] outline-none" key={key} maxLength={300} onChange={(e) => put({ [key]: e.currentTarget.value })} placeholder={label} value={draft[key] || ""} />
          ))}
        </Card>
      </Section>
      <Section title="Rest between sets">
        <div className="flex flex-wrap gap-2">
          {RESTS.map((sec) => (
            <Chip key={sec} on={draft.restSec === sec} onClick={() => setDraft({ ...draft, restSec: sec })}>
              {format.rest(sec)}
            </Chip>
          ))}
        </div>
      </Section>
      {hasNext ? (
        <Section footer={`Do ${exerciseName(draft.exerciseId)} and ${exerciseName(items[index + 1].exerciseId)} back to back. The rest timer starts after the second.`}>
          <Card>
            <Row title="Superset with next">
              <Toggle checked={linked} label="Superset with next" onChange={setLinked} />
            </Row>
          </Card>
        </Section>
      ) : null}
      {onMove && others.length ? (
        <Section title="Move to session">
          <div className="flex flex-wrap gap-2">
            {others.map((other: any) => (
              <Chip
                key={other.id}
                onClick={() => {
                  onClose();
                  onMove(index, other.id);
                }}
              >
                {other.name}
              </Chip>
            ))}
          </div>
        </Section>
      ) : null}
      <Button
        onClick={() => {
          onSave(items.filter((_, i) => i !== index));
          onClose();
        }}
        variant="destructive"
      >
        <Trash2 className="size-4" /> Remove
      </Button>
    </Sheet>
  );
}
