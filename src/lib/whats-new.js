// What's new in Lift, in plain words for the person using it: what they can
// now do, not how it was built. Newest first. Add a release whenever an
// update changes something people can see or do (AGENTS.md says when), with a
// new `id` (the release date, YYYY-MM-DD; one per day at most) and items that
// each start with what you can do.
//
// The sheet opens once per device after an update with a newer release than
// the one last seen there; Settings → What's new lists them all.

export const RELEASES = [
  {
    id: "2026-12-13",
    title: "Short on time, and help for stuck lifts",
    items: [
      {
        title: "Short on time?",
        body: "Tap the timer next to Start on Today and pick 20, 30 or 45 minutes. Lift keeps your big lifts, trims the rest and shows you what's left out before you begin. It still counts as doing the session, and you can add exercises back as you go."
      },
      {
        title: "Try something different on a stuck lift",
        body: "When a lift hasn't beaten its best in a few sessions, its card offers changes for today: go lighter, switch reps, or do one heavy set then lighter ones. Pick one and the numbers fill in for you. Your split only changes if you say so at the end."
      }
    ]
  },
  {
    id: "2026-12-12",
    title: "A livelier workout screen",
    items: [
      {
        title: "Focus mode with more energy",
        body: "The workout screen now shows a big timer and a ring that fills as you log sets. Checking a set pops, finishing an exercise tells you what's next, and the Next button lights up when you're ready to move on."
      }
    ]
  },
  {
    id: "2026-12-10",
    title: "Training programs, side-by-side tracking and assessments",
    items: [
      {
        title: "Several sessions in one training day",
        body: "A day can now hold more than one session, like a gym workout and a short home routine. Today lists each one with whether it's done, skipped or still to do. The day moves on once its required sessions are done; optional ones never hold you up."
      },
      {
        title: "Skip, do later or finish the day",
        body: "Tap the ⋯ next to a session to skip it or put it off. Finish day moves on without the rest, and days you left with sessions to do show under Unfinished, so you can still log them without losing your place."
      },
      {
        title: "Build programs in the Split tab",
        body: "Open a day to add, reorder, duplicate or delete sessions, set each one's kind, time and instructions, and move exercises between them. Make a session a shared routine to use the same list on several days and edit it once. Preview shows the whole program and the time it takes each week."
      },
      {
        title: "Left and right, logged separately",
        body: "Set an exercise to one side at a time and each set gets a left and a right row, with last time's numbers for that side. No more Left and Right copies of the same exercise. A plan can say which side starts, keep the load the same on both, or train one side only."
      },
      {
        title: "Holds, carries and mobility work",
        body: "Log timed holds per side, carries by distance with a load, and drills you just check off. Instructions, targets and cues from your plan show on the exercise while you train, and each set can note how hard it was, any discomfort and how it felt."
      },
      {
        title: "Corrective work counted on its own",
        body: "Mark exercises and sessions as corrective, mobility, balance or recovery. They stay out of your weekly sets per muscle, strength trends and session badges, so a home routine doesn't count as a second gym workout."
      },
      {
        title: "Assessments",
        body: "Progress → Assessments records measurements like ankle range, single-leg balance time or hip rotation, for each side. Repeat them to see a chart and the change since last time; differences between sides are shown as plain numbers."
      },
      {
        title: "More your assistant can do",
        body: "Claude and ChatGPT can now build a whole program with several sessions a day, see where you are in it and your past workouts, and record assessments you measured. They still can't log or finish a workout for you. To allow this, remove the Lift connector in your assistant's settings and add it again."
      }
    ]
  }
];

export const latestRelease = RELEASES[0];

// Releases newer than the one last seen, newest first.
export const unseenReleases = (seenId) => (seenId ? RELEASES.filter((release) => release.id > seenId) : RELEASES.slice(0, 1));
