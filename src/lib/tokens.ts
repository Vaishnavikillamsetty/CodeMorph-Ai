// Finds the pieces that two programs share, so they can travel from one to the other.
export interface Token { text: string; at: number }
export const tokens = (code: string): Token[] => [...code.matchAll(/"[^"\n]*"|'[^'\n]*'|[A-Za-z_]\w*|\d+(?:\.\d+)?|[^\sA-Za-z_\d]/g)].map((m) => ({ text: m[0], at: m.index! }));

/** Pairs equal tokens in the order they appear. Brackets and commas are left out. */
export function pairs(from: string, to: string): [Token, Token][] {
  const waiting = new Map<string, Token[]>();
  for (const t of tokens(to)) if (/["'\w]/.test(t.text)) waiting.set(t.text, [...(waiting.get(t.text) || []), t]);
  return tokens(from).flatMap((t): [Token, Token][] => { const match = waiting.get(t.text)?.shift(); return match ? [[t, match]] : []; });
}
