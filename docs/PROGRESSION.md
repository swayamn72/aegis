# Progression proposal (not built)

The redesign shows only real data. The mockups also show a streak badge, a weekly
milestone with a reward and unlockable rewards. Those need stored state that Aegis
does not have yet. This is the proposal for when the owner approves it.

## Principles

- Reward practice and learning, never time in the app or money spent.
- No loss pressure: missing a day never resets anything visible as a failure.
- No random or paid rewards. Nothing can be bought, traded or cashed out.
- Everything is optional and can be hidden in settings.

## 1. Weekly goal (partly exists)

Today: the training plan stores planned and completed activities per week.
Add: a goal the player picks (for example "3 practice days" or "2 coaching
sessions"), stored per week with the training record. Progress comes from
completed activities, confirmed coaching units and finished homework.

## 2. Practice streak, in weeks

Count consecutive weeks in which the weekly goal was met, not days. Rest days
never break it, and one "pause week" per month keeps it intact when life gets in
the way. Shown as "4-week streak", never as a countdown.

## 3. Milestones

Fixed, earned once, each with a short Aegi line:
first coaching session completed, first homework finished, first full week,
4-week streak, first review received as a coach, first pack completed.
Stored as `(account_id, milestone, earned_at)`. No points.

## 4. Aegi cosmetics

Milestones unlock cosmetic Aegi accessories (crown already exists, sleeping cap,
headset, cape). Cosmetic only, earned only. Needs new art for each accessory.

## Data and cost

One small table per feature, written when an activity or order unit is confirmed.
Cheap to compute; no background jobs. Signed-out players keep progress in the
browser record that already syncs to the account on sign-in.

## Decisions for the owner

1. Weekly goal types to offer.
2. Week streaks (recommended) or day streaks.
3. Which milestones and which Aegi accessories (art needed).
