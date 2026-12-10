// Assessments: measurements taken outside workouts to follow functional
// progress (ankle dorsiflexion, single-leg balance time, hip rotation,
// self-rated stiffness…), each with a left and right side, a single value, or
// both. One record per measurement: { id, kind: "assessment", name, date,
// unit, left, right, value, notes, exerciseId, goal }. Repeats of the same
// assessment are grouped by name.
//
// The numbers are only described: absolute and percentage differences between
// sides and change over time. Nothing here diagnoses a condition, calls a side
// abnormal or reads an asymmetry as a problem.

import { live } from "./core.js";

export const ASSESSMENT_UNITS = ["cm", "in", "deg", "s", "reps", "kg", "lb", "count", "score", "%"];
// Units with a true zero, where "x% different" means something. Scores
// (0–10 stiffness, discomfort) and percentages don't get a percentage
// difference.
const RATIO_UNITS = new Set(["cm", "in", "deg", "s", "reps", "kg", "lb", "count"]);

export const assessmentKey = (name) => String(name || "").trim().toLowerCase().replace(/\s+/g, " ");

const num = (value) => (value === null || value === undefined || value === "" || !Number.isFinite(Number(value)) ? null : Number(value));
const round = (n, places = 1) => Math.round(n * 10 ** places) / 10 ** places;

// The difference between sides. `percent` is the absolute difference as a
// share of the larger side (the denominator, stated as `denominator`), given
// only for ratio units when both sides are above zero; otherwise null with
// the reason. `higher` says which number is larger, nothing more.
export function asymmetry(left, right, unit = "") {
  const l = num(left);
  const r = num(right);
  if (l === null || r === null) return { difference: null, percent: null, higher: null, denominator: null, reason: "Needs both sides." };
  const difference = round(Math.abs(l - r), 2);
  const higher = l === r ? "equal" : l > r ? "left" : "right";
  if (!RATIO_UNITS.has(unit)) return { difference, percent: null, higher, denominator: null, reason: unit ? `No percentage for ${unit === "%" ? "percentages" : `${unit} values`}.` : "No percentage without a unit." };
  if (l <= 0 || r <= 0) return { difference, percent: null, higher, denominator: null, reason: "No percentage when a side is zero or below." };
  return { difference, percent: round((difference / Math.max(l, r)) * 100), higher, denominator: "the larger side", reason: null };
}

// Every assessment by name, measurements oldest first, with the latest one,
// the change since the previous and since the first.
export function assessmentSeries(records = []) {
  const groups = new Map();
  for (const record of live(records)) {
    if (record.kind && record.kind !== "assessment") continue;
    const key = assessmentKey(record.name);
    if (!key) continue;
    const group = groups.get(key) || { key, name: record.name, unit: record.unit || "", points: [] };
    group.points.push({
      id: record.id,
      date: record.date,
      left: num(record.left),
      right: num(record.right),
      value: num(record.value),
      notes: record.notes || "",
      exerciseId: record.exerciseId || null,
      goal: record.goal || "",
      unit: record.unit || group.unit,
      updatedAt: record.updatedAt || 0,
      asymmetry: asymmetry(record.left, record.right, record.unit || group.unit)
    });
    groups.set(key, group);
  }
  // Only between measurements in the same unit: cm against inches says nothing.
  const change = (a, b) => {
    if (!a || !b || a === b || (a.unit || "") !== (b.unit || "")) return null;
    const delta = (field) => (a[field] !== null && b[field] !== null ? round(b[field] - a[field], 2) : null);
    return { left: delta("left"), right: delta("right"), value: delta("value"), from: a.date, to: b.date };
  };
  return [...groups.values()]
    .map((group) => {
      // Same-day measurements in the order they were entered.
      const points = group.points.sort((a, b) => String(a.date).localeCompare(String(b.date)) || a.updatedAt - b.updatedAt || String(a.id).localeCompare(String(b.id)));
      const latest = points.at(-1);
      return { ...group, name: latest.name || group.name, unit: latest.unit, points, latest, sinceLast: change(points.at(-2), latest), sinceFirst: change(points[0], latest) };
    })
    .sort((a, b) => String(b.latest.date).localeCompare(String(a.latest.date)) || a.name.localeCompare(b.name));
}

// Assessment input, checked. Returns { record } or { error }. Shared by the
// app's sheet and the connector so both store the same format.
export function cleanAssessment(input = {}, { today = null } = {}) {
  const name = String(input.name ?? "").trim().slice(0, 80);
  if (!name) return { error: "name is required." };
  const date = String(input.date ?? today ?? "");
  const [y, m, d] = date.split("-").map(Number);
  const real = new Date(Date.UTC(y, m - 1, d));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || real.getUTCFullYear() !== y || real.getUTCMonth() !== m - 1 || real.getUTCDate() !== d) return { error: "date must be a real date, YYYY-MM-DD." };
  const unit = input.unit ?? "";
  if (unit && !ASSESSMENT_UNITS.includes(unit)) return { error: `unit must be one of: ${ASSESSMENT_UNITS.join(", ")}.` };
  const values = {};
  for (const field of ["left", "right", "value"]) {
    const raw = typeof input[field] === "string" ? input[field].trim() : input[field];
    if (raw === undefined || raw === null || raw === "") continue;
    // A plain decimal only: no blanks, booleans or hex.
    if (!(typeof raw === "number" || (typeof raw === "string" && /^-?\d+(\.\d+)?$/.test(raw)))) return { error: `${field} must be a number.` };
    const n = Number(raw);
    if (!Number.isFinite(n) || Math.abs(n) > 100000) return { error: `${field} must be a number.` };
    values[field] = round(n, 2);
  }
  if (!Object.keys(values).length) return { error: "Give left and right, a single value, or both." };
  const text = (value, max) => (value === undefined || value === null ? undefined : String(value).trim().slice(0, max) || undefined);
  return {
    record: Object.fromEntries(
      Object.entries({ kind: "assessment", name, date, unit, ...values, notes: text(input.notes, 1000), exerciseId: text(input.exerciseId, 100), goal: text(input.goal, 200) }).filter(([, v]) => v !== undefined)
    )
  };
}
