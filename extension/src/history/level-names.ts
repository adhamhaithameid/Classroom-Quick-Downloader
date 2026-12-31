// filepath: extension/src/history/level-names.ts
/**
 * LEVEL NAMES: one for each rung of MILESTONE_LADDER. The words follow the badges
 * of Discord (Casual, Dedicated, Ironclad, Eternal). The owner approves each one.
 */
export const LEVEL_NAMES: readonly string[] = [
  'First Day', 'Casual Reader', 'Note Taker', 'Page Turner', 'Curious Mind',
  'Dedicated Student', 'Library Regular', 'Bookworm', 'Committed Learner', 'Night Owl',
  'Serious Scholar', 'Study Machine', 'Devoted Scholar', 'Honor Roll', 'Seasoned Researcher',
  'Ironclad Memory', 'Top of the Class', 'Unshakeable Mind', 'Living Library', 'Eternal Scholar',
];

/** Level 0 has no name yet. */
export const levelName = (level: number): string => LEVEL_NAMES[level - 1] ?? '';
