// The MCP server ChatGPT and Claude talk to (/api/mcp): stateless JSON-RPC over
// HTTP POST. Its tools log and fix meals, report a day against your targets,
// hand over a summary of your training and eating for coaching, and read, add
// and edit splits. Everything is written as ordinary records, so the phone
// picks it up on its next sync. Logged workouts stay out of reach, and a new
// split waits in the Split tab: only you can make one current.
import { createHash } from "node:crypto";
import { EQUIPMENT, indexExercises, MUSCLES } from "../src/lib/exercises.js";
import { assessmentSeries, ASSESSMENT_UNITS, cleanAssessment, coachingContext, dateKeyIn, daySessions, dayTotals, energyPlan, EXERCISE_CATEGORIES, exerciseCategory, finished, findCurrentSplit, isUnilateral, listSplits, live, MAIN_SESSION, MAIN_SPLIT, MICROS, muscleGroup, nextSplitDay, programState, SESSION_CATEGORIES, SIDES, sidesOf, supersetLabels, trackOf, TRACKS, uid } from "../src/lib/model.js";
import { loadTrainingData } from "./coach.js";

// Newest first: a client asking for something else gets the first.
const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_SPLITS = 30;
const MAX_DAYS = 14;
const MAX_DAY_EXERCISES = 30;
const MAX_SESSIONS = 8;
const MAX_ROUTINES = 20;
const MAX_NEW_EXERCISES = 40;
const DAY_MS = 86_400_000;

const MACRO_PROPS = {
  calories: { type: "number", minimum: 0, maximum: 10000, description: "Total kcal for the meal." },
  protein: { type: "number", minimum: 0, maximum: 1000, description: "Grams." },
  carbs: { type: "number", minimum: 0, maximum: 1000, description: "Grams." },
  fat: { type: "number", minimum: 0, maximum: 1000, description: "Grams." },
  fiber: { type: "number", minimum: 0, maximum: 500, description: "Grams, if known." }
};
// Everything but fiber, which sits with the macros.
const MICRO_FIELDS = MICROS.filter((micro) => micro.key !== "fiber");
const MICRO_SCHEMA = {
  type: "object",
  description: "Micronutrients for the whole meal, only those you can estimate reliably. Leave out the rest: a missing value means unknown, not zero.",
  properties: Object.fromEntries(MICRO_FIELDS.map((micro) => [micro.key, { type: "number", minimum: 0, maximum: micro.max, description: `${micro.label} in ${micro.unit}.` }])),
  additionalProperties: false
};
const ITEMS = {
  type: "array",
  maxItems: 30,
  description: "What was in the meal.",
  items: { type: "object", properties: { name: { type: "string" }, amount: { type: "string", description: "e.g. 150 g, 2 eggs" }, calories: { type: "number" } }, required: ["name"] }
};

// Targets one side can have of its own.
const SIDE_TARGET = {
  type: "object",
  properties: {
    sets: { type: "integer", minimum: 0, maximum: 12 },
    rep_min: { type: "integer", minimum: 1, maximum: 100 },
    rep_max: { type: "integer", minimum: 1, maximum: 100 },
    sec_min: { type: "integer", minimum: 1, maximum: 3600 },
    sec_max: { type: "integer", minimum: 1, maximum: 3600 }
  },
  additionalProperties: false
};

// One exercise as a session prescribes it. Only exercise_id (or exercise_ref)
// is required; everything else is optional and shown during the workout.
const PRESCRIPTION = {
  type: "object",
  properties: {
    exercise_id: { type: "string", description: "From get_exercises or create_exercise." },
    exercise_ref: { type: "string", maxLength: 100, description: "Instead of exercise_id: the ref of an exercise in this call's new_exercises." },
    sets: { type: "integer", minimum: 1, maximum: 12, description: "Target sets (per side for unilateral exercises), default 3 (1 for cardio)." },
    rep_min: { type: "integer", minimum: 1, maximum: 100, description: "Bottom of the rep range. Default 8 for strength exercises." },
    rep_max: { type: "integer", minimum: 1, maximum: 100, description: "Top of the rep range. Default 12 for strength exercises." },
    sec_min: { type: "integer", minimum: 1, maximum: 3600, description: "Shortest time per set in seconds, for holds, balance and timed work." },
    sec_max: { type: "integer", minimum: 1, maximum: 3600, description: "Longest time per set in seconds." },
    meters: { type: "number", minimum: 0, maximum: 100000, description: "Distance per set, for distance exercises (carries, sleds)." },
    target_weight: { type: "number", minimum: 0, maximum: 2000, description: "Target load in the user's unit." },
    rest_sec: { type: "integer", minimum: 0, maximum: 600, description: "Rest between sets. Defaults to the user's usual rest." },
    superset: { type: "string", maxLength: 4, description: "The same label on neighbouring exercises makes them a superset, e.g. A." },
    tempo: { type: "string", maxLength: 12, description: "e.g. 3-1-1-0." },
    rir: { type: "integer", minimum: 0, maximum: 10, description: "Target reps in reserve." },
    rpe: { type: "number", minimum: 1, maximum: 10, description: "Target RPE." },
    side: { type: "string", enum: ["both", "left", "right"], description: "Only one side, when explicitly prescribed. Default both." },
    start_side: { type: "string", enum: ["left", "right"], description: "Which side goes first (unilateral exercises)." },
    match_load: { type: "boolean", description: "Use the same load on both sides." },
    match_reps: { type: "boolean", description: "Match reps (or time) on both sides." },
    independent_progression: { type: "boolean", description: "Each side progresses on its own." },
    per_side: { type: "object", properties: { left: SIDE_TARGET, right: SIDE_TARGET }, additionalProperties: false, description: "Different targets for each side, only when deliberately prescribed. Lift never adds work to a side on its own." },
    side_notes: { type: "object", properties: { left: { type: "string", maxLength: 300 }, right: { type: "string", maxLength: 300 } }, additionalProperties: false },
    instructions: { type: "string", maxLength: 500, description: "Technique cues shown during the workout." },
    purpose: { type: "string", maxLength: 200, description: "Why it's in the program." },
    progression: { type: "string", maxLength: 300, description: "When and how to progress it." },
    regression: { type: "string", maxLength: 300, description: "What to do instead if it's too hard or uncomfortable." },
    equipment_note: { type: "string", maxLength: 120 }
  }
};
const EXERCISE_LIST = { type: "array", maxItems: MAX_DAY_EXERCISES, description: "In order, each exercise at most once per session.", items: PRESCRIPTION };

// One session of a training day.
const SESSION = {
  type: "object",
  properties: {
    id: { type: "string", description: "update_split: an existing session of this day (from get_splits) to keep its history together. Leave out for a new session." },
    name: { type: "string", maxLength: 60, description: "e.g. Upper A, Upper-body correctives." },
    category: { type: "string", enum: SESSION_CATEGORIES, description: "Only strength and custom sessions count toward weekly muscle volume. Default strength." },
    required: { type: "boolean", description: "Whether the day waits for it (or an explicit skip). Optional sessions never hold up the rotation. Default true." },
    minutes: { type: "integer", minimum: 1, maximum: 600, description: "Estimated duration." },
    description: { type: "string", maxLength: 200 },
    instructions: { type: "string", maxLength: 2000, description: "Shown when the user opens the session." },
    routine: { type: "string", maxLength: 100, description: "Use a shared routine instead of exercises: a ref from this call's routines, or a routine id from get_splits. Its exercises, kind, time and instructions come from the routine (any exercises given are ignored). Not for a day's main session." },
    routine_id: { type: "string", description: "Same as routine, as get_splits returns it." },
    exercises: EXERCISE_LIST
  },
  required: ["name"]
};

// One day of a split, as create_split and update_split take it.
const DAY_FIELDS = {
  name: { type: "string", maxLength: 60, description: "e.g. Push, Legs, Rest." },
  rest: { type: "boolean", description: "No resistance training planned. It keeps its place in the rotation and may still carry optional sessions." },
  exercises: { ...EXERCISE_LIST, description: "A day with one session: its exercises in order. Use sessions instead for several." },
  sessions: { type: "array", maxItems: MAX_SESSIONS, description: "A training day's sessions, each tracked on its own (e.g. a gym session and a home corrective routine). The first strength session without a routine is the day's main session.", items: SESSION }
};

