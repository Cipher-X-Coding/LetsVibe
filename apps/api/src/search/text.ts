/** How text is compared: one spelling for the letters, digits and spaces that look or are typed alike. */
const FROM_LETTERS = 'يىكةؤأإآ\u200c';
const TO_LETTERS = 'ییکهواا' + 'ا ';
const DIGITS = '۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩';
/** Marks with no counterpart are dropped, here and by SQL's translate. */
const DROPPED = '\u064b\u064c\u064d\u064e\u064f\u0650\u0651\u0652\u0640';

export const TRANSLATE_FROM = FROM_LETTERS + DIGITS + DROPPED;
export const TRANSLATE_TO = TO_LETTERS + '01234567890123456789';

const map = new Map([...TRANSLATE_FROM].map((c, i) => [c, TRANSLATE_TO[i] ?? '']));

export const fold = (text: string) => [...text.toLowerCase()].map((c) => map.get(c) ?? c).join('').replace(/\s+/g, ' ').trim();

/** A phone number without what differs between ways of writing it: +98912…, 0098912…, 0912… are one. */
export const phoneDigits = (text: string) => fold(text).replace(/\D/g, '').replace(/^(0098|98(?=9\d{9})|0)/, '');

export interface Query {
  text: string;
  words: string[];
  /** The words run together, so that «تی شرت» finds «تیشرت». */
  joined: string;
}

export const parseQuery = (raw: string): Query => {
  const text = fold(raw).replace(/^#\s*/, '');
  return { text, words: text.split(' ').filter(Boolean), joined: text.replaceAll(' ', '') };
};

/** Whether two words differ by at most `allowed` typed, missed, doubled or swapped letters. */
function near(a: string, b: string, allowed: number) {
  if (Math.abs(a.length - b.length) > allowed) return false;
  let previous: number[] = [];
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      let cost = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) cost = Math.min(cost, previous[j - 2]! + 1);
      next[j] = cost;
    }
    previous = row;
    row = next;
  }
  return row[b.length]! <= allowed;
}

/** Below this a match is only a guess at a misspelling. */
export const CERTAIN = 40;

/** How well a name answers the query; 0 is not at all. */
export function score(query: Query, name: string) {
  const hay = fold(name);
  if (!query.text) return 0;
  if (hay === query.text) return 100;
  if (hay.startsWith(query.text)) return 80;
  if (query.words.every((w) => hay.includes(w))) return 60;
  if (hay.replaceAll(' ', '').includes(query.joined)) return 50;
  const words = hay.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const guessed = query.words.every((w) => hay.includes(w)
    || (w.length >= 4 && !/\d/.test(w) && words.some((other) => near(w, other, w.length >= 8 ? 2 : 1)
      || (other.length > w.length && near(w, other.slice(0, w.length), 1)))));
  return guessed ? 20 : 0;
}
