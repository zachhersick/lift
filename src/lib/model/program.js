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
// session's from the day, a shared routine's from the routine record.
export function daySessions(day, routines = []) {
  if (!day) return [];
  if (!Array.isArray(day.sessions)) {
    return day.rest ? [] : [{ id: MAIN_SESSION, name: day.name, category: "strength", required: true, minutes: null, description: "", instructions: "", routineId: null, routine: null, exercises: day.exercises || [] }];
  }
  const byId = routineMap(routines);
  return day.sessions.filter((session) => session && session.id).map((session) => {
    const routine = session.routineId ? byId.get(session.routineId) || null : null;
    const exercises = session.id === MAIN_SESSION ? day.exercises || [] : routine ? (routine.deleted ? [] : routine.exercises || []) : session.exercises || [];
    return {
      ...session,
      name: session.name || routine?.name || day.name,
      category: categoryOf(session.category, categoryOf(routine?.category, "strength")),
      required: session.required !== false,
      minutes: session.minutes ?? routine?.minutes ?? null,
      description: session.description ?? routine?.description ?? "",
      instructions: session.instructions ?? routine?.instructions ?? "",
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
    const sessions = daySessions(day, routineIndex).map((session) => {
      const mine = logged.filter((workout) => (workout.sessionId || MAIN_SESSION) === session.id && !workout.rest);
      const done = mine.filter((workout) => workout.finishedAt).sort(byNewest)[0] || null;
      const active = mine.find((workout) => !workout.finishedAt) || null;
      const status = done ? "done" : active ? "active" : occurrence.skipped?.[session.id] ? "skipped" : occurrence.later?.[session.id] ? "later" : "remaining";
      return { session, status, workoutId: (done || active)?.id || null, minutes: minutesOf(done) };
    });
    const acted = sessions.some((row) => ["done", "skipped", "later"].includes(row.status));
    const blocking = sessions.filter((row) => row.session.required && !["done", "skipped", "later"].includes(row.status));
    const resolved = Boolean(occurrence.closedAt) || Boolean(occurrence.legacy) || (acted && !blocking.length);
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
      legacy: Boolean(occurrence.legacy),
      record: occurrence.legacy ? null : occurrence,
      virtual: false,
      ...extra
    };
  };

  const history = list.map((occurrence) => describe(occurrence));
  const latest = history.at(-1) || null;
  // The occurrence to train `dayId` in when it's chosen next: the open one if
  // that's the same day, otherwise a new one after the latest.
  const pick = (dayId) => {
    if (latest && !latest.resolved && latest.splitDayId === dayId) return latest;
    const after = latest?.id || "start";
    const id = occurrenceId(after, dayId);
    const existing = history.find((item) => item.id === id);
    return existing || describe({ id, splitDayId: dayId, after, openedAt: null }, { virtual: true });
  };
  const current = latest && !latest.resolved ? latest : pick(ordered[latest ? (latest.index + 1) % ordered.length : 0].id);
  // Days left open, and days that moved on with a session put off for later,
  // until it's done, skipped or the day is closed.
  const unfinished = history
    .filter((item) => !item.legacy && !item.closedAt && item.id !== current.id && (!item.resolved || item.sessions.some((row) => row.status === "later")))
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
export function workoutFromSession(day, session, { occurrence = null, sessionCount = 1, now = Date.now(), defaultRest = 120 } = {}) {
  return workoutFromDay(day, {
    now,
    defaultRest,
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