const ROUTINE_FIELDS = {
  ref: { type: "string", maxLength: 100, description: "Your id for it, used by a session's `routine` and to update it later without duplicating." },
  id: { type: "string", description: "An existing routine (from get_splits) to update instead." },
  name: { type: "string", maxLength: 60 },
  category: { type: "string", enum: SESSION_CATEGORIES },
  minutes: { type: "integer", minimum: 1, maximum: 600 },
  description: { type: "string", maxLength: 200 },
  instructions: { type: "string", maxLength: 2000 },
  exercises: EXERCISE_LIST
};
const ROUTINES = { type: "array", maxItems: MAX_ROUTINES, description: "Shared routines (reusable session templates) that sessions on several days can use, e.g. a daily mobility routine. Editing one later changes every day that uses it; logged workouts keep the plan they were done to.", items: { type: "object", properties: ROUTINE_FIELDS, required: ["name"] } };

const EXERCISE_FIELDS = {
  name: { type: "string", maxLength: 80 },
  muscle: { type: "string", enum: MUSCLES, description: "The primary muscle." },
  secondary: { type: "array", items: { type: "string", enum: MUSCLES }, description: "Muscles it also works, each counted as half a set. Leave out to infer them from the name." },
  equipment: { type: "string", enum: EQUIPMENT },
  track: { type: "string", enum: TRACKS, description: "How it's logged: strength is weight and reps (0 weight for bodyweight), cardio is incline, speed and time, timed is time with optional reps (holds, isometrics, balance, timed reps), distance is meters or time with an optional load (carries, sleds), check is done or not (mobility drills with nothing to count). Default strength." },
  category: { type: "string", enum: EXERCISE_CATEGORIES, description: "What it's for. Only strength exercises count toward muscle volume and estimated 1RMs; corrective, mobility, warm-up, balance, athletic, recovery and cardio work is tracked separately. Default strength (cardio for cardio)." },
  sides: { type: "string", enum: SIDES, description: "bilateral (default), or unilateral with each side logged on its own set row: alternating, sequential (one side's sets then the other's) or independent (each side progresses separately)." },
  instructions: { type: "string", maxLength: 1000, description: "General technique cues." }
};
const NEW_EXERCISES = { type: "array", maxItems: MAX_NEW_EXERCISES, description: "Exercises to add in the same call, referenced from prescriptions by exercise_ref. One with the same name as an existing exercise is reused instead.", items: { type: "object", properties: { ref: { type: "string", maxLength: 100 }, ...EXERCISE_FIELDS }, required: ["ref", "name", "muscle"] } };

const ASSESSMENT_FIELDS = {
  name: { type: "string", maxLength: 80, description: "e.g. Knee-to-wall dorsiflexion, Single-leg balance, Hip internal rotation." },
  date: { type: "string", description: "YYYY-MM-DD it was measured. Defaults to today in the user's time zone." },
  unit: { type: "string", enum: ASSESSMENT_UNITS, description: "cm, in, deg, s, reps, kg, lb or count for measurements; score for self-ratings like 0–10 stiffness or discomfort; % for percentages." },
  left: { type: ["number", "null"], description: "Left side." },
  right: { type: ["number", "null"], description: "Right side." },
  value: { type: ["number", "null"], description: "A single value, for measurements without sides or alongside them." },
  notes: { type: "string", maxLength: 1000 },
  exercise_id: { type: "string", description: "The exercise it relates to, if any." },
  goal: { type: "string", maxLength: 200, description: "The training goal it tracks, if any." }
};

