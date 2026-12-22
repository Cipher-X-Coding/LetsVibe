/** Parts of the dashboard an owner can grant to a member. */
export const SECTIONS = ['overview', 'breakdown', 'time', 'export'] as const;
export type Section = (typeof SECTIONS)[number];
