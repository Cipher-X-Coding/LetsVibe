/** Parts of the dashboard an owner can grant to a member. */
export const SECTIONS = ['overview', 'breakdown', 'time', 'export', 'profit', 'lookup'] as const;
export type Section = (typeof SECTIONS)[number];
