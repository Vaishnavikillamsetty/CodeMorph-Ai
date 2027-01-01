// Parts that both converters use.

/** A syntax tree node. Both parsers return plain objects, so the fields depend on the node type. */
export type Node = any;
export type Kind = 'str' | 'num' | 'bool' | 'list' | 'dict' | 'set' | 'map' | 'none' | 'error' | '';

export interface Result {
  code: string;
  /** Things the reader should know about this conversion. */
  notes: string[];
}

/** Raised for code the converter does not cover. It never guesses. */
export class NotCovered extends Error {
  line: number;
  constructor(what: string, line: number) {
    super(what);
    this.line = line;
  }
}

/** Code with its binding strength. A higher number binds tighter. */
export type Piece = [code: string, strength: number];
export const ATOM = 100;
export const wrap = ([code, strength]: Piece, needed: number) => (strength < needed ? `(${code})` : code);

export const unique = <T>(items: T[]) => [...new Set(items)];

/** Removes differences in how the two languages print the same value. */
export const sameText = (output: string) =>
  output
    .replace(/\r/g, '')
    .split('\n')
    .map((line) =>
      line
        .replace(/['"`]/g, '')
        .replace(/\bTrue\b/g, 'true')
        .replace(/\bFalse\b/g, 'false')
        .replace(/\b(None|undefined)\b/g, 'null')
        .replace(/\(/g, '[')
        .replace(/,?\)/g, ']')
        .replace(/-?\d+\.\d+(e[+-]?\d+)?/g, (n) => String(Number(Number(n).toPrecision(12))))
        .replace(/\s+/g, ' ')
        .replace(/ ?([,:{}[\]]) ?/g, '$1')
        .trim(),
    )
    .join('\n')
    .trimEnd();
