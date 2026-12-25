/** Per-person shares of a store's gateway group. The basis belongs to each person. */
export const CATEGORY_SHARE_BASES = ['sales', 'grossProfit', 'netProfit'] as const;
export type CategoryShareBasis = (typeof CATEGORY_SHARE_BASES)[number];

export interface CategoryShare {
  /** A real account, used by the original member-based allocations. */
  userId?: string;
  /** A predefined workspace person, including one whose invite is still pending. */
  personId?: string;
  basis: CategoryShareBasis;
  percent: number;
}

/** The stable identity used to prevent the same person appearing twice in a split. */
export const sharePersonKey = (share: Pick<CategoryShare, 'userId' | 'personId'>) => share.personId ?? share.userId ?? '';

export interface CategorySharePerson {
  userId?: string;
  personId?: string;
  name: string;
  role: 'owner' | 'member' | 'invitee';
  status?: 'joined' | 'pending';
}

/** Once both references resolve, they must have one canonical identity. */
export const categorySharePersonKey = (person: Pick<CategorySharePerson, 'userId' | 'personId'>) => person.userId ?? person.personId ?? '';

export interface CategoryShareFigures {
  key: string;
  name: string;
  sales: number;
  costedSales: number;
  cost: number;
  fee: number;
  profit: number;
}

export interface CategoryShareStore {
  id: string;
  name?: string;
  paymentGroups?: { name: string; shares?: CategoryShare[] }[];
  groups: CategoryShareFigures[];
  /** The currency of the calculated group figures. */
  currency?: string;
}

export class CategoryShareConfigurationError extends Error {}

export interface CategoryShareRow {
  storeId: string;
  storeName: string;
  currency: string;
  groupKey: string;
  groupName: string;
  /** Null only for a predefined person who has not joined yet. */
  userId: string | null;
  /** Present when the share names a predefined person explicitly. */
  personId?: string;
  userName: string;
  role: 'owner' | 'member' | 'invitee';
  status?: 'joined' | 'pending';
  basis: CategoryShareBasis;
  percent: number;
  /** The selected basis before applying the person's percent. */
  baseAmount: number;
  /** The person's share of that basis. */
  amount: number;
}

export const CATEGORY_SHARE_BASIS_LABELS: Record<CategoryShareBasis, string> = {
  sales: 'فروش کالا',
  grossProfit: 'سود ناخالص',
  netProfit: 'سود خالص',
};

/** The same group-name key used by the payment reports. */
export const categoryShareKey = (name: string) => name.replace(/[\s\u200c]+/g, ' ');

const money = (value: number) => Math.round(value * 100) / 100;

export const CATEGORY_SHARE_TOTAL_TOLERANCE = Number.EPSILON;

export function categorySharePercentTotal(shares: readonly { percent: number }[]): number {
  return shares.reduce((sum, share) => sum + share.percent, 0);
}

/** Decimal input is compared with only the rounding error possible for this sum. */
export function categoryShareTotalIs100(shares: readonly { percent: number }[]): boolean {
  const tolerance = CATEGORY_SHARE_TOTAL_TOLERANCE * Math.max(1, shares.length) * 100;
  return Math.abs(categorySharePercentTotal(shares) - 100) <= tolerance;
}

/**
 * ProfitService already reports net profit from costed sales after gateway fees
 * and unallocated refunds. Adding its fee back gives gross profit before fees.
 */
export function categoryShareBase(figures: CategoryShareFigures, basis: CategoryShareBasis): number {
  if (basis === 'sales') return money(figures.sales);
  if (basis === 'grossProfit') return money(figures.profit + figures.fee);
  return money(figures.profit);
}

/**
 * Build display rows without merging stores: percentages are store-specific and
 * each person may choose a different basis. An invalid or stale configuration
 * is never turned into a misleading partial allocation.
 */
export function categoryShareRows(
  stores: readonly CategoryShareStore[], people: readonly CategorySharePerson[], selectedGroup: string | null = null,
): CategoryShareRow[] {
  const peopleByUser = new Map(people.filter((person) => person.userId).map((person) => [person.userId!, person]));
  const peopleByPerson = new Map(people.filter((person) => person.personId).map((person) => [person.personId!, person]));
  const selected = selectedGroup === null ? null : categoryShareKey(selectedGroup);
  const rows: CategoryShareRow[] = [];
  for (const store of stores) {
    const figures = new Map(store.groups.map((group) => [categoryShareKey(group.name), group]));
    for (const group of store.paymentGroups ?? []) {
      const key = categoryShareKey(group.name);
      if (selected !== null && key !== selected) continue;
      if (!group.shares?.length) continue;
      const resolved = group.shares.map((share) => ({
        share,
        person: share.personId ? peopleByPerson.get(share.personId)
          : share.userId ? peopleByUser.get(share.userId) : undefined,
      }));
      // Never calculate a partial split. The owner can repair it in Store Settings.
      // A pending predefined person is valid; a person outside this workspace is not.
      if (resolved.some(({ share, person }) => !person || (!!share.userId === !!share.personId))) {
        throw new CategoryShareConfigurationError(`شخصی در دستهٔ «${group.name}» دیگر عضو یا معرفی‌شدهٔ workspace نیست`);
      }
      const current = resolved as { share: CategoryShare; person: CategorySharePerson }[];
      if (new Set(current.map(({ person }) => categorySharePersonKey(person))).size !== current.length) {
        throw new CategoryShareConfigurationError(`هر شخص فقط یک بار در دستهٔ «${group.name}» باشد`);
      }
      if (current.some(({ share }) => !Number.isFinite(share.percent) || share.percent < 0 || share.percent > 100)) {
        throw new CategoryShareConfigurationError(`درصد سهم افراد دستهٔ «${group.name}» باید بین ۰ تا ۱۰۰ باشد`);
      }
      if (current.some(({ share }) => !CATEGORY_SHARE_BASES.includes(share.basis))) {
        throw new CategoryShareConfigurationError(`مبنای سهم افراد دستهٔ «${group.name}» معتبر نیست`);
      }
      if (!categoryShareTotalIs100(current.map(({ share }) => share))) {
        throw new CategoryShareConfigurationError(`جمع درصد سهم افراد دستهٔ «${group.name}» باید دقیقاً ۱۰۰ باشد`);
      }
      const figure = figures.get(key);
      if (!figure) continue;
      for (const { share, person } of current) {
        const baseAmount = categoryShareBase(figure, share.basis);
        // Existing user-based rows keep their original shape.  The extra
        // identity/status is needed only for an explicit predefined person or
        // a person who has not joined yet.
        const named = !!share.personId || !person.userId;
        rows.push({
          storeId: store.id, storeName: store.name ?? '', currency: store.currency ?? '', groupKey: key, groupName: figure.name || group.name,
          userId: person.userId ?? null,
          ...(named && person.personId ? { personId: person.personId } : {}),
          userName: person.name, role: person.role, ...(named && person.status ? { status: person.status } : {}),
          basis: share.basis, percent: share.percent, baseAmount,
          amount: money(baseAmount * share.percent / 100),
        });
      }
    }
  }
  return rows;
}
