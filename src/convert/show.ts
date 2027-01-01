/** Writes a JavaScript value the way Python's print() would lay it out, so two outputs can be compared. */
export function show(value: any, inside = false, seen: any[] = []): string {
  if (typeof value === 'string') return inside ? JSON.stringify(value) : value;
  if (typeof value === 'function') return value.name ? `[function ${value.name}]` : '[function]';
  if (value === null || typeof value !== 'object') return Object.is(value, -0) ? '0' : String(value);
  if (seen.includes(value)) return '[circular]';
  const next = [...seen, value];
  const item = (v: any) => show(v, true, next);
  if (value instanceof Error) return value.message || value.name;
  if (Array.isArray(value)) return `[${value.map(item).join(', ')}]`;
  if (value instanceof Set) return value.size ? `{${[...value].map(item).join(', ')}}` : 'set()';
  if (value instanceof Map) return `{${[...value].map(([k, v]) => `${item(k)}: ${item(v)}`).join(', ')}}`;
  if (value.constructor && value.constructor !== Object && Object.prototype.hasOwnProperty.call(value.constructor.prototype, 'toString')) return String(value);
  return `{${Object.entries(value).map(([k, v]) => `${k}: ${item(v)}`).join(', ')}}`;
}
export const line = (values: any[]) => values.map((v) => show(v)).join(' ');
