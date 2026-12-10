// Training programs: a split's days hold sessions (gym, home correctives,
// cardio…), each tracked on its own, and the rotation moves on a day at a time
// once that day's required sessions are done or skipped.
//
// A day without `sessions` (every day from before there were sessions) is one
// session, MAIN_SESSION, whose exercises are the day's own `exercises`. That
// session keeps reading and writing `day.exercises` after more are added, so
// older clients, the analyzer and split updates from a finished workout keep
// working on it unchanged.
//
// A training-day occurrence is one go through a day: an `occurrence` record
// opened by the first session started, skipped or finished in it. Workouts
// carry its id, so whether a session is done is read from the workouts, never
// counted: a retry or a second device logging the same session can't move the
// rotation twice. Occurrence ids are derived from the occurrence before and the
// day, so two devices starting the same day from the same place write the same
// record. Finished workouts with a split day but no occurrence (all history from
// before) each count as one closed occurrence, which keeps the rotation exactly
// where it was.

import { byNewest, finished, live, orderedDays, uid, workoutFromDay } from "./core.js";

export const MAIN_SESSION = "main";
export const SESSION_CATEGORIES = ["strength", "corrective", "mobility", "cardio", "athletic", "sport", "recovery", "custom"];
export const SESSION_LABELS = { strength: "Strength", corrective: "Corrective", mobility: "Mobility", cardio: "Cardio", athletic: "Athletic", sport: "Sport", recovery: "Recovery", custom: "Custom" };
// Sessions whose sets count toward hypertrophy volume and strength analytics.
// Corrective, mobility, cardio, athletic, sport and recovery work is tracked
// apart so it doesn't inflate muscle volume.
export const STRENGTH_CATEGORIES = ["strength", "custom"];
export const countsForStrength = (category) => !category || STRENGTH_CATEGORIES.includes(category);

const categoryOf = (value, fallback = "custom") => (SESSION_CATEGORIES.includes(value) ? value : fallback);

function routineMap(routines) {
  if (routines instanceof Map) return routines;
  return new Map(live(routines || []).map((routine) => [routine.id, routine]));
}

// A day's sessions in order, each with its exercises resolved: the main
// session's from the day, a shared routine's from the routine record. A
// shared session takes its kind, time and instructions from the routine too,
// so every day using it agrees; only its name and whether it's required are
// the day's own.
export function daySessions(day, routines = []) {
  if (!day) return [];
  if (!Array.isArray(day.sessions)) {
    return day.rest ? [] : [{ id: MAIN_SESSION, name: day.name, category: "strength", required: true, minutes: null, description: "", instructions: "", routineId: null, routine: null, exercises: day.exercises || [] }];
  }
  const byId = routineMap(routines);
  return day.sessions.filter((session) => session && session.id).map((session) => {
    const routine = session.routineId ? byId.get(session.routineId) || null : null;
    const exercises = session.id === MAIN_SESSION ? day.exercises || [] : routine ? (routine.deleted ? [] : routine.exercises || []) : session.exercises || [];
    const shared = routine && !routine.deleted ? routine : null;
    return {
      ...session,
      name: session.name || routine?.name || day.name,
      category: shared ? categoryOf(shared.category, "custom") : categoryOf(session.category, "strength"),
      required: session.required !== false,
      minutes: shared ? shared.minutes ?? null : session.minutes ?? null,
      description: (shared ? shared.description : session.description) || "",
      instructions: (shared ? shared.instructions : session.instructions) || "",
      routineId: session.routineId || null,
      routine,
      exercises
    };
  });
}

// The `sessions` list a day stores, from resolved sessions (what daySessions
// returns or the split editor holds). Exercises of the main session and of
// shared routines live elsewhere, so they're left out here.
export function storedSessions(sessions) {
  return sessions.map(({ routine, exercises, ...session }) => ({ ...session, ...(session.id === MAIN_SESSION || session.routineId ? {} : { exercises: exercises || [] }) }));
}

// The exercises a day prescribes for strength work, from every strength
// session: what weekly volume and the Coach plan from.
export function strengthItems(day, routines = []) {
  return daySessions(day, routines).filter((session) => countsForStrength(session.category)).flatMap((session) => session.exercises || []);
}

// A stable, short hash for derived ids (cyrb53).
export function hashText(text) {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, "0") + (h1 >>> 0).toString(16).padStart(8, "0");
}

export const occurrenceId = (after, splitDayId) => `o_${hashText(`${after || "start"}|${splitDayId}`)}`;

