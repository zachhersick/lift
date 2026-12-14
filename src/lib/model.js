// Lift's pure logic, shared by the app, the server and the tests: no browser
// APIs, so it runs under node --test. Each area lives in its own module under
// ./model/; this file is the public index, so import from "model.js" (UI:
// "@/lib/model") rather than from a module directly. A helper a module shares
// with a sibling but nobody else stays out of this list.
//
//   core       ids, records, splits, tracking types, history, PRs,
//              progression, dates, new sets and workouts, sync merging
//   program    sessions per day, shared routines, training-day occurrences
//              and the rotation, program summary
//   plates     plate math, loadable weights, warm-up sets
//   workout    supersets, focus steps, split vs. what you actually did
//   volume     muscles and groups, weekly sets, streaks, rings, bodyweight average
//   adapt      a workout trimmed to the time you have, changes for a stuck lift
//   nutrition  macros, micronutrients, intake, weight trend, maintenance, targets
//   coach      strength momentum, the coaching context, insights() cards
//   assessments  functional measurements: series, side-to-side differences
//   analyzer   analyzeSplit() and applySplitEdit()
//   social     units, Pro features, badges, profile summary, leaderboard, names

export {
  uid,
  live,
  orderedDays,
  MAIN_SPLIT,
  MAIN_SPLIT_NAME,
  splitIdOf,
  listSplits,
  findCurrentSplit,
  fromAssistant,
  finished,
  byNewest,
  byOldest,
  isWorking,
  exerciseInUse,
  workingSets,
  entrySetCount,
  entrySide,
  TRACKS,
  FIELDS,
  trackOf,
  EXERCISE_CATEGORIES,
  exerciseCategory,
  countsForVolume,
  SIDES,
  sidesOf,
  isUnilateral,
  sideRows,
  isComplete,
  setSeconds,
  setDistance,
  e1rm,
  setVolume,
  entryVolume,
  workoutVolume,
  workoutSetCount,
  previousEntry,
  exerciseHistory,
  personalRecords,
  isPersonalRecord,
  suggestion,
  placeholderFor,
  stalledSince,
  trend,
  startOfWeek,
  newSet,
  newEntry,
  workoutFromDay,
  newer,
  keepIfSame,
  dateKey,
  fromDateKey
} from "./model/core.js";
export {
  MAIN_SESSION,
  SESSION_CATEGORIES,
  SESSION_LABELS,
  STRENGTH_CATEGORIES,
  countsForStrength,
  daySessions,
  storedSessions,
  strengthItems,
  hashText,
  occurrenceId,
  programState,
  nextSplitDay,
  lastDoneAt,
  sessionWorkoutName,
  workoutFromSession,
  copySessions,
  occurrencePlan,
  programSummary
} from "./model/program.js";
export {
  PLATES,
  BARS,
  plateBreakdown,
  barFor,
  roundLoadable,
  warmupSets
} from "./model/plates.js";
export {
  supersetLabels,
  workoutSteps,
  stepProgress,
  restsAfter,
  nextInSuperset,
  splitDiff
} from "./model/workout.js";
export {
  muscleSets,
  dailyVolume,
  weekStreak,
  bodyweightId,
  movingAverage,
  defaultWeeklyGoal,
  weekSummary,
  cardioSeconds,
  previousSession,
  MUSCLE_GROUP,
  muscleGroup,
  secondaryGroups,
  indirectMuscles,
  inferredSecondary,
  MAIN_MUSCLES,
  VOLUME_RANGE,
  splitWeeklySets
} from "./model/volume.js";
export {
  SHORT_MINUTES,
  STALL_SESSIONS,
  estimateMinutes,
  timeScale,
  shortenWorkout,
  shortOptions,
  unstickOptions,
  applyUnstick
} from "./model/adapt.js";
export {
  MACROS,
  GOALS,
  shiftDateKey,
  dateKeyIn,
  MICROS,
  MICRO_KEYS,
  mealMicro,
  dayTotals,
  microAverages,
  dailyIntake,
  trendWeights,
  weightSlope,
  weightRate,
  RATE_BANDS,
  rateStatus,
  estimateMaintenance,
  nutritionTargets,
  energyPlan
} from "./model/nutrition.js";
export {
  liftProgress,
  REVIEW_MIN_LIFTS,
  liftsThisWeek,
  coachingContext,
  programContext,
  insights
} from "./model/coach.js";
export {
  ASSESSMENT_UNITS,
  assessmentKey,
  asymmetry,
  assessmentSeries,
  cleanAssessment
} from "./model/assessments.js";
export {
  analyzeSplit,
  applySplitEdit
} from "./model/analyzer.js";
export {
  convertWeight,
  PRO_FEATURES,
  BADGES,
  badges,
  liftKey,
  profileSummary,
  shareFilter,
  compareLifts,
  leaderboard,
  USERNAME,
  cleanUsername,
  usernameProblem,
  nameProblem
} from "./model/social.js";
