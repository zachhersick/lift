// Every Lift update that changed what you can do, newest first.
import { useEffect } from "react";
import { Page, TopBar } from "@/components/kit";
import { markSeen, ReleaseNotes } from "@/components/whats-new";
import { RELEASES } from "@/lib/whats-new.js";

export function WhatsNewPage() {
  useEffect(() => markSeen(), []);
  return (
    <Page>
      <TopBar backLabel="Settings" backTo="settings" title="What's new" />
      {RELEASES.map((release: any) => (
        <ReleaseNotes key={release.id} release={release} />
      ))}
    </Page>
  );
}