// The sessions an occurrence is judged by. Once opened, an occurrence keeps the
// plan it started with (`plan`: ids and whether each was required), so adding,
// removing or making a session required later can't reopen a day already done.
// A session added since shows as optional; one removed since still shows, from
// its plan entry, so done work keeps counting.
function sessionsFor(occurrence, day, logged, routines) {
  const now = daySessions(day, routines);
  if (!Array.isArray(occurrence.plan)) return now;
  const byId = new Map(now.map((session) => [session.id, session]));
  const planned = occurrence.plan.map((entry) => {
    const session = byId.get(entry.id);
    return session ? { ...session, required: entry.required !== false } : { id: entry.id, name: entry.name || "Session", category: categoryOf(entry.category), required: entry.required !== false, minutes: null, description: "", instructions: "", routineId: null, routine: null, exercises: [], removed: true };
  });
  const ids = new Set(planned.map((session) => session.id));
  const added = now.filter((session) => !ids.has(session.id)).map((session) => ({ ...session, required: false }));
  for (const session of added) ids.add(session.id);
  // Work logged against a session that's in neither still counts.
  const orphans = [...new Set(logged.filter((w) => !w.rest).map((w) => w.sessionId || MAIN_SESSION))]
    .filter((id) => !ids.has(id))
    .map((id) => ({ id, name: logged.find((w) => (w.sessionId || MAIN_SESSION) === id)?.name || "Session", category: categoryOf(logged.find((w) => (w.sessionId || MAIN_SESSION) === id)?.category, "strength"), required: false, minutes: null, description: "", instructions: "", routineId: null, routine: null, exercises: [], removed: true }));
  return [...planned, ...added, ...orphans];
}

// What an occurrence record keeps of its day's sessions when it opens.
export const occurrencePlan = (sessions) => sessions.map(({ session }) => ({ id: session.id, name: session.name, category: session.category, required: session.required }));

const minutesOf = (workout) => (workout?.finishedAt && workout.startedAt ? Math.max(1, Math.round((workout.finishedAt - workout.startedAt) / 60000)) : null);

// Where a split stands: every occurrence of its days in order, the current
// one (stored, or the next day's still unwritten), and earlier ones left
// unfinished. Each occurrence lists its sessions with a status:
// done, active (a workout is going), skipped, later (put off, not blocking)
// or remaining.
export function programState({ days = [], workouts = [], occurrences = [], routines = [], unfinishedLimit = 5 } = {}) {
  const ordered = orderedDays(days);
  if (!ordered.length) return null;
  const routineIndex = routineMap(routines);
  const indexOf = new Map(ordered.map((day, index) => [day.id, index]));
  const all = live(workouts);
  const byOccurrence = new Map();
  for (const workout of all) {
    if (!workout.occurrenceId) continue;
    const list = byOccurrence.get(workout.occurrenceId);
    if (list) list.push(workout);
    else byOccurrence.set(workout.occurrenceId, [workout]);
  }
  const legacy = finished(all)
    .filter((workout) => indexOf.has(workout.splitDayId) && !workout.occurrenceId)
    .map((workout) => ({ id: workout.id, splitDayId: workout.splitDayId, openedAt: workout.startedAt || 0, closedAt: workout.finishedAt, closeReason: workout.rest ? "rest" : "legacy", legacy: workout }));
  const stored = live(occurrences).filter((occurrence) => occurrence.kind === "occurrence" && indexOf.has(occurrence.splitDayId));
  const list = [...legacy, ...stored].sort((a, b) => (a.openedAt || 0) - (b.openedAt || 0) || String(a.id).localeCompare(String(b.id)));

  const describe = (occurrence, extra = {}) => {
    const day = ordered[indexOf.get(occurrence.splitDayId)];
    const logged = occurrence.legacy ? [occurrence.legacy] : byOccurrence.get(occurrence.id) || [];
    const sessions = sessionsFor(occurrence, day, logged, routineIndex).map((session) => {
      const mine = logged.filter((workout) => (workout.sessionId || MAIN_SESSION) === session.id && !workout.rest);
      const done = mine.filter((workout) => workout.finishedAt).sort(byNewest)[0] || null;
      const active = mine.find((workout) => !workout.finishedAt) || null;
      const status = done ? "done" : active ? "active" : occurrence.skipped?.[session.id] ? "skipped" : occurrence.later?.[session.id] ? "later" : "remaining";
      return { session, status, workoutId: (done || active)?.id || null, minutes: minutesOf(done) };
    });
    const acted = sessions.some((row) => ["done", "skipped", "later"].includes(row.status));
    const blocking = sessions.filter((row) => row.session.required && !["done", "skipped", "later"].includes(row.status));
    const resolved = Boolean(occurrence.closedAt) || Boolean(occurrence.legacy) || (acted && !blocking.length);
    const touched = acted || logged.length > 0;
    return {
      id: occurrence.id,
      splitDayId: day.id,
      day,
      index: indexOf.get(day.id),
      after: occurrence.after ?? null,
      openedAt: occurrence.openedAt ?? null,
      closedAt: occurrence.closedAt ?? null,
      closeReason: occurrence.closeReason ?? null,
      sessions,
      remaining: sessions.filter((row) => row.status === "remaining" || row.status === "active" || row.status === "later"),
      resolved,
      touched,
      legacy: Boolean(occurrence.legacy),
      record: occurrence.legacy ? null : occurrence,
      virtual: false,
      ...extra
    };
  };

  const history = list.map((occurrence) => describe(occurrence));
  const byId = new Map(history.map((item) => [item.id, item]));
  const latest = history.at(-1) || null;
  // The occurrence to train `dayId` in when it's chosen next: the open one if
  // that's the same day, otherwise a new one after the latest. When devices'
  // clocks disagree, the derived occurrence can already exist and be finished
  // while sorting earlier; then follow the chain past it (`rotate`: on to the
  // next day, as the rotation would; otherwise the same day again).
  const step = (dayId, rotate) => {
    let after = latest?.id || "start";
    let target = dayId;
    for (let guard = 0; guard <= history.length; guard += 1) {
      const id = occurrenceId(after, target);
      const existing = byId.get(id);
      if (!existing) return describe({ id, splitDayId: target, after, openedAt: null }, { virtual: true });
      if (!existing.resolved) return existing;
      after = id;
      if (rotate) target = ordered[(existing.index + 1) % ordered.length].id;
    }
    return describe({ id: occurrenceId(`${after}|again`, target), splitDayId: target, after, openedAt: null }, { virtual: true });
  };
  const pick = (dayId) => (latest && !latest.resolved && latest.splitDayId === dayId ? latest : step(dayId, false));
  const current = latest && !latest.resolved ? latest : step(ordered[latest ? (latest.index + 1) % ordered.length : 0].id, true);
  // Days left open with something done in them, and days that moved on with a
  // session put off for later, until it's done, skipped or the day is closed.
  // Days only looked at (chosen, or a workout started and discarded) drop out.
  const unfinished = history
    .filter((item) => !item.legacy && !item.closedAt && item.touched && item.id !== current.id && (!item.resolved || item.sessions.some((row) => row.status === "later")))
    .slice(-unfinishedLimit)
    .reverse();
  return { days: ordered, count: ordered.length, current, latest, unfinished, history, pick };
}

