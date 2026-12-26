export const clamp = (v: number) => Math.min(1, Math.max(0, v));
/** How far a move between two moments has come at time t, eased at both ends. */
export function between(t: number, from: number, to: number): number {
  const p = clamp((t - from) / (to - from));
  return p * p * (3 - 2 * p);
}