export const TOOLS = [
  {
    name: "log_meal",
    title: "Log meal",
    description:
      "Log a meal the user has actually eaten to Lift, their workout tracker. Only call this once the user confirms they ate it, never for planned or hypothetical meals. Include your best estimate of calories and macros, plus fiber and any micronutrients (sodium, potassium, vitamins, minerals…) you can estimate reliably. Pass `ref` (any id unique to this meal) so a retry doesn't log it twice. Returns the day's totals, what's left against their targets and micronutrients against Daily Values.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", maxLength: 120, description: "Short name, e.g. Chicken burrito bowl." },
        ...MACRO_PROPS,
        micros: MICRO_SCHEMA,
        items: ITEMS,
        eaten_at: { type: "string", description: "ISO 8601 time it was eaten. Defaults to now." },
        date: { type: "string", description: "YYYY-MM-DD the meal counts toward, if not the day of eaten_at in the user's time zone." },
        ref: { type: "string", maxLength: 100, description: "Idempotency key for this meal." }
      },
      required: ["name", "calories", "protein", "carbs", "fat"]
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: "update_meal",
    title: "Update meal",
    description: "Correct a meal already logged in Lift (from log_meal or get_day). Only the fields given change; micronutrients given are merged into the ones already logged.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string" }, name: { type: "string", maxLength: 120 }, ...MACRO_PROPS, micros: MICRO_SCHEMA, items: ITEMS, date: { type: "string", description: "YYYY-MM-DD" } },
      required: ["id"]
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: "delete_meal",
    title: "Delete meal",
    description: "Remove a meal from Lift, e.g. one logged by mistake.",
    inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false }
  },
  {
    name: "get_day",
    title: "Get day",
    description: "The meals logged in Lift for a day with totals, the user's calorie and macro targets and what's left, and micronutrients against their Daily Values. Use it before suggesting what to eat next.",
    inputSchema: { type: "object", properties: { date: { type: "string", description: "YYYY-MM-DD. Defaults to today in the user's time zone." } } },
    annotations: { readOnlyHint: true, openWorldHint: false }
  },
  {
    name: "get_coaching_context",
    title: "Get coaching context",
    description:
      "A summary of the user's last weeks from Lift: weekly calories and protein, logged days, strength sessions, sets and volume, bodyweight trend against their goal (cut, maintain or lean bulk), measured maintenance calories, and their main lifts' estimated 1RM progress and stalls. `program` adds the training day they're on and what's left, recent sessions, required and optional adherence, gym and corrective frequency, cardio minutes, left/right comparisons on unilateral exercises, recent assessments, and discomfort or technique notes. Strength and corrective work are reported apart: more corrective work isn't better on its own, and side differences aren't a diagnosis. Use it to give advice on eating and training.",
    inputSchema: { type: "object", properties: { weeks: { type: "integer", minimum: 1, maximum: 12, description: "How many weeks, default 4." } } },
    annotations: { readOnlyHint: true, openWorldHint: false }
  },
  {
    name: "get_splits",
    title: "Get splits",
    description:
      "Every training split (program) in Lift: its training days in rotation order, each day's sessions (a gym session, a home corrective routine, cardio…) with their exercises and prescriptions, the shared routines sessions use, which split is current, and the next day in the current split's rotation. A day's `exercises` is its main session, the list older days had. Use it before creating or changing a split.",
    inputSchema: { type: "object", properties: {} },
    annotations: { readOnlyHint: true, openWorldHint: false }
  },
  {
    name: "get_exercises",
    title: "Get exercises",
    description: "The exercises the user can put in a split: Lift's library and their own, with ids, muscles, equipment, how each is tracked, its kind (strength, corrective, mobility…) and whether it's logged per side. Use these ids in create_split and update_split.",
    inputSchema: {
      type: "object",
      properties: {
        muscle: { type: "string", description: "Only this muscle or muscle group, e.g. quads, back." },
        search: { type: "string", maxLength: 60, description: "Only names containing this." }
      }
    },
    annotations: { readOnlyHint: true, openWorldHint: false }
  },
  {
    name: "create_exercise",
    title: "Create exercise",
    description: "Add an exercise to the user's library, for a split that needs one get_exercises doesn't have: including corrective, mobility, balance and unilateral exercises. Log both sides of a unilateral exercise with one exercise and `sides`, never separate Left and Right exercises. If they already have one by that name, returns it instead.",
    inputSchema: {
      type: "object",
      properties: EXERCISE_FIELDS,
      required: ["name", "muscle"]
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: "create_split",
    title: "Create split",
    description:
      "Create a new named training split (a whole program) in Lift when the user asks for one: a rotation of training days that repeats, not tied to weekdays. Each day can hold several sessions tracked on their own, e.g. a gym session and a home corrective routine on the same day, each required or optional. A day moves on once its required sessions are done or skipped. Sessions can share a routine across days, and new_exercises adds custom exercises in the same call, so the whole program is created at once or not at all. It does not become their current split and changes nothing they're doing now. It appears in the app's Split tab, where only they can make it current, so tell them to do that. Pass `ref` (any id unique to this split) so a retry doesn't create it twice. Prescribing never logs or completes a workout.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", maxLength: 60, description: "e.g. Ski season prep." },
        days: { type: "array", minItems: 1, maxItems: MAX_DAYS, description: "The rotation in order, rest days included.", items: { type: "object", properties: DAY_FIELDS, required: ["name"] } },
        routines: ROUTINES,
        new_exercises: NEW_EXERCISES,
        ref: { type: "string", maxLength: 100, description: "Idempotency key for this split." }
      },
      required: ["name", "days"]
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: "update_split",
    title: "Update split",
    description:
      "Rename a split or change its days and sessions, including the current split, where changes apply right away, so only do that when the user asks. `days` replaces the whole rotation: keep a day's `id` from get_splits to keep its place in the rotation, and a session's `id` to keep its history together. Leave a day's `exercises` out to keep its main session's exercises, and its `sessions` out to keep its sessions; `sessions` given replaces them all. Days left out are removed (workouts already logged stay in History, with the plan they were done to). `routines` adds or updates shared routines. It can't change which split is current.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "The split's id from get_splits." },
        name: { type: "string", maxLength: 60 },
        days: { type: "array", minItems: 1, maxItems: MAX_DAYS, items: { type: "object", properties: { id: { type: "string", description: "An existing day of this split. Leave out for a new day." }, ...DAY_FIELDS }, required: ["name"] } },
        routines: ROUTINES,
        new_exercises: NEW_EXERCISES
      },
      required: ["id"]
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false }
  },
  {
    name: "save_routine",
    title: "Save routine",
    description:
      "Create or update a shared routine: a reusable session (e.g. a daily mobility routine) that sessions on several days use with `routine`. Updating one changes every day that uses it, including in the current split, so only do that when the user asks. Logged workouts keep the plan they were done to. Pass `ref` so a retry updates rather than duplicates.",
    inputSchema: { type: "object", properties: ROUTINE_FIELDS, required: ["name"] },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false }
  },
  {
    name: "get_current_training_day",
    title: "Get current training day",
    description:
      "Where the user is in their current split: the training day they're on (or up next), each of its sessions with its status (done, active, skipped, later, remaining), estimated and actual minutes, the day after it, and earlier days left unfinished. A day moves on only once its required sessions are done or skipped; sessions are done by the user logging workouts in the app. Read only.",
    inputSchema: { type: "object", properties: {} },
    annotations: { readOnlyHint: true, openWorldHint: false }
  },
  {
    name: "get_training_history",
    title: "Get training history",
    description:
      "Logged workouts from Lift, newest first: date, the training day and session they were for, the session category, duration, and each exercise's completed sets (per side for unilateral exercises, with reps in reserve, discomfort and technique notes when logged). Read only: workouts are logged by the user in the app, never by an assistant.",
    inputSchema: {
      type: "object",
      properties: {
        days: { type: "integer", minimum: 1, maximum: 365, description: "How far back, default 28." },
        exercise_id: { type: "string", description: "Only workouts with this exercise, and only its entries." },
        category: { type: "string", enum: SESSION_CATEGORIES, description: "Only sessions of this kind." },
        limit: { type: "integer", minimum: 1, maximum: 100, description: "At most this many workouts, default 30." }
      }
    },
    annotations: { readOnlyHint: true, openWorldHint: false }
  },
  {
    name: "get_assessments",
    title: "Get assessments",
    description:
      "The user's assessments: functional measurements taken outside workouts (knee-to-wall dorsiflexion, single-leg balance time, hip rotation, self-rated stiffness…), grouped by name, each measurement with left, right and/or a single value, the absolute difference between sides and, for units with a true zero when both sides are above zero, the difference as a percentage of the larger side. Also the change since the previous and first measurement. These are numbers only: don't diagnose a condition or call a side abnormal. Read only.",
    inputSchema: { type: "object", properties: { name: { type: "string", maxLength: 80, description: "Only this assessment." } } },
    annotations: { readOnlyHint: true, openWorldHint: false }
  },
  {
    name: "create_assessment",
    title: "Create assessment",
    description: "Record an assessment the user has actually measured and told you: a name (reuse the same name to repeat an assessment), date, unit, and left and right values, a single value, or both. Don't invent measurements. Pass `ref` so a retry doesn't record it twice.",
    inputSchema: { type: "object", properties: { ...ASSESSMENT_FIELDS, ref: { type: "string", maxLength: 100, description: "Idempotency key for this measurement." } }, required: ["name"] },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: "update_assessment",
    title: "Update assessment",
    description: "Correct a recorded assessment (from get_assessments). Only the fields given change; pass null to clear a side or value.",
    inputSchema: { type: "object", properties: { id: { type: "string" }, ...ASSESSMENT_FIELDS }, required: ["id"] },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  }
];

// What a connection needs to have approved before it gets these tools: the
// split tools came with the assistant (`a`) on the token, and these with
// grant 2 (`g`, see GRANT in oauth.js).
const SPLIT_TOOLS = new Set(["get_splits", "get_exercises", "create_exercise", "create_split", "update_split", "save_routine", "get_current_training_day", "get_training_history", "get_assessments", "create_assessment", "update_assessment"]);
export const PROGRAM_TOOLS = new Set(["save_routine", "get_current_training_day", "get_training_history", "get_assessments", "create_assessment", "update_assessment"]);
const UPGRADE = "This connection was approved before Lift could share training history and assessments. Remove the connector and add it again to allow them.";

const rpcError = (code, message) => Object.assign(new Error(message), { rpc: code });
const toolError = (message) => Object.assign(new Error(message), { tool: true });

const clean = (value, max) => String(value ?? "").trim().slice(0, max);
function number(value, max, field) {
  if (value === undefined || value === null || value === "") return undefined;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || n > max) throw toolError(`${field} must be a number from 0 to ${max}.`);
  return Math.round(n * 10) / 10;
}

function readMacros(args, required) {
  const out = {};
  for (const [field, { maximum }] of Object.entries(MACRO_PROPS)) {
    const value = number(args[field], maximum, field);
    if (value === undefined && required.includes(field)) throw toolError(`${field} is required.`);
    if (value !== undefined) out[field] = value;
  }
  return out;
}

function readMicros(micros) {
  if (micros === undefined || micros === null) return undefined;
  if (typeof micros !== "object" || Array.isArray(micros)) throw toolError("micros must be an object.");
  const out = {};
  for (const [key, value] of Object.entries(micros)) {
    const micro = MICRO_FIELDS.find((m) => m.key === key);
    if (!micro) throw toolError(`Unknown micronutrient "${key}". Use: ${MICRO_FIELDS.map((m) => m.key).join(", ")}.`);
    const n = number(value, micro.max, key);
    if (n !== undefined) out[key] = n;
  }
  return out;
}

function readItems(items) {
  if (items === undefined) return undefined;
  if (!Array.isArray(items)) throw toolError("items must be a list.");
  return items.slice(0, 30).map((item) => ({
    name: clean(item?.name, 80),
    ...(item?.amount ? { amount: clean(item.amount, 40) } : {}),
    ...(Number.isFinite(Number(item?.calories)) && item?.calories !== null && item?.calories !== "" ? { calories: Math.max(0, Math.round(Number(item.calories))) } : {})
  })).filter((item) => item.name);
}

function whole(value, min, max, field) {
  if (value === undefined || value === null || value === "") return undefined;
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) throw toolError(`${field} must be a whole number from ${min} to ${max}.`);
  return n;
}

