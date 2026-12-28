import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router';
import type { SearchRef, Workspace } from './api';
import { searchRefPath } from './DeepLink';
import { SearchCardView } from './Search';

export const canSeeBuyers = (workspace: Workspace) => workspace.role === 'owner' || workspace.sections.includes('lookup');

/**
 * Breakdown keys carry the store in a combined report. Turn the key back into
 * the same product/variation reference used by search; custom products use n:.
 */
export function buyerRef(key: string, path: string): SearchRef | undefined {
  let store = path.split('/').filter(Boolean).at(-1)!;
  let raw = key;
  if (store === 'all') {
    const colon = raw.indexOf(':');
    if (colon < 1) return undefined;
    store = raw.slice(0, colon);
    raw = raw.slice(colon + 1);
  }
  const variation = /^(.*)\/(\d+)$/.exec(raw);
  const product = variation?.[1] ?? raw;
  const variant = variation?.[2];
  if (!store || !product) return undefined;
  if (product.startsWith('name:')) {
    return { kind: variant ? 'variation' : 'product', store, id: variant ? `0:${variant}` : `n:${product.slice(5)}` };
  }
  if (!/^\d+$/.test(product) || (variant && !/^\d+$/.test(variant))) return undefined;
  return { kind: variant ? 'variation' : 'product', store, id: variant ? `${product}:${variant}` : product };
}

/** The existing search card is the buyer detail view, including its permission checks. */
export function BuyersDialog({ workspace, item, onClose }: {
  workspace: Workspace; item: SearchRef; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const navigate = useNavigate();
  useEffect(() => {
    const box = dialog.current!;
    if (!box.open) box.showModal();
  }, []);
  return (
    <dialog ref={dialog} className="card search-buyers no-print" aria-label="خریداران و سفارش‌ها"
      onClose={onClose} onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }}>
      <div className="sheet-head">
        <h2>خریداران و سفارش‌ها</h2>
        <button type="button" onClick={() => dialog.current!.close()}>بستن</button>
      </div>
      <SearchCardView path={`workspaces/${workspace.id}/search`} item={item} onOpen={(next) => {
        onClose();
        navigate(searchRefPath(next));
      }} />
    </dialog>
  );
}
