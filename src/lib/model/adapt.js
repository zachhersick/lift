// Fitting a workout to the day: trimming a session to the time you have, and
// what to change today on a lift that has stopped improving. Both only touch
// the workout, never the split it came from.

import { byNewest, countsForVolume, exerciseCategory, finished, e1rm, stalledSince, startOfWeek, trackOf, trend, workingSets } from "./core.js";
import { countsForStrength } from "./program.js";
import { barFor, PLATES, roundLoadable } from "./plates.js";
import { supersetLabels } from "./workout.js";
import { freshRange, groupOf, isCompound, muscleSets } from "./volume.js";

// ---------- how long a workout takes ----------

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
// Walking over, setting up and a lighter set or two before a lift.
const CHANGEOVER = { strength: 90, other: 30 };

// Sets as rounds: a left and a right set are one.
const isPlanned = (set) => set.type !== "warmup";
function rounds(entry) {
  const sets = (entry.sets || []).filter(isPlanned);
  const of = (side) => sets.filter((set) => set.side === side).length;
  return Math.max(of("L"), of("R")) + sets.filter((set) => !set.side).length;
}

function setTime(entry, set, track) {
  if (set.seconds) return Number(set.seconds);
  const target = entry.target || {};
  const seconds = target.secMax ?? target.secMin;
  if (track === "cardio") return seconds ?? 20 * 60;
  if (track === "timed" || track === "distance") return (seconds ?? 30) + 10;
  if (track === "check") return 40;
  const reps = Number(set.reps) || ((Number(entry.repMin) || 10) + (Number(entry.repMax) || 10)) / 2;
  return 15 + reps * 3;
}

// Minutes a workout should take from its sets, rests and changeovers, before
// it's scaled to your pace (timeScale).
export function estimateMinutes(workout, exerciseIndex) {
  const entries = workout?.entries || [];
  const labels = supersetLabels(entries);
  let seconds = 0;
  entries.forEach((entry, i) => {
    const track = trackOf(exerciseIndex?.get(entry.exerciseId));
    const sets = (entry.sets || []).filter(isPlanned);
    if (!sets.length) return;
    seconds += track === "strength" ? CHANGEOVER.strength : CHANGEOVER.other;
    for (const set of sets) seconds += setTime(entry, set, track);
    // Inside a superset you only rest after the last exercise.
    const rest = labels[i] && !labels[i].last ? 10 : Number(entry.restSec) || 0;
    seconds += Math.max(0, rounds(entry) - (i === entries.length - 1 ? 1 : 0)) * rest;
  });
  return seconds / 60;
}

// How your real workouts compare with the estimate: the middle of your last
// five, kept between 0.6 and 1.6 since a forgotten Finish says nothing about
// pace. With fewer than two to go by, the session's own planned minutes.
export function timeScale(workouts, exerciseIndex, { planned = null, estimate = null } = {}) {
  const clamp = (n) => Math.min(1.6, Math.max(0.6, n));
  const ratios = [];
  for (const workout of finished(workouts).sort(byNewest)) {
    if (workout.rest || !countsForStrength(workout.category)) continue;
    const took = (workout.finishedAt - workout.startedAt) / MINUTE;
    const guess = estimateMinutes({ entries: (workout.entries || []).map((entry) => ({ ...entry, sets: (entry.sets || []).filter((set) => set.done) })) }, exerciseIndex);
    if (guess < 5 || took < 5 || took > 240) continue;
    ratios.push(took / guess);
    if (ratios.length === 5) break;
  }
  if (ratios.length >= 2) return clamp(ratios.sort((a, b) => a - b)[Math.floor(ratios.length / 2)]);
  return planned && estimate ? clamp(planned / estimate) : 1;
}

// ---------- short on time ----------

export const SHORT_MINUTES = [20, 30, 45];

// Keeps the first `count` rounds of an entry, both sides of each, and every
// warm-up set.
function keepRounds(entry, count) {
  const seen = {};
  return {
    ...entry,
    sets: entry.sets.filter((set) => {
      if (!isPlanned(set)) return true;
      const key = set.side || "";
      seen[key] = (seen[key] || 0) + 1;
      return seen[key] <= count;
    })
  };
}

// A superset that lost its partner is a normal exercise again.
function tidySupersets(entries) {
  const labels = supersetLabels(entries);
  return entries.map((entry, i) => (entry.supersetId && !labels[i] ? { ...entry, supersetId: null } : entry));
}