// Ids derived from an assistant's ref, so a retry finds what it made before.
const fromRef = (prefix, ref) => `${prefix}_c${createHash("sha256").update(String(ref)).digest("hex").slice(0, 20)}`;
const text = (value, max) => (value === undefined || value === null ? undefined : clean(value, max) || undefined);
const flag = (value) => (value === true ? true : undefined);
function decimal(value, max, field) {
  if (value === undefined || value === null || value === "") return undefined;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || n > max) throw toolError(`${field} must be a number from 0 to ${max}.`);
  return Math.round(n * 100) / 100;
}
// Drops the keys left undefined, so records only carry what was prescribed.
const compact = (object) => Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined));

function readSideTarget(value, field) {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "object" || Array.isArray(value)) throw toolError(`${field} must be an object.`);
  const repMin = whole(value.rep_min, 1, 100, `${field}.rep_min`);
  const secMin = whole(value.sec_min, 1, 3600, `${field}.sec_min`);
  return compact({
    targetSets: whole(value.sets, 0, 12, `${field}.sets`),
    repMin,
    repMax: repMin !== undefined ? Math.max(repMin, whole(value.rep_max, 1, 100, `${field}.rep_max`) ?? repMin) : whole(value.rep_max, 1, 100, `${field}.rep_max`),
    secMin,
    secMax: secMin !== undefined ? Math.max(secMin, whole(value.sec_max, 1, 3600, `${field}.sec_max`) ?? secMin) : whole(value.sec_max, 1, 3600, `${field}.sec_max`)
  });
}

// One prescription in the format sessions store, its exercise checked. `ctx`
// has the exercises (including this call's new ones), their refs and the
// user's usual rest.
function readPrescription(item, ctx, supersets) {
  if (!item || typeof item !== "object") throw toolError("Each exercise must be an object.");
  const id = item.exercise_ref !== undefined ? ctx.exerciseRefs.get(String(item.exercise_ref)) : String(item.exercise_id || "");
  if (item.exercise_ref !== undefined && !id) throw toolError(`No exercise with ref "${item.exercise_ref}" in new_exercises.`);
  const exercise = ctx.exercises.get(id);
  if (!exercise || exercise.deleted) throw toolError(`No exercise with id "${id}". Use get_exercises, or create_exercise (or new_exercises) for a new one.`);
  const track = trackOf(exercise);
  const strength = track === "strength";
  const repMin = whole(item.rep_min, 1, 100, "rep_min") ?? (strength ? 8 : undefined);
  const repMaxGiven = whole(item.rep_max, 1, 100, "rep_max");
  const secMin = whole(item.sec_min, 1, 3600, "sec_min");
  const secMaxGiven = whole(item.sec_max, 1, 3600, "sec_max");
  const label = item.superset ? clean(item.superset, 4).toUpperCase() : "";
  if (label && !supersets.has(label)) supersets.set(label, uid("ss"));
  const side = item.side === undefined || item.side === "both" ? undefined : item.side;
  if (side !== undefined && !["left", "right"].includes(side)) throw toolError("side must be both, left or right.");
  const startSide = item.start_side;
  if (startSide !== undefined && !["left", "right"].includes(startSide)) throw toolError("start_side must be left or right.");
  const perSide = item.per_side === undefined ? undefined : compact({ left: readSideTarget(item.per_side?.left, "per_side.left"), right: readSideTarget(item.per_side?.right, "per_side.right") });
  const sideSpecific = startSide !== undefined || perSide !== undefined || item.match_load || item.match_reps || item.independent_progression;
  if (sideSpecific && !isUnilateral(exercise)) throw toolError(`${exercise.name} is logged with both sides together. Create it with sides (alternating, sequential or independent) to prescribe per side.`);
  const notes = item.side_notes === undefined ? undefined : compact({ left: text(item.side_notes?.left, 300), right: text(item.side_notes?.right, 300) });
  return compact({
    exerciseId: id,
    targetSets: whole(item.sets, 1, 12, "sets") ?? (track === "cardio" ? 1 : 3),
    repMin,
    repMax: repMin !== undefined ? Math.max(repMin, repMaxGiven ?? Math.max(repMin, 12)) : repMaxGiven,
    restSec: whole(item.rest_sec, 0, 600, "rest_sec") ?? ctx.defaultRest,
    supersetId: label ? supersets.get(label) : undefined,
    secMin,
    secMax: secMin !== undefined ? Math.max(secMin, secMaxGiven ?? secMin) : secMaxGiven,
    meters: decimal(item.meters, 100000, "meters"),
    targetWeight: decimal(item.target_weight, 2000, "target_weight"),
    tempo: text(item.tempo, 12),
    rir: whole(item.rir, 0, 10, "rir"),
    rpe: decimal(item.rpe, 10, "rpe"),
    side,
    startSide,
    matchLoad: flag(item.match_load),
    matchReps: flag(item.match_reps),
    independentProgression: flag(item.independent_progression),
    perSide: perSide && Object.keys(perSide).length ? perSide : undefined,
    sideNotes: notes && Object.keys(notes).length ? notes : undefined,
    instructions: text(item.instructions, 500),
    purpose: text(item.purpose, 200),
    progression: text(item.progression, 300),
    regression: text(item.regression, 300),
    equipmentNote: text(item.equipment_note, 120)
  });
}

function readExerciseList(list, ctx, where = "exercises") {
  if (!Array.isArray(list) || list.length > MAX_DAY_EXERCISES) throw toolError(`${where} must be a list of at most ${MAX_DAY_EXERCISES}.`);
  const seen = new Set();
  const supersets = new Map();
  return list.map((item) => {
    const read = readPrescription(item, ctx, supersets);
    if (seen.has(read.exerciseId)) throw toolError(`${ctx.exercises.get(read.exerciseId).name} is in ${where} twice.`);
    seen.add(read.exerciseId);
    return read;
  });
}

const category = (value, fallback = "strength") => {
  if (value === undefined) return fallback;
  if (!SESSION_CATEGORIES.includes(value)) throw toolError(`category must be one of: ${SESSION_CATEGORIES.join(", ")}.`);
  return value;
};

// A routine id from a ref given in this call or an existing routine's id.
function routineFor(value, ctx) {
  const key = String(value);
  const id = ctx.routineRefs.get(key) || (ctx.routines.has(key) ? key : null);
  if (!id) throw toolError(`No routine "${key}". Give it in routines (with that ref), or use a routine id from get_splits.`);
  return id;
}

// A day's sessions as stored. The first strength session without a routine
// (or the one kept as "main") becomes the main session, whose exercises live
// on the day itself as they always have.
function readSessions(list, ctx, existingIds = new Set()) {
  if (!Array.isArray(list) || list.length > MAX_SESSIONS) throw toolError(`sessions must be a list of at most ${MAX_SESSIONS}.`);
  const read = list.map((session) => {
    if (!session || typeof session !== "object") throw toolError("Each session must be an object.");
    const name = clean(session.name, 60);
    if (!name) throw toolError("Every session needs a name.");
    if (session.id !== undefined && String(session.id) !== MAIN_SESSION && !existingIds.has(String(session.id))) throw toolError(`Session id "${session.id}" isn't one of this day's sessions. Leave it out for a new session.`);
    const shared = session.routine ?? session.routine_id;
    const routineId = shared !== undefined && shared !== null ? routineFor(shared, ctx) : null;
    if (routineId && String(session.id) === MAIN_SESSION) throw toolError(`${name}: a day's main session keeps its own exercises and can't use a routine. Leave its id out, or give it exercises.`);
    return compact({
      id: session.id !== undefined ? String(session.id) : undefined,
      name,
      category: routineId ? undefined : category(session.category),
      required: session.required === false ? false : true,
      minutes: routineId ? undefined : whole(session.minutes, 1, 600, "minutes"),
      description: routineId ? undefined : text(session.description, 200),
      instructions: routineId ? undefined : text(session.instructions, 2000),
      routineId: routineId || undefined,
      exercises: routineId ? undefined : readExerciseList(session.exercises || [], ctx, `${name}'s exercises`)
    });
  });
  const ids = read.map((session) => session.id).filter(Boolean);
  if (new Set(ids).size !== ids.length) throw toolError("A session id can be used once per day.");
  let main = read.find((session) => session.id === MAIN_SESSION) || (ids.includes(MAIN_SESSION) ? null : read.find((session) => !session.id && !session.routineId && session.category === "strength"));
  let dayExercises = [];
  const sessions = read.map((session) => {
    if (session === main) {
      dayExercises = session.exercises || [];
      const { exercises, ...rest } = session;
      return { ...rest, id: MAIN_SESSION };
    }
    return { ...session, id: session.id || uid("ses") };
  });
  return { sessions, exercises: dayExercises };
}

