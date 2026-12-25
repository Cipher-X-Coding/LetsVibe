import { useCallback } from 'react';
import { useSearchParams } from 'react-router';

/**
 * A small URL-backed state hook for tabs, charts and detail cards.
 * Unknown values fall back safely; setting a value preserves every other filter.
 * Because the URL is the source of truth, browser back/forward works too.
 */
export function useDeepLink<T extends string>(key: string, fallback: T, allowed: readonly T[]) {
  const [params, setParams] = useSearchParams();
  const requested = params.get(key);
  const value = requested && allowed.includes(requested as T) ? requested as T : fallback;
  const set = useCallback((next: T | null) => {
    const updated = new URLSearchParams(params);
    if (next === null || next === fallback) updated.delete(key);
    else updated.set(key, next);
    setParams(updated);
  }, [key, fallback, params, setParams]);
  return { value, set, params };
}

/** The part of a URL which opens one search card, including a direct deep link. */
export function searchRefPath(ref: { kind: string; store: string; id: string }) {
  return `/search/${encodeURIComponent(ref.kind)}/${encodeURIComponent(ref.store)}/${encodeURIComponent(ref.id)}`;
}
