// Things several pages do: start a workout or a session, skip one, finish a
// training day, set up a split.
import { activeWorkout, currentSplit, exerciseIndex, program, records, routines, save, saveMany, sessions, settings, splits, update } from "./store.js";
import { daySessions, MAIN_SESSION, MAIN_SPLIT, occurrencePlan, shortOptions, splitIdOf, uid, workoutFromDay, workoutFromSession } from "./model.js";
import { go } from "./router.js";
import { ask } from "./dialogs";

// Only one workout runs at a time: offer the one already going instead.
async function busy() {
  const active = activeWorkout.value;
  if (!active) return false;
  const resume = await ask({ title: "A workout is already going", message: `Finish or discard “${active.name}” before starting another.`, confirm: "Open it" });
  if (resume) go(`workout/${active.id}`);
  return true;
}

// A workout from a split day's first session, or with no day an empty one
// that doesn't touch the rotation.
export async function startWorkout(day = null) {
  if (day) {
    const occurrence = program.value?.pick(day.id);
    const session = occurrence?.sessions[0]?.session || daySessions(day, routines.value)[0];
    if (occurrence && session) return startSession(occurrence, session);
  }
  if (await busy()) return;
  const workout = workoutFromDay(null, { defaultRest: settings.value.defaultRest });
  workout.name = "Workout";
  await save(workout);
  go(`workout/${workout.id}`);
}

// The occurrence record as stored, written the first time something happens
// in it. Its id comes from programState, so a retry or a second device writes
// the same record rather than a second day.
function occurrenceRecord(occurrence, change = {}, now = Date.now()) {
  const existing = records.value.get(occurrence.id);
  return {
    id: occurrence.id,
    kind: "occurrence",
    splitId: splitIdOf(occurrence.day),
    splitDayId: occurrence.splitDayId,
    after: occurrence.after,
    openedAt: now,
    // The sessions the day had when it opened, so later split edits can't reopen it.
    plan: occurrencePlan(occurrence.sessions),
    skipped: {},
    later: {},
    closedAt: null,
    closeReason: null,
    ...(existing || {}),
    ...change,
    deleted: false
  };
}

const sessionWorkout = (occurrence, session, now) =>
  workoutFromSession(occurrence.day, session, { occurrence: occurrence.id, sessionCount: occurrence.sessions.length, now, defaultRest: settings.value.defaultRest, exerciseIndex: exerciseIndex.value });

// How long a session usually takes and its shorter versions, each a workout
// ready for startSession's `short`.
export function shortChoices(occurrence, session) {
  return shortOptions(sessionWorkout(occurrence, session, Date.now()), { exerciseIndex: exerciseIndex.value, workouts: sessions.value, planned: session.minutes });
}

// Starts one session of a training day, or a shorter version of it.
// Completing it is the workout being finished; the day moves on once its
// required sessions are done or skipped.
export async function startSession(occurrence, session, { short = null } = {}) {
  if (await busy()) return;
  const now = Date.now();
  const workout = short ? { ...short, startedAt: now } : sessionWorkout(occurrence, session, now);
  await saveMany([...(records.value.get(occurrence.id) ? [] : [occurrenceRecord(occurrence, {}, now)]), workout]);
  go(`workout/${workout.id}`);
}

// Skip a session ("skipped"), put it off without blocking the day ("later"),
// or clear either (null).
export function markSession(occurrence, sessionId, status) {
  const now = Date.now();
  const record = occurrenceRecord(occurrence, {}, now);
  const skipped = { ...(record.skipped || {}) };
  const later = { ...(record.later || {}) };
  delete skipped[sessionId];
  delete later[sessionId];
  if (status === "skipped") skipped[sessionId] = now;
  if (status === "later") later[sessionId] = now;
  return save({ ...record, skipped, later });
}

// Ends a training day whatever is left in it, and the rotation moves on. A
// rest day also gets the rest marker older versions of the app look for.
export function finishDay(occurrence, reason = "finished") {
  if (occurrence.closedAt) return null;
  const now = Date.now();
  const marker = reason === "rest" ? [{ id: uid("w"), kind: "workout", splitDayId: occurrence.splitDayId, occurrenceId: occurrence.id, name: occurrence.day.name, rest: true, startedAt: now, finishedAt: now, entries: [], notes: "" }] : [];
  return saveMany([occurrenceRecord(occurrence, { closedAt: now, closeReason: reason }, now), ...marker]);
}

// Makes another day of the current split the one you're on. The day you were
// on stays open under Unfinished.
export async function chooseDay(day) {
  const occurrence = program.value?.pick(day.id);
  if (!occurrence) return null;
  if (!records.value.get(occurrence.id)) await save(occurrenceRecord(occurrence));
  return occurrence;
}

// A rest day done: the day closes and the rotation moves on.
export function logRest(day) {
  const occurrence = program.value?.pick(day.id);
  return occurrence ? finishDay(occurrence, "rest") : null;
}

// Saves the exercises of one session of a day: the day's own list for the
// main session, the routine for a shared one, otherwise the session's.
export function saveSessionExercises(dayId, sessionId, exercises) {
  const day = records.value.get(dayId);
  if (!day) return null;
  if (!sessionId || sessionId === MAIN_SESSION) return update(dayId, (d) => { d.exercises = exercises; });
  const session = (day.sessions || []).find((item) => item.id === sessionId);
  if (!session) return null;
  // A shared routine not synced here yet can't be edited; writing the day's
  // copy would be hidden once it arrives.
  if (session.routineId) return records.value.get(session.routineId) ? update(session.routineId, (routine) => { routine.exercises = exercises; }) : null;
  return update(dayId, (d) => { d.sessions = d.sessions.map((item) => (item.id === sessionId ? { ...item, exercises } : item)); });
}

// Days of the main split carry no splitId, the same as ones from before there
// were several splits.
const inSplit = (splitId) => (splitId === MAIN_SPLIT ? {} : { splitId });
const dayCount = (splitId) => splits.value.find((split) => split.id === splitId)?.days.length || 0;

export async function applyTemplate(template, splitId = currentSplit.value.id) {
  const start = dayCount(splitId);
  await saveMany(template.days.map((day, index) => ({
    id: uid("d"),
    kind: "splitDay",
    ...inSplit(splitId),
    name: day.name,
    rest: Boolean(day.rest),
    position: start + index,
    exercises: (day.exercises || []).map((item) => ({ ...item }))
  })));
}

export async function addDay({ rest = false, splitId = currentSplit.value.id } = {}) {
  const position = dayCount(splitId);
  const record = await save({ id: uid("d"), kind: "splitDay", ...inSplit(splitId), name: rest ? "Rest" : `Day ${position + 1}`, rest, position, exercises: [] });
  return record;
}

export function createSplit(name) {
  return save({ id: uid("split"), kind: "split", name, createdAt: Date.now(), deleted: false });
}