function readDays(days, ctx, existingDays = new Map()) {
  if (!Array.isArray(days) || !days.length || days.length > MAX_DAYS) throw toolError(`days must be a list of 1 to ${MAX_DAYS} days.`);
  return days.map((day) => {
    const name = clean(day?.name, 60);
    if (!name) throw toolError("Every day needs a name.");
    const rest = Boolean(day.rest);
    if (day.sessions !== undefined && day.exercises !== undefined) throw toolError(`${name}: give either sessions or exercises, not both. With sessions, put the gym exercises in a strength session.`);
    const base = { ...(day.id ? { id: String(day.id) } : {}), name, rest };
    if (day.sessions !== undefined) {
      const known = new Set((existingDays.get(String(day.id))?.sessions || []).map((session) => session.id));
      const { sessions, exercises } = readSessions(day.sessions, ctx, known);
      return { ...base, sessions, exercises };
    }
    const had = existingDays.get(String(day.id))?.sessions;
    // A day turned into a rest day keeps only its optional sessions, so it
    // can't hold up the rotation.
    if (rest) return { ...base, exercises: [], ...(Array.isArray(had) ? { sessions: had.filter((session) => session.id !== MAIN_SESSION && session.required === false) } : {}) };
    if (day.exercises !== undefined && Array.isArray(had) && !had.some((session) => session.id === MAIN_SESSION)) throw toolError(`${name} has sessions but no main session, so its exercises would show nowhere. Pass sessions instead.`);
    return day.exercises === undefined ? base : { ...base, exercises: readExerciseList(day.exercises, ctx) };
  });
}

// Routines given in a call, as records. A ref gives a stable id, so a later
// call with the same ref updates the routine; an id updates an existing one.
function readRoutines(list, ctx) {
  if (list === undefined) return [];
  if (!Array.isArray(list) || list.length > MAX_ROUTINES) throw toolError(`routines must be a list of at most ${MAX_ROUTINES}.`);
  // Refs first, so sessions and other routines can point at them.
  const ids = list.map((routine) => {
    if (!routine || typeof routine !== "object") throw toolError("Each routine must be an object.");
    if (routine.id !== undefined) {
      if (!ctx.routines.has(String(routine.id))) throw toolError(`No routine with id "${routine.id}". Use get_splits to find it, or give a ref for a new one.`);
      return String(routine.id);
    }
    if (!routine.ref) throw toolError("Every routine needs a ref (or the id of an existing one).");
    // Refs given with a split belong to that split, so two programs that
    // both call theirs "mobility" don't overwrite each other.
    const id = fromRef("rt", `routine|${ctx.routineScope || ""}|${routine.ref}`);
    if (ctx.routineRefs.has(String(routine.ref))) throw toolError(`Routine ref "${routine.ref}" is used twice.`);
    ctx.routineRefs.set(String(routine.ref), id);
    return id;
  });
  // Updating keeps whatever a call leaves out.
  return list.map((routine, i) => {
    const existing = ctx.routines.get(ids[i]) || {};
    const name = clean(routine.name, 60) || existing.name;
    if (!name) throw toolError("Every routine needs a name.");
    const keep = (field, read) => (routine[field] === undefined ? existing[field] : read());
    return compact({
      ...existing,
      id: ids[i],
      kind: "routine",
      name,
      category: category(routine.category, existing.category || "corrective"),
      minutes: keep("minutes", () => whole(routine.minutes, 1, 600, "minutes")),
      description: keep("description", () => text(routine.description, 200)),
      instructions: keep("instructions", () => text(routine.instructions, 2000)),
      exercises: keep("exercises", () => readExerciseList(routine.exercises, ctx, `${name}'s exercises`)) || [],
      source: ctx.app || undefined,
      deleted: false
    });
  });
}

// An exercise as create_exercise and new_exercises take it.
function readExercise(args) {
  const name = clean(args.name, 80);
  if (!name) throw toolError("name is required.");
  if (!MUSCLES.includes(args.muscle)) throw toolError(`muscle must be one of: ${MUSCLES.join(", ")}.`);
  const equipment = args.equipment ?? "other";
  if (!EQUIPMENT.includes(equipment)) throw toolError(`equipment must be one of: ${EQUIPMENT.join(", ")}.`);
  const track = args.track ?? (args.muscle === "cardio" ? "cardio" : "strength");
  if (!TRACKS.includes(track)) throw toolError(`track must be one of: ${TRACKS.join(", ")}.`);
  if (args.secondary !== undefined && (!Array.isArray(args.secondary) || !args.secondary.every((muscle) => MUSCLES.includes(muscle)))) throw toolError("secondary must be a list of muscles.");
  if (args.category !== undefined && !EXERCISE_CATEGORIES.includes(args.category)) throw toolError(`category must be one of: ${EXERCISE_CATEGORIES.join(", ")}.`);
  if (args.sides !== undefined && !SIDES.includes(args.sides)) throw toolError(`sides must be one of: ${SIDES.join(", ")}.`);
  return compact({ name, muscle: args.muscle, equipment, track, secondary: args.secondary, category: args.category, sides: args.sides, instructions: text(args.instructions, 1000) });
}

// new_exercises as records, reusing an existing exercise of the same name.
function readNewExercises(list, ctx) {
  if (list === undefined) return [];
  if (!Array.isArray(list) || list.length > MAX_NEW_EXERCISES) throw toolError(`new_exercises must be a list of at most ${MAX_NEW_EXERCISES}.`);
  const out = [];
  for (const item of list) {
    if (!item?.ref) throw toolError("Every new exercise needs a ref.");
    if (ctx.exerciseRefs.has(String(item.ref))) throw toolError(`Exercise ref "${item.ref}" is used twice.`);
    const fields = readExercise(item);
    const same = [...ctx.exercises.values()].find((exercise) => !exercise.deleted && exercise.name.toLowerCase() === fields.name.toLowerCase());
    if (same) {
      ctx.exerciseRefs.set(String(item.ref), same.id);
      continue;
    }
    const record = { id: fromRef("x", `exercise|${item.ref}|${fields.name.toLowerCase()}`), kind: "exercise", ...fields, deleted: false };
    ctx.exercises.set(record.id, record);
    ctx.exerciseRefs.set(String(item.ref), record.id);
    out.push(record);
  }
  return out;
}

const publicExercise = (exercise) => compact({ id: exercise.id, name: exercise.name, muscle: exercise.muscle, equipment: exercise.equipment, track: trackOf(exercise), category: exerciseCategory(exercise), sides: sidesOf(exercise), instructions: exercise.instructions || undefined });

// A prescription as tools return it (snake_case, only what was set).
function publicItems(items, exercises) {
  const labels = supersetLabels(items);
  const side = (t) => (t ? compact({ sets: t.targetSets, rep_min: t.repMin, rep_max: t.repMax, sec_min: t.secMin, sec_max: t.secMax }) : undefined);
  return items.map((item, index) =>
    compact({
      exercise_id: item.exerciseId,
      name: exercises.get(item.exerciseId)?.name || "Unknown exercise",
      sets: item.targetSets,
      rep_min: item.repMin ?? undefined,
      rep_max: item.repMax ?? undefined,
      rest_sec: item.restSec,
      superset: labels[index]?.group,
      sec_min: item.secMin,
      sec_max: item.secMax,
      meters: item.meters,
      target_weight: item.targetWeight,
      tempo: item.tempo,
      rir: item.rir,
      rpe: item.rpe,
      side: item.side,
      start_side: item.startSide,
      match_load: item.matchLoad,
      match_reps: item.matchReps,
      independent_progression: item.independentProgression,
      per_side: item.perSide ? compact({ left: side(item.perSide.left), right: side(item.perSide.right) }) : undefined,
      side_notes: item.sideNotes,
      instructions: item.instructions,
      purpose: item.purpose,
      progression: item.progression,
      regression: item.regression,
      equipment_note: item.equipmentNote
    })
  );
}

