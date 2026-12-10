// What's new: a sheet that opens once after an update with something new
// (per device), and the list of every release, from src/lib/whats-new.js.
import { useEffect, useState } from "react";
import { Card, Section, Sheet, SheetAction } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { databaseName } from "@/lib/account.js";
import { go } from "@/lib/router.js";
import { workoutsAll } from "@/lib/store.js";
import { latestRelease, unseenReleases } from "@/lib/whats-new.js";
import * as format from "@/lib/format.js";
import { fromDateKey } from "@/lib/model.js";

// Remembered on the device, per account. Not in synced settings: a fresh
// device writing settings before its first sync could overwrite them.
const key = () => `lift:seen-release:${databaseName()}`;
function lastSeen(): string | null {
  try {
    return localStorage.getItem(key());
  } catch {
    return null;
  }
}
export function markSeen() {
  try {
    localStorage.setItem(key(), latestRelease.id);
  } catch {}
}

export function ReleaseNotes({ release }: { release: any }) {
  return (
    <Section title={`${release.title} · ${format.shortDate(fromDateKey(release.id))}`}>
      <Card className="divide-y divide-border">
        {release.items.map((item: any) => (
          <div className="flex flex-col gap-1 px-4 py-3" key={item.title}>
            <h3 className="text-[15px] font-medium">{item.title}</h3>
            <p className="text-[14px] leading-snug text-muted-foreground">{item.body}</p>
          </div>
        ))}
      </Card>
    </Section>
  );
}

// Opens by itself when this device hasn't seen the latest release. Someone
// new with nothing logged yet starts with it marked seen: it's all new to them.
export function WhatsNewHost() {
  const [releases, setReleases] = useState<any[]>([]);
  useEffect(() => {
    const seen = lastSeen();
    if (seen === latestRelease.id) return;
    if (seen === null && !workoutsAll.value.length) return markSeen();
    setReleases(unseenReleases(seen));
  }, []);
  const close = () => {
    markSeen();
    setReleases([]);
  };
  return (
    <Sheet left={<SheetAction onClick={() => { close(); go("whats-new"); }}>See all</SheetAction>} onClose={close} open={releases.length > 0} right={<SheetAction bold onClick={close}>Done</SheetAction>} tall title="What's new">
      {releases.map((release) => (
        <ReleaseNotes key={release.id} release={release} />
      ))}
      <Button onClick={close}>Got it</Button>
    </Sheet>
  );
}