// A new workout trimmed to about `minutes`. In a strength session, isolation
// exercises drop to 2 sets, then are left out, then multi-joint lifts drop to
// 2 sets, then they're left out too; the muscles with the most sets this week
// go first. Any other session keeps its order and loses sets, then exercises
// from the end. One exercise always stays and nothing is added. What was left
// out is kept on `shortened.left` so it can be put back.
export function shortenWorkout(workout, minutes, { exerciseIndex, workouts = [], scale = 1, now = Date.now() } = {}) {
  let entries = workout.entries || [];
  const left = [];
  const time = () => estimateMinutes({ entries }, exerciseIndex) * scale;
  const fits = () => time() <= minutes;
  // One set at a time, from whichever exercise has the most.
  const cut = (list, count) => {
    const size = (id) => rounds(entries.find((entry) => entry.id === id) || {});
    while (!fits()) {
      const most = Math.max(0, ...list.map(({ id }) => size(id)));
      if (most <= count) return;
      const { id } = list.find((item) => size(item.id) === most);
      entries = entries.map((entry) => (entry.id === id ? keepRounds(entry, most - 1) : entry));
    }
  };
  const drop = (list) => {
    for (const { id } of list) {
      if (fits() || entries.length < 2) return;
      left.push({ ...workout.entries.find((entry) => entry.id === id), supersetId: null });
      entries = tidySupersets(entries.filter((entry) => entry.id !== id));
    }
  };

  const fromEnd = [...entries].reverse();
  if (countsForStrength(workout.category)) {
    const week = new Map(muscleSets(workouts, exerciseIndex, startOfWeek(now)).map((row) => [row.muscle, row.sets]));
    const trained = (entry) => {
      const exercise = exerciseIndex?.get(entry.exerciseId);
      return countsForVolume(exercise) ? week.get(groupOf(exercise)) || 0 : Infinity;
    };
    const compound = (entry) => {
      const exercise = exerciseIndex?.get(entry.exerciseId);
      return countsForVolume(exercise) && isCompound(exercise);
    };
    // Least important first; sorting is stable, so ties go from the end.
    const ranked = fromEnd.sort((a, b) => (trained(a) === trained(b) ? 0 : trained(b) - trained(a)));
    const small = ranked.filter((entry) => !compound(entry));
    const big = ranked.filter(compound);
    cut(small, 2);
    drop(small);
    cut(big, 2);
    drop(big);
  } else {
    cut(fromEnd, 2);
    cut(fromEnd, 1);
    drop(fromEnd);
  }
  const order = (entry) => workout.entries.findIndex((item) => item.id === entry.id);
  return { ...workout, entries, shortened: { minutes, left: left.sort((a, b) => order(a) - order(b)) } };
}

// The choices for a session: its usual time and each shorter version that
// really saves time. `workout` is the full session, not started yet.
export function shortOptions(workout, { exerciseIndex, workouts = [], planned = null, now = Date.now() } = {}) {
  const estimate = estimateMinutes(workout, exerciseIndex);
  const scale = timeScale(workouts, exerciseIndex, { planned, estimate });
  const full = Math.round(estimate * scale);
  const options = [];
  for (const minutes of SHORT_MINUTES) {
    if (minutes > full - 5) break;
    const short = shortenWorkout(workout, minutes, { exerciseIndex, workouts, scale, now });
    const about = Math.round(estimateMinutes(short, exerciseIndex) * scale);
    if (about <= full - 5) options.push({ minutes, about, workout: short });
  }
  return { full, options };
}

// ---------- unstick a lift ----------

export const STALL_SESSIONS = 3;
const LONG_BREAK = 14 * DAY;