const publicAssessment = (record) => compact({ id: record.id, name: record.name, date: record.date, unit: record.unit || undefined, left: record.left, right: record.right, value: record.value, notes: record.notes, exercise_id: record.exerciseId, goal: record.goal });

const publicRoutine = (routine, exercises) => compact({ id: routine.id, name: routine.name, category: routine.category, minutes: routine.minutes, description: routine.description, instructions: routine.instructions, exercises: publicItems(routine.exercises || [], exercises) });

function publicSplit(split, exercises, routines = new Map()) {
  return {
    id: split.id,
    name: split.name,
    current: split.current,
    ...(split.source ? { source: split.source } : {}),
    days: split.days.map((day) => ({
      id: day.id,
      name: day.name,
      rest: Boolean(day.rest),
      // The main session's exercises, where single-session clients look.
      exercises: publicItems(day.exercises || [], exercises),
      sessions: daySessions(day, routines).map((session) =>
        compact({
          id: session.id,
          name: session.name,
          category: session.category,
          required: session.required,
          minutes: session.minutes ?? undefined,
          description: session.description || undefined,
          instructions: session.instructions || undefined,
          routine_id: session.routineId || undefined,
          exercises: publicItems(session.exercises || [], exercises)
        })
      )
    }))
  };
}

function readDate(value) {
  if (value === undefined || value === null || value === "") return undefined;
  if (!DATE.test(String(value)) || Number.isNaN(Date.parse(`${value}T12:00:00Z`))) throw toolError("date must be YYYY-MM-DD.");
  return String(value);
}

const publicMeal = (meal) => ({ id: meal.id, date: meal.date, name: meal.name, eaten_at: meal.eatenAt ? new Date(meal.eatenAt).toISOString() : null, calories: meal.calories, protein: meal.protein, carbs: meal.carbs, fat: meal.fat, ...(meal.fiber != null ? { fiber: meal.fiber } : {}), ...(meal.micros && Object.keys(meal.micros).length ? { micros: meal.micros } : {}), items: meal.items || [], source: meal.source });

