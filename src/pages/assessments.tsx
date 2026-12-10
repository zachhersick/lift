// Assessments: measurements taken outside workouts to follow functional
// progress, such as ankle dorsiflexion, single-leg balance time or hip
// rotation, with left and right sides compared and repeats charted. The page
// only describes the numbers; it never says a side is abnormal.
import { Plus, Ruler, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { LineChart } from "@/components/chart";
import { Card, Chip, Empty, FadeIn, Page, Row, Section, Sheet, SheetAction, TopBar } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { ask } from "@/lib/dialogs";
import { ASSESSMENT_UNITS, cleanAssessment, dateKey, fromDateKey, uid } from "@/lib/model.js";
import { notify } from "@/lib/notify";
import { assessments, remove, save } from "@/lib/store.js";
import * as format from "@/lib/format.js";
import { useValue } from "@/lib/use-signal";

const UNIT_LABEL: Record<string, string> = { cm: "cm", in: "in", deg: "°", s: "s", reps: "reps", kg: "kg", lb: "lb", count: "count", score: "score", "%": "%" };
const show = (n: number | null, unit: string) => (n === null || n === undefined ? "—" : unit === "score" ? `${format.weight(n)}/10` : `${format.weight(n)}${unit === "deg" ? "°" : unit ? ` ${UNIT_LABEL[unit] || unit}` : ""}`);

// The short line in the list: "L 9 · R 11 cm, 2 apart (18%)".
function shortText(point: any, unit: string) {
  const bare = (n: number) => format.weight(n);
  const sides = point.left !== null && point.right !== null ? `L ${bare(point.left)} · R ${show(point.right, unit)}` : point.left !== null ? `L ${show(point.left, unit)}` : point.right !== null ? `R ${show(point.right, unit)}` : "";
  const value = point.value !== null ? show(point.value, unit) : "";
  const a = point.asymmetry;
  const apart = a?.difference !== null && a?.difference !== undefined ? `, ${bare(a.difference)} apart${a.percent !== null ? ` (${a.percent}%)` : ""}` : "";
  return [sides + apart, value].filter(Boolean).join(" · ");
}

export function AssessmentsPage() {
  const groups = useValue(assessments) as any[];
  const [editing, setEditing] = useState<any>(null);
  const [open, setOpen] = useState<string | null>(null);
  const shown = groups.find((group) => group.key === open) || null;

  return (
    <Page>
      <TopBar backLabel="Progress" backTo="progress" subtitle={groups.length ? format.plural(groups.length, "assessment") : undefined} title="Assessments" />
      <p className="px-1 text-[14px] text-muted-foreground">
        Measure the same things now and then, such as ankle range, single-leg balance time or hip rotation, to see how they change. Left and right are compared by their difference and, where it makes sense, as a percentage of the larger side. These are numbers to follow, not a diagnosis.
      </p>
      <Button onClick={() => setEditing({ date: dateKey() })}>
        <Plus className="size-4" strokeWidth={1.75} /> Add measurement
      </Button>
      {!groups.length ? (
        <Empty icon={Ruler} title="No assessments yet">
          Add one here, or ask Claude or ChatGPT to record one you measured.
        </Empty>
      ) : (
        <FadeIn>
          <Card className="divide-y divide-border">
            {groups.map((group) => (
              <Row chevron key={group.key} onClick={() => setOpen(group.key)} subtitle={shortText(group.latest, group.unit)} title={group.name} value={format.shortDate(fromDateKey(group.latest.date))} />
            ))}
          </Card>
        </FadeIn>
      )}

      <Sheet onClose={() => setOpen(null)} open={Boolean(shown)} tall title={shown?.name || ""}>
        {shown ? <AssessmentDetail group={shown} onAdd={() => setEditing({ name: shown.name, unit: shown.unit, date: dateKey() })} onEdit={(point: any) => setEditing({ ...point, name: shown.name })} /> : null}
      </Sheet>
      <AssessmentSheet initial={editing} names={groups.map((group) => group.name)} onClose={() => setEditing(null)} />
    </Page>
  );
}

function AssessmentDetail({ group, onAdd, onEdit }: { group: any; onAdd: () => void; onEdit: (point: any) => void }) {
  const sided = group.points.some((p: any) => p.left !== null || p.right !== null);
  const at = (p: any) => fromDateKey(p.date);
  const left = group.points.filter((p: any) => p.left !== null).map((p: any) => ({ x: at(p), y: p.left, note: "Left" }));
  const right = group.points.filter((p: any) => p.right !== null).map((p: any) => ({ x: at(p), y: p.right, note: "Right" }));
  const single = group.points.filter((p: any) => p.value !== null).map((p: any) => ({ x: at(p), y: p.value }));
  const change = group.sinceFirst;
  return (
    <>
      {group.points.length > 1 ? (
        <Card className="p-3">
          {sided ? (
            <LineChart caption={left.length && right.length ? "Left, with right in the lighter line" : left.length ? "Left" : "Right"} decimals={1} height={170} points={left.length ? left : right} secondary={left.length ? right : []} unit={group.unit === "deg" ? "°" : group.unit} />
          ) : null}
          {single.length > 1 || (!sided && single.length) ? <LineChart caption={sided ? "Single value" : "Latest"} decimals={1} height={170} points={single} unit={group.unit === "deg" ? "°" : group.unit} /> : null}
        </Card>
      ) : (
        <p className="px-1 text-[14px] text-muted-foreground">Measure it again to see a trend.</p>
      )}
      {change ? (
        <p className="px-1 text-[14px] text-muted-foreground">
          Since {format.shortDate(fromDateKey(change.from))}:{" "}
          {[change.left !== null ? `left ${change.left >= 0 ? "+" : ""}${format.weight(change.left)}` : "", change.right !== null ? `right ${change.right >= 0 ? "+" : ""}${format.weight(change.right)}` : "", change.value !== null ? `${change.value >= 0 ? "+" : ""}${format.weight(change.value)}` : ""].filter(Boolean).join(", ")}
        </p>
      ) : null}
      <Section footer="Apart is the difference between the sides. The percentage is that difference divided by the larger side, shown only for measurements with a true zero (not scores or percentages) when both sides are above zero." title="Measurements">
        <Card className="divide-y divide-border">
          {[...group.points].reverse().map((point: any) => (
            <Row chevron key={point.id} onClick={() => onEdit(point)} subtitle={[shortText(point, group.unit), point.notes].filter(Boolean).join(" · ")} title={format.date(fromDateKey(point.date), { weekday: "short", month: "short", day: "numeric", year: "numeric" } as any)} />
          ))}
        </Card>
      </Section>
      <Button onClick={onAdd} variant="tinted">
        <Plus className="size-4" strokeWidth={1.75} /> Measure again
      </Button>
    </>
  );
}

const field = "h-12 w-full bg-transparent px-4 text-[15px] outline-none";

// Add or correct one measurement. `initial.id` means editing.
function AssessmentSheet({ initial, names, onClose }: { initial: any; names: string[]; onClose: () => void }) {
  const [draft, setDraft] = useState<any>({});
  useEffect(() => {
    if (initial) setDraft({ name: "", unit: "cm", left: "", right: "", value: "", notes: "", ...initial, ...Object.fromEntries(["left", "right", "value"].map((k) => [k, initial[k] ?? ""])) });
  }, [initial]);
  const put = (patch: any) => setDraft({ ...draft, ...patch });
  const submit = async () => {
    const { record, error } = cleanAssessment(draft);
    if (error) return notify(error.replace(/^./, (c) => c.toUpperCase()), { status: "error" });
    await save({ id: initial?.id || uid("as"), ...record, deleted: false });
    notify(initial?.id ? "Measurement updated" : "Measurement added");
    onClose();
  };
  const del = async () => {
    if (!(await ask({ title: "Delete this measurement?", message: "It's removed from this assessment's history.", confirm: "Delete", danger: true }))) return;
    await remove(initial.id);
    onClose();
  };
  return (
    <Sheet left={<SheetAction onClick={onClose}>Cancel</SheetAction>} onClose={onClose} open={Boolean(initial)} right={<SheetAction bold onClick={submit}>Save</SheetAction>} tall title={initial?.id ? "Edit measurement" : "New measurement"}>
      <Card className="flex flex-col divide-y divide-border">
        <input aria-label="Assessment name" className={field} list="assessment-names" maxLength={80} onChange={(e) => put({ name: e.currentTarget.value })} placeholder="Knee-to-wall, single-leg balance…" value={draft.name || ""} />
        <datalist id="assessment-names">
          {names.map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
        <input aria-label="Date" className={field} onChange={(e) => put({ date: e.currentTarget.value })} type="date" value={draft.date || ""} />
      </Card>
      <Section title="Unit">
        <div className="flex flex-wrap gap-2">
          {ASSESSMENT_UNITS.map((unit: string) => (
            <Chip key={unit} on={draft.unit === unit} onClick={() => put({ unit })}>
              {unit === "deg" ? "degrees" : unit === "s" ? "seconds" : unit}
            </Chip>
          ))}
        </div>
      </Section>
      <Section footer="Fill in both sides, a single value, or both." title="Values">
        <Card className="divide-y divide-border">
          {[
            ["left", "Left"],
            ["right", "Right"],
            ["value", "Single value"]
          ].map(([key, label]) => (
            <Row key={key} title={label}>
              <input aria-label={label} className="w-28 bg-transparent text-right text-[15px] tabular text-muted-foreground outline-none" inputMode="decimal" onChange={(e) => put({ [key]: e.currentTarget.value.replace(",", ".") })} placeholder="—" type="text" value={draft[key] ?? ""} />
            </Row>
          ))}
        </Card>
      </Section>
      <Card>
        <textarea aria-label="Notes" className="min-h-20 w-full resize-none bg-transparent px-4 py-3 text-[15px] outline-none" maxLength={1000} onChange={(e) => put({ notes: e.currentTarget.value })} placeholder="How it was measured, how it felt" value={draft.notes || ""} />
      </Card>
      {initial?.id ? (
        <Button onClick={del} variant="destructive">
          <Trash2 className="size-4" /> Delete measurement
        </Button>
      ) : null}
    </Sheet>
  );
}