// The day up next in a split's rotation, the shape callers have always used.
export function nextSplitDay(splitDays, workouts, occurrences = [], routines = []) {
  const state = programState({ days: splitDays, workouts, occurrences, routines });
  if (!state) return null;
  const { current } = state;
  return { day: current.day, index: current.index, count: state.count, lastDoneAt: lastDoneAt(current.day.id, workouts), occurrence: current };
}

export function lastDoneAt(splitDayId, workouts, sessionId = null) {
  const last = finished(workouts).filter((workout) => workout.splitDayId === splitDayId && (!sessionId || (workout.sessionId || MAIN_SESSION) === sessionId)).sort(byNewest)[0];
  return last ? last.startedAt : null;
}

// What a workout started from a session is called: the day's name, plus the
// session's when the day has several or the session isn't the main one.
export function sessionWorkoutName(day, session, sessionCount = 1) {
  if (!session || (session.id === MAIN_SESSION && sessionCount <= 1)) return day?.name || "Workout";
  return session.name && session.name !== day?.name ? `${day?.name} · ${session.name}` : day?.name || session.name || "Workout";
}

// A new workout for one session of a day, tied to its occurrence. It keeps the
// session's category and a copy of each exercise's prescription.
export function workoutFromSession(day, session, { occurrence = null, sessionCount = 1, now = Date.now(), defaultRest = 120, exerciseIndex = null } = {}) {
  return workoutFromDay(day, {
    now,
    defaultRest,
    exerciseIndex,
    exercises: session?.exercises || [],
    name: sessionWorkoutName(day, session, sessionCount),
    extra: { sessionId: session?.id || MAIN_SESSION, occurrenceId: occurrence, category: session?.category || "strength", ...(session?.routineId ? { routineId: session.routineId } : {}) }
  });
}

// A day's sessions copied for a new day or a duplicate: fresh ids for every
// session but the main one, which stays tied to the day's own exercises.
export function copySessions(sessions) {
  return storedSessions(sessions).map((session) => (session.id === MAIN_SESSION ? session : { ...session, id: uid("ses") }));
}

// A rotation at a glance, for the split builder's preview: days, how many
// resistance and corrective sessions, and expected time per rotation and per
// week (rotations of any length scale to 7 days).
export function programSummary(splitDays, routines = []) {
  const days = orderedDays(splitDays);
  const sessions = days.flatMap((day) => daySessions(day, routines).map((session) => ({ day, session })));
  const minutes = (list) => list.reduce((sum, { session }) => sum + (Number(session.minutes) || 0), 0);
  const scale = days.length ? 7 / days.length : 0;
  const required = sessions.filter(({ session }) => session.required);
  return {
    days: days.length,
    trainingDays: days.filter((day) => daySessions(day, routines).length).length,
    sessions: sessions.length,
    requiredSessions: required.length,
    strengthSessions: sessions.filter(({ session }) => session.category === "strength").length,
    correctiveSessions: sessions.filter(({ session }) => session.category === "corrective").length,
    byCategory: Object.fromEntries(SESSION_CATEGORIES.map((category) => [category, sessions.filter(({ session }) => session.category === category).length]).filter(([, n]) => n)),
    minutes: minutes(sessions),
    requiredMinutes: minutes(required),
    minutesPerWeek: Math.round(minutes(required) * scale),
    scale
  };
}