// `app` is the assistant the connection approved (see tokenPair in oauth.js).
// `grant` is the approval page version the connection agreed to (oauth.js).
export function createMcp({ store, app = null, grant = 1 }) {
  async function data() {
    const [{ meal: meals, bodyweight: bodyweights }, settingsDoc] = await Promise.all([store.listKinds(["meal", "bodyweight"]), store.get("settings")]);
    return { meals, bodyweights, settings: settingsDoc || {}, timeZone: settingsDoc?.timeZone || "UTC" };
  }

  async function dayReport(date, loaded) {
    const { meals, bodyweights, settings } = loaded;
    const list = live(meals).filter((meal) => meal.date === date).sort((a, b) => (a.eatenAt || 0) - (b.eatenAt || 0));
    const totals = dayTotals(list);
    const { targets, maintenance } = energyPlan(meals, bodyweights, settings, date);
    const left = (key) => (targets[key] == null ? null : Math.round(targets[key] - totals[key]));
    return {
      date,
      meals: list.map(publicMeal),
      totals: { calories: Math.round(totals.calories), protein: Math.round(totals.protein), carbs: Math.round(totals.carbs), fat: Math.round(totals.fat), fiber: Math.round(totals.fiber) },
      targets: { goal: targets.goal, calories: targets.calories, protein: targets.protein, carbs: targets.carbs, fat: targets.fat },
      remaining: { calories: left("calories"), protein: left("protein"), carbs: left("carbs"), fat: left("fat") },
      // Only nutrients some meal reported; partial when not every meal did.
      micros: MICROS.filter((micro) => totals.microMeals[micro.key]).map((micro) => ({
        nutrient: micro.key,
        amount: Math.round(totals.micros[micro.key] * 10) / 10,
        unit: micro.unit,
        daily_value: micro.dv,
        percent_dv: micro.dv ? Math.round((totals.micros[micro.key] / micro.dv) * 100) : null,
        kind: micro.kind,
        ...(totals.microMeals[micro.key] < list.length ? { partial: `${totals.microMeals[micro.key]} of ${list.length} meals` } : {})
      })),
      maintenance: { calories: maintenance.calories, confidence: maintenance.confidence }
    };
  }

  async function write(record, now) {
    const current = await store.get(record.id);
    const saved = { ...record, updatedAt: Math.max(now, (current?.updatedAt || 0) + 1) };
    await store.upsert([saved]);
    return saved;
  }

  async function writeAll(records, now) {
    const stamped = await Promise.all(records.map(async (record) => ({ ...record, updatedAt: Math.max(now, ((await store.get(record.id))?.updatedAt || 0) + 1) })));
    await store.upsert(stamped);
  }

  async function splitData() {
    const [{ split: splits, splitDay: days, exercise: exercises, routine: routines }, settings] = await Promise.all([store.listKinds(["split", "splitDay", "exercise", "routine"]), store.get("settings")]);
    return { splits: listSplits(splits, days, settings || {}), defaultRest: settings?.defaultRest ?? 120, exercises: indexExercises(exercises), routines: new Map(live(routines).map((routine) => [routine.id, routine])), settings: settings || {} };
  }

  // What reading a program call needs: exercises (new ones join as they're
  // read), refs, existing routines and the user's usual rest.
  const context = (loaded) => ({ exercises: new Map(loaded.exercises), exerciseRefs: new Map(), routines: loaded.routines, routineRefs: new Map(), defaultRest: loaded.defaultRest, app });

  // A split's days as records. Days of the main split carry no splitId, the
  // same as ones the app wrote before there were several splits.
  const dayRecord = (splitId, day, position, existing) => ({
    ...existing,
    ...day,
    id: day.id || uid("d"),
    kind: "splitDay",
    ...(splitId === MAIN_SPLIT ? {} : { splitId }),
    position,
    exercises: day.exercises || existing?.exercises || [],
    deleted: false
  });

  async function existingMeal(id) {
    const meal = await store.get(String(id || ""));
    if (!meal || meal.kind !== "meal" || meal.deleted) throw toolError("No meal with that id. Use get_day to find it.");
    return meal;
  }

  const tools = {
    async log_meal(args, now) {
      const name = clean(args.name, 120);
      if (!name) throw toolError("name is required.");
      const macros = readMacros(args, ["calories", "protein", "carbs", "fat"]);
      const eatenAt = args.eaten_at ? Date.parse(String(args.eaten_at)) : now;
      if (!Number.isFinite(eatenAt) || eatenAt > now + 86_400_000) throw toolError("eaten_at must be an ISO 8601 time, not in the future.");
      const loaded = await data();
      const date = readDate(args.date) || dateKeyIn(eatenAt, loaded.timeZone);
      const ref = args.ref ? clean(args.ref, 100) : "";
      const id = ref ? `meal_c${createHash("sha256").update(ref).digest("hex").slice(0, 20)}` : uid("meal");
      const micros = readMicros(args.micros) || {};
      const meal = await write({ id, kind: "meal", source: app || "chatgpt", name, ...macros, micros, items: readItems(args.items) || [], date, eatenAt, loggedAt: now, deleted: false }, now);
      loaded.meals = [...loaded.meals.filter((m) => m.id !== id), meal];
      return { logged: publicMeal(meal), day: await dayReport(date, loaded) };
    },
    async update_meal(args, now) {
      const meal = await existingMeal(args.id);
      const change = { ...readMacros(args, []) };
      if (args.name !== undefined) change.name = clean(args.name, 120) || meal.name;
      const items = readItems(args.items);
      if (items) change.items = items;
      const micros = readMicros(args.micros);
      if (micros) change.micros = { ...(meal.micros || {}), ...micros };
      const date = readDate(args.date);
      if (date) change.date = date;
      const saved = await write({ ...meal, ...change }, now);
      const loaded = await data();
      return { updated: publicMeal(saved), day: await dayReport(saved.date, loaded) };
    },
    async delete_meal(args, now) {
      const meal = await existingMeal(args.id);
      await write({ ...meal, deleted: true }, now);
      return { deleted: meal.id, day: await dayReport(meal.date, await data()) };
    },
    async get_day(args, now) {
      const loaded = await data();
      return dayReport(readDate(args.date) || dateKeyIn(now, loaded.timeZone), loaded);
    },
    async get_coaching_context(args, now) {
      const loaded = await loadTrainingData(store);
      const weeks = Math.min(12, Math.max(1, Math.round(Number(args.weeks) || 4)));
      const context = coachingContext({ ...loaded, now, dayOf: (t) => dateKeyIn(t, loaded.timeZone), weeks });
      // The program block (sessions, side-by-side numbers, assessments,
      // discomfort notes) came with grant 2; older connections keep the summary
      // they approved.
      if (grant < 2) delete context.program;
      return context;
    },
    async get_splits() {
      const { splits, exercises, routines } = await splitData();
      const current = splits.find((split) => split.current);
      const { workout: workouts, occurrence: occurrences } = await store.listKinds(["workout", "occurrence"]);
      const next = nextSplitDay(current.days, workouts, occurrences, routines);
      return { current_split_id: current.id, next_day: next?.day.name || null, splits: splits.map((split) => publicSplit(split, exercises, routines)), routines: [...routines.values()].map((routine) => publicRoutine(routine, exercises)) };
    },
    async get_exercises(args) {
      const { exercises } = await splitData();
      const muscle = args.muscle ? String(args.muscle).toLowerCase() : "";
      const search = args.search ? String(args.search).toLowerCase() : "";
      const list = [...exercises.values()]
        .filter((exercise) => !exercise.deleted)
        .filter((exercise) => !muscle || exercise.muscle === muscle || muscleGroup(exercise.muscle) === muscle)
        .filter((exercise) => !search || exercise.name.toLowerCase().includes(search))
        .sort((a, b) => a.name.localeCompare(b.name));
      return { exercises: list.map(publicExercise) };
    },
    async create_exercise(args, now) {
      const fields = readExercise(args);
      const { exercises } = await splitData();
      const same = [...exercises.values()].find((exercise) => !exercise.deleted && exercise.name.toLowerCase() === fields.name.toLowerCase());
      if (same) return { exercise: publicExercise(same), already_existed: true };
      const saved = await write({ id: uid("x"), kind: "exercise", ...fields, deleted: false }, now);
      return { exercise: publicExercise(saved), already_existed: false };
    },
    // Everything is read and checked first, then written in one upsert, so a
    // bad exercise on day 6 leaves nothing half made.
    async create_split(args, now) {
      const name = clean(args.name, 60);
      if (!name) throw toolError("name is required.");
      const loaded = await splitData();
      const ref = args.ref ? clean(args.ref, 100) : "";
      const id = ref ? `split_c${createHash("sha256").update(ref).digest("hex").slice(0, 20)}` : uid("split");
      const again = loaded.splits.find((split) => split.id === id);
      if (again) return { created: publicSplit(again, loaded.exercises, loaded.routines), already_existed: true };
      if (loaded.splits.length >= MAX_SPLITS) throw toolError(`Lift holds up to ${MAX_SPLITS} splits. Ask the user to delete one in the Split tab.`);
      if (args.routines !== undefined && grant < 2) throw toolError(UPGRADE);
      const ctx = { ...context(loaded), routineScope: id };
      const exercises = readNewExercises(args.new_exercises, ctx);
      const routines = readRoutines(args.routines, ctx);
      // A new split's days are all new: ids given are ignored, so a call
      // can never write over an existing record.
      const fresh = Array.isArray(args.days) ? args.days.map(({ id: _id, ...day }) => day) : args.days;
      const days = readDays(fresh, ctx).map((day, position) => dayRecord(id, day, position));
      await writeAll([...exercises, ...routines, { id, kind: "split", name, source: app, createdAt: now, deleted: false }, ...days], now);
      const after = await splitData();
      return {
        created: publicSplit(after.splits.find((split) => split.id === id), after.exercises, after.routines),
        already_existed: false,
        created_exercises: exercises.map((exercise) => publicExercise(exercise)),
        routines: routines.map((routine) => publicRoutine(routine, after.exercises)),
        next_step: "It isn't current yet. The user can open the Split tab in Lift, tap it and choose Make current."
      };
    },
    async save_routine(args, now) {
      const loaded = await splitData();
      const ctx = context(loaded);
      if (args.id === undefined && !args.ref) throw toolError("Give a ref for a new routine, or the id of one to update.");
      const [routine] = readRoutines([args], ctx);
      const existed = loaded.routines.has(routine.id);
      await writeAll([routine], now);
      const after = await splitData();
      const usedBy = after.splits.flatMap((split) => split.days.filter((day) => (day.sessions || []).some((session) => session.routineId === routine.id)).map((day) => ({ split: split.name, day: day.name })));
      return { routine: publicRoutine(after.routines.get(routine.id), after.exercises), updated: existed, used_by: usedBy };
    },
    async update_split(args, now) {
      const loaded = await splitData();
      const split = loaded.splits.find((candidate) => candidate.id === String(args.id || ""));
      if (!split) throw toolError("No split with that id. Use get_splits to find it.");
      const changes = [];
      if (args.name !== undefined) {
        const name = clean(args.name, 60);
        if (!name) throw toolError("name can't be empty.");
        const { days, current, ...record } = split;
        changes.push({ ...record, name, deleted: false });
      }
      if (args.routines !== undefined && grant < 2) throw toolError(UPGRADE);
      const ctx = { ...context(loaded), routineScope: split.id };
      changes.push(...readNewExercises(args.new_exercises, ctx), ...readRoutines(args.routines, ctx));
      if (args.days !== undefined) {
        const existing = new Map(split.days.map((day) => [day.id, day]));
        const days = readDays(args.days, ctx, existing);
        const kept = days.map((day) => day.id).filter(Boolean);
        if (kept.some((id) => !existing.has(id)) || new Set(kept).size !== kept.length) throw toolError("A day's id must be one of this split's days, used once. Leave it out for a new day.");
        changes.push(...days.map((day, position) => dayRecord(split.id, day, position, existing.get(day.id))));
        changes.push(...split.days.filter((day) => !kept.includes(day.id)).map((day) => ({ ...day, deleted: true })));
      }
      if (changes.length) await writeAll(changes, now);
      const after = await splitData();
      return { updated: publicSplit(after.splits.find((candidate) => candidate.id === split.id), after.exercises, after.routines) };
    },
    async get_current_training_day(args, now) {
      const { splits, exercises, routines, settings } = await splitData();
      const current = splits.find((split) => split.current);
      const { workout: workouts, occurrence: occurrences } = await store.listKinds(["workout", "occurrence"]);
      const state = programState({ days: current.days, workouts, occurrences, routines });
      if (!state) return { split: { id: current.id, name: current.name }, day: null, note: "The current split has no days yet." };
      const timeZone = settings.timeZone || "UTC";
      const describe = (occurrence) => ({
        occurrence_id: occurrence.id,
        day: { id: occurrence.day.id, name: occurrence.day.name, position: occurrence.index + 1, of: state.count, rest: Boolean(occurrence.day.rest) },
        started: !occurrence.virtual,
        opened_on: occurrence.openedAt ? dateKeyIn(occurrence.openedAt, timeZone) : null,
        sessions: occurrence.sessions.map((row) =>
          compact({
            id: row.session.id,
            name: row.session.name,
            category: row.session.category,
            required: row.session.required,
            status: row.status,
            estimated_minutes: row.session.minutes ?? undefined,
            actual_minutes: row.minutes ?? undefined,
            exercises: (row.session.exercises || []).map((item) => exercises.get(item.exerciseId)?.name || "Unknown exercise"),
            workout_id: row.workoutId || undefined
          })
        )
      });
      const after = state.days[(state.current.index + 1) % state.count];
      return {
        split: { id: current.id, name: current.name },
        current: describe(state.current),
        then: { id: after.id, name: after.name },
        unfinished: state.unfinished.map(describe),
        how_it_works: "The day moves on once its required sessions are done (a finished workout) or skipped in the app; optional sessions never hold it up. Only the user logs, skips or finishes sessions."
      };
    },
    async get_assessments(args) {
      const records = await store.listKind("assessment");
      const key = args.name ? String(args.name).trim().toLowerCase() : "";
      const groups = assessmentSeries(records).filter((group) => !key || group.key === key.replace(/\s+/g, " "));
      return {
        assessments: groups.map((group) => ({
          name: group.name,
          unit: group.unit,
          measurements: group.points.map((point) =>
            compact({
              id: point.id,
              date: point.date,
              left: point.left ?? undefined,
              right: point.right ?? undefined,
              value: point.value ?? undefined,
              difference: point.asymmetry.difference ?? undefined,
              percent_of_larger_side: point.asymmetry.percent ?? undefined,
              notes: point.notes || undefined,
              exercise_id: point.exerciseId || undefined,
              goal: point.goal || undefined
            })
          ),
          since_previous: group.sinceLast,
          since_first: group.sinceFirst
        })),
        how_to_read: "difference is |left − right|; percent_of_larger_side divides it by the larger side, only for units with a true zero when both sides are above zero. These describe the numbers; they don't say a side is abnormal."
      };
    },
    async create_assessment(args, now) {
      const settings = (await store.get("settings")) || {};
      const date = readDate(args.date) || dateKeyIn(now, settings.timeZone || "UTC");
      const { record, error } = cleanAssessment({ ...args, date, exerciseId: args.exercise_id }, {});
      if (error) throw toolError(error);
      if (record.exerciseId) {
        const { exercises } = await splitData();
        if (!exercises.get(record.exerciseId)) throw toolError(`No exercise with id "${record.exerciseId}". Use get_exercises.`);
      }
      const id = args.ref ? fromRef("as", `assessment|${clean(args.ref, 100)}`) : uid("as");
      const existing = await store.get(id);
      if (existing && !existing.deleted) return { assessment: publicAssessment(existing), already_existed: true };
      // Deleted by the user since: a retry doesn't bring it back.
      if (existing?.deleted) return { already_existed: true, deleted: true, note: "The user deleted this measurement in Lift." };
      const saved = await write({ id, ...record, source: app || "chatgpt", deleted: false }, now);
      return { assessment: publicAssessment(saved), already_existed: false };
    },
    async update_assessment(args, now) {
      const current = await store.get(String(args.id || ""));
      if (!current || current.kind !== "assessment" || current.deleted) throw toolError("No assessment with that id. Use get_assessments to find it.");
      const merged = { ...current };
      for (const field of ["name", "unit", "left", "right", "value", "notes", "goal"]) if (args[field] !== undefined) merged[field] = args[field];
      if (args.exercise_id !== undefined) merged.exerciseId = args.exercise_id;
      if (args.date !== undefined) merged.date = readDate(args.date) || current.date;
      const { record, error } = cleanAssessment(merged);
      if (error) throw toolError(error);
      if (args.exercise_id !== undefined && args.exercise_id !== null && !(await splitData()).exercises.get(record.exerciseId)) throw toolError(`No exercise with id "${args.exercise_id}". Use get_exercises.`);
      const saved = await write({ id: current.id, ...record, source: current.source, deleted: false }, now);
      return { assessment: publicAssessment(saved) };
    },
    async get_training_history(args, now) {
      const { exercises, settings } = await splitData();
      const days = whole(args.days, 1, 365, "days") ?? 28;
      const limit = whole(args.limit, 1, 100, "limit") ?? 30;
      const only = args.exercise_id ? String(args.exercise_id) : null;
      const kind = args.category !== undefined ? category(args.category) : null;
      const timeZone = settings.timeZone || "UTC";
      const list = finished(await store.listKind("workout"))
        .filter((workout) => !workout.rest && workout.startedAt >= now - days * DAY_MS && workout.startedAt <= now)
        .filter((workout) => !kind || (workout.category || "strength") === kind)
        .filter((workout) => !only || (workout.entries || []).some((entry) => entry.exerciseId === only))
        .sort((a, b) => b.startedAt - a.startedAt)
        .slice(0, limit);
      const setOut = (set) => compact({ side: set.side, type: set.type && set.type !== "working" ? set.type : undefined, weight: set.weight ?? undefined, reps: set.reps ?? undefined, seconds: set.seconds ?? undefined, meters: set.meters ?? undefined, incline: set.incline ?? undefined, speed: set.speed ?? undefined, rir: set.rir ?? undefined, discomfort: set.discomfort ?? undefined, note: set.note || undefined });
      return {
        unit: settings.unit === "kg" ? "kg" : "lb",
        workouts: list.map((workout) =>
          compact({
            id: workout.id,
            date: dateKeyIn(workout.startedAt, timeZone),
            name: workout.name,
            split_day_id: workout.splitDayId || undefined,
            session_id: workout.splitDayId ? workout.sessionId || MAIN_SESSION : undefined,
            category: workout.category || "strength",
            minutes: Math.round((workout.finishedAt - workout.startedAt) / 60000),
            notes: workout.notes || undefined,
            exercises: (workout.entries || [])
              .filter((entry) => !only || entry.exerciseId === only)
              .map((entry) => {
                const exercise = exercises.get(entry.exerciseId);
                const sets = (entry.sets || []).filter((set) => set.done);
                return sets.length ? compact({ exercise_id: entry.exerciseId, name: exercise?.name || "Unknown exercise", track: trackOf(exercise), category: exerciseCategory(exercise), notes: entry.notes || undefined, sets: sets.map(setOut) }) : null;
              })
              .filter(Boolean)
          })
        )
      };
    }
  };

  async function call(message, now) {
    const { method, params = {} } = message;
    if (method === "initialize") {
      const requested = String(params.protocolVersion || "");
      return {
        protocolVersion: PROTOCOL_VERSIONS.includes(requested) ? requested : PROTOCOL_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "lift", title: "Lift", version: "1.0.0" },
        instructions:
          "Lift is the user's workout and nutrition tracker. Log meals only after the user confirms they ate them. Use get_day before suggesting food and get_coaching_context for training or diet advice. Terms: a split (program) is a rotation of training days, not tied to weekdays; a training day holds one or more sessions (gym, home correctives, cardio…), each required or optional; a session prescribes exercises; a workout is what the user logs in the app when they do a session; an assessment is a measurement taken outside workouts. To build a program, read get_splits and get_exercises first, then create_split with every day, session, routine and new exercise in one call; the user makes it current themselves in the app. You can read workouts (get_training_history) and where the user is (get_current_training_day) but never log, complete or skip them."
      };
    }
    if (method === "ping") return {};
    if (method === "tools/list") return { tools: TOOLS.filter((tool) => (app || !SPLIT_TOOLS.has(tool.name)) && (grant >= 2 || !PROGRAM_TOOLS.has(tool.name))) };
    if (method === "tools/call") {
      const tool = tools[params.name];
      if (!tool) throw rpcError(-32602, `Unknown tool: ${params.name}`);
      if (SPLIT_TOOLS.has(params.name) && !app) return { content: [{ type: "text", text: "This connection was approved before Lift had split tools. Remove the connector and add it again to allow them." }], isError: true };
      if (PROGRAM_TOOLS.has(params.name) && grant < 2) return { content: [{ type: "text", text: UPGRADE }], isError: true };
      try {
        const result = await tool(params.arguments || {}, now);
        return { content: [{ type: "text", text: JSON.stringify(result) }], structuredContent: result, isError: false };
      } catch (error) {
        if (!error.tool) throw error;
        return { content: [{ type: "text", text: error.message }], isError: true };
      }
    }
    throw rpcError(-32601, `Method not found: ${method}`);
  }

  // One JSON-RPC message (or a batch). Notifications get no reply.
  async function handle(body, now = Date.now()) {
    const messages = Array.isArray(body) ? body : [body];
    const replies = [];
    for (const message of messages) {
      if (!message || message.jsonrpc !== "2.0" || typeof message.method !== "string") {
        replies.push({ jsonrpc: "2.0", id: message?.id ?? null, error: { code: -32600, message: "Invalid request." } });
        continue;
      }
      if (message.id === undefined || message.id === null) continue;
      try {
        replies.push({ jsonrpc: "2.0", id: message.id, result: await call(message, now) });
      } catch (error) {
        replies.push({ jsonrpc: "2.0", id: message.id, error: { code: error.rpc || -32603, message: error.rpc ? error.message : "Something went wrong." } });
      }
    }
    if (!replies.length) return null;
    return Array.isArray(body) ? replies : replies[0];
  }

  return { handle, tools };
}