// What you could change today on a lift with no new best in a while, or null
// when there's nothing to offer: it isn't a weighted strength lift, it isn't
// stuck, you changed it in the last few sessions (give that time to work), or
// you've already started it. `history` is exerciseHistory() before today.
//
// Each option carries the weight and reps for every set (`rows`), so a tap on
// the check still logs them. `best` marks the likeliest fit: lighter after a
// slide or a long break, otherwise new reps.
export function unstickOptions(entry, exercise, history, { bar = 45, plates = PLATES.lb, step = 5, now = Date.now() } = {}) {
  if (trackOf(exercise) !== "strength" || exerciseCategory(exercise) !== "strength" || exercise?.equipment === "bodyweight") return null;
  if (workingSets(entry).length) return null;
  const points = (history || []).filter((point) => point.bestE1rm > 0);
  const since = stalledSince(points);
  if (since < STALL_SESSIONS || points.slice(-STALL_SESSIONS).some((point) => point.unstick)) return null;

  const last = points[points.length - 1];
  const planned = entry.sets.filter(isPlanned);
  if (!planned.length) return null;
  const equipment = exercise.equipment;
  const loadable = (weight) => roundLoadable(weight, { equipment, bar, plates, step });
  const jump = equipment === "barbell" || equipment === "plate loaded" ? 2 * Math.min(...plates) : step;
  const least = equipment === "barbell" ? barFor(equipment, bar) : jump;
  const lighter = (weight, by) => Math.min(loadable(weight * (1 - by)), weight - jump);

  // Last time's numbers for a side, or for the whole lift.
  const sides = [...new Set(planned.map((set) => set.side || ""))];
  const before = {};
  for (const side of sides) {
    const own = last.sets.filter((set) => side && set.side === side);
    const sets = (own.length ? own : last.sets).filter((set) => Number(set.weight) > 0);
    if (!sets.length) return null;
    const weight = Math.max(...sets.map((set) => Number(set.weight)));
    const top = sets.filter((set) => Number(set.weight) === weight);
    before[side] = { weight, reps: Math.round(top.reduce((sum, set) => sum + (Number(set.reps) || 0), 0) / top.length), e1rm: Math.max(...sets.map((set) => e1rm(set.weight, set.reps))) };
  }
  const { repMin, repMax } = entry;
  const within = (reps) => Math.max(repMin || 1, Math.min(repMax || 100, reps));

  // Builds an option's rows, or null when any set can't be loaded or wouldn't
  // really change.
  const build = (kind, extra, numbers) => {
    const seen = {};
    const rows = [];
    for (const set of planned) {
      const side = set.side || "";
      const row = numbers(before[side], seen[side] || 0);
      seen[side] = (seen[side] || 0) + 1;
      if (!row || !(row.weight >= least)) return null;
      rows.push({ setId: set.id, side: set.side || null, weight: row.weight, reps: row.reps });
    }
    if (!rows.some((row) => row.weight !== before[row.side || ""].weight)) return null;
    return { kind, rows, base: Object.fromEntries(sides.map((side) => [side, before[side].weight])), ...extra };
  };

  const reset = build("reset", {}, (was) => ({ weight: lighter(was.weight, 0.1), reps: within(was.reps) }));

  // Reps set per side belong to the plan; leave those alone.
  const perSide = entry.target?.perSide;
  const ownReps = [perSide?.left, perSide?.right].some((side) => side?.repMin || side?.repMax);
  let [min, max] = freshRange(repMax, isCompound(exercise));
  if (min === repMin && max === repMax) [min, max] = [8, 12];
  const heavier = max < (repMax || 12);
  const range = ownReps || !repMin || !repMax ? null : build("range", { repMin: min, repMax: max, was: { repMin, repMax } }, (was) => {
    // The bottom of the range with about 2 reps in reserve.
    const weight = loadable(was.e1rm / (1 + (min + 2) / 30));
    return (heavier ? weight > was.weight : weight < was.weight) ? { weight, reps: min } : null;
  });

  const backoff = build("backoff", {}, (was, n) => (n ? { weight: lighter(was.weight, 0.1), reps: within(was.reps + 2) } : { weight: was.weight, reps: within(was.reps) }));

  const options = [reset, range, backoff].filter(Boolean);
  if (!options.length) return null;
  const rested = now - last.date >= LONG_BREAK;
  const down = trend(points) === "down";
  const want = rested || down ? "reset" : "range";
  const best = options.find((option) => option.kind === want) || options[0];
  return { since, why: rested ? "break" : down ? "down" : "flat", options: options.map((option) => ({ ...option, best: option === best })) };
}

// Puts an option on a workout's entry, or takes it off again (null).
export function applyUnstick(entry, option) {
  const was = entry.unstick?.was;
  const { unstick: _old, ...rest } = entry;
  const plain = was ? { ...rest, ...was } : rest;
  if (!option) return plain;
  const { best: _best, ...choice } = option;
  return { ...plain, ...(choice.kind === "range" ? { repMin: choice.repMin, repMax: choice.repMax } : {}), unstick: choice };
}
