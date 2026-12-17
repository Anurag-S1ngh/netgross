/** Seeded PRNG (mulberry32). Every random choice in the generator goes through one of these. */
export type Rng = {
  next: () => number;
  int: (lo: number, hi: number) => number; // inclusive
  pick: <T>(xs: readonly T[]) => T;
  chance: (p: number) => boolean;
  shuffle: <T>(xs: readonly T[]) => T[];
  fork: (label: string) => Rng;
};

const hash = (s: string): number => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  }
  return h >>> 0;
};

export const makeRng = (seed: number): Rng => {
  let a = seed >>> 0 || 1;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1));
  const rng: Rng = {
    next,
    int,
    pick: (xs) => {
      if (xs.length === 0) {
        throw new Error("pick from empty list");
      }
      return xs[int(0, xs.length - 1)] as (typeof xs)[number];
    },
    chance: (p) => next() < p,
    shuffle: (xs) => {
      const out = [...xs];
      for (let i = out.length - 1; i > 0; i--) {
        const j = int(0, i);
        [out[i], out[j]] = [out[j] as (typeof out)[number], out[i] as (typeof out)[number]];
      }
      return out;
    },
    fork: (label) => makeRng((hash(label) ^ Math.floor(next() * 4294967296)) >>> 0),
  };
  return rng;
};
