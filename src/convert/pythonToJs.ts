import { ATOM, NotCovered, unique, wrap, type Kind, type Node, type Piece, type Result } from './shared.ts';

const TAKEN = new Set(
  ('arguments await break case catch class const continue debugger default delete do else enum eval export extends false finally for function if implements import in instanceof interface let new null package private protected public return static super switch this throw true try typeof var void while with yield undefined NaN Infinity ' +
    'Array Boolean Error JSON Map Math Number Object Set String console by has range same zip sum').split(' '),
);
const OPS: Record<string, [string, number]> = { Add: ['+', 11], Sub: ['-', 11], Mult: ['*', 12], Div: ['/', 12], Mod: ['%', 12], Pow: ['**', 13], LShift: ['<<', 10], RShift: ['>>', 10], BitAnd: ['&', 7], BitXor: ['^', 6], BitOr: ['|', 5] };
const COMPARE: Record<string, string> = { Eq: '===', NotEq: '!==', Lt: '<', LtE: '<=', Gt: '>', GtE: '>=', Is: '===', IsNot: '!==' };
const HELPERS: Record<string, string> = {
  by: '// Sorts the way Python does: numbers, text, or lists compared item by item.\nconst by = (key = (x) => x, reverse = false) => {\n  const compare = (a, b) => {\n    if (Array.isArray(a)) {\n      for (let i = 0; i < Math.min(a.length, b.length); i++) {\n        const order = compare(a[i], b[i]);\n        if (order) return order;\n      }\n      return a.length - b.length;\n    }\n    return a < b ? -1 : a > b ? 1 : 0;\n  };\n  return (a, b) => (reverse ? compare(key(b), key(a)) : compare(key(a), key(b)));\n};',
  has: 'const has = (items, value) =>\n  Array.isArray(items) || typeof items === "string" ? items.includes(value)\n    : items instanceof Set ? items.has(value) : Object.hasOwn(items, value);',
  range: 'const range = (start, stop, step = 1) =>\n  Array.from({ length: Math.max(0, Math.ceil((stop - start) / step)) }, (_, i) => start + i * step);',
  same: 'const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);',
  zip: 'const zip = (...lists) =>\n  Array.from({ length: Math.min(...lists.map((l) => l.length)) }, (_, i) => lists.map((l) => l[i]));',
  sum: 'const sum = (items, start = 0) => items.reduce((total, item) => total + item, start);',
};
const ERRORS = /^(Exception|BaseException|\w+Error|StopIteration|KeyboardInterrupt)$/;

function walk(node: Node, visit: (n: Node) => boolean | void) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) return node.forEach((n) => walk(n, visit));
  if (node.type && visit(node) === false) return;
  for (const key in node) walk(node[key], visit);
}
const isScope = (n: Node) => /^(FunctionDef|AsyncFunctionDef|Lambda|ClassDef)$/.test(n.type);
const targets = (n: Node): string[] => (n.type === 'Name' ? [n.id] : n.type === 'Starred' ? targets(n.value) : /^(Tuple|List)$/.test(n.type) ? n.elts.flatMap(targets) : []);

export function pythonToJs(parsed: { tree?: Node; comments?: { line: number; text: string }[]; error?: string; line?: number }): Result {
  if (parsed.error) throw new NotCovered(`This is not valid Python: ${parsed.error}.`, parsed.line || 1);
  const tree = parsed.tree;
  const comments = (parsed.comments || []).map((c) => ({ ...c, used: false }));
  const helpers = new Set<string>();
  const notes: string[] = [];
  const note = (t: string) => { if (!notes.includes(t)) notes.push(t); };
  const stop = (what: string, n: Node): never => { throw new NotCovered(what, n.line || 1); };
  const help = (h: string) => { helpers.add(h); return h; };

  /* ---------- a first look ---------- */
  const classes = new Map<string, Node>();
  const functions = new Map<string, Node>();
  const methods = new Set<string>();
  const properties = new Set<string>();
  const kinds = new Map<string, Kind>();
  const used = new Set<string>();
  walk(tree, (n) => {
    if (n.type === 'ClassDef') { classes.set(n.name, n); n.body.forEach((m: Node) => { if (m.type !== 'FunctionDef') return; methods.add(m.name); if (m.decorator_list.some((d: Node) => d.id === 'property')) properties.add(m.name); }); }
    if (n.type === 'FunctionDef') functions.set(n.name, n);
    if (n.type === 'Name') used.add(n.id);
  });

  const str = (n: Node) => n?.type === 'Constant' && n.kind === 'str';
  const nameOf = (n: Node): string => (n.type === 'Name' ? n.id : n.type === 'Attribute' && n.value.id === 'self' ? `self.${n.attr}` : '');
  const fromHint = (n: Node): Kind => {
    const id = (n?.type === 'Subscript' ? n.value : n)?.id || (n?.kind === 'str' ? n.value.replace(/\[.*/, '') : '');
    return ({ str: 'str', int: 'num', float: 'num', bool: 'bool', list: 'list', List: 'list', tuple: 'list', Tuple: 'list', dict: 'dict', Dict: 'dict', set: 'set', Set: 'set' } as Record<string, Kind>)[id] || '';
  };
  function kindOf(n: Node): Kind {
    if (!n) return '';
    switch (n.type) {
      case 'Constant': return ({ str: 'str', int: 'num', float: 'num', bool: 'bool', NoneType: 'none' } as Record<string, Kind>)[n.kind] || '';
      case 'JoinedStr': return 'str';
      case 'List': case 'Tuple': case 'ListComp': return 'list';
      case 'Dict': case 'DictComp': return 'dict';
      case 'Set': case 'SetComp': return 'set';
      case 'Compare': return 'bool';
      case 'UnaryOp': return n.op.type === 'Not' ? 'bool' : 'num';
      case 'Name': case 'Attribute': return kinds.get(nameOf(n)) || '';
      case 'Subscript': return n.slice.type === 'Slice' ? kindOf(n.value) : kindOf(n.value) === 'str' ? 'str' : '';
      case 'IfExp': return kindOf(n.body) === kindOf(n.orelse) ? kindOf(n.body) : '';
      case 'BinOp': {
        const [a, b] = [kindOf(n.left), kindOf(n.right)];
        if (n.op.type === 'Add') return a === b ? a : a === 'str' || b === 'str' ? 'str' : '';
        if (n.op.type === 'Mult') return a === 'str' || b === 'str' ? 'str' : a === 'list' || b === 'list' ? 'list' : a === 'num' && b === 'num' ? 'num' : '';
        if (/^Bit/.test(n.op.type) || n.op.type === 'Sub') return a === 'set' ? 'set' : a === 'num' && b === 'num' ? 'num' : '';
        return 'num';
      }
      case 'Call': {
        const f = n.func;
        if (f.type === 'Name') {
          const known: Record<string, Kind> = { str: 'str', chr: 'str', input: 'str', int: 'num', float: 'num', len: 'num', sum: 'num', abs: 'num', round: 'num', ord: 'num', list: 'list', sorted: 'list', tuple: 'list', zip: 'list', range: 'list', reversed: 'list', enumerate: 'list', map: 'list', filter: 'list', dict: 'dict', set: 'set', bool: 'bool', isinstance: 'bool', any: 'bool', all: 'bool' };
          if (known[f.id] && !functions.has(f.id)) return known[f.id];
          const hint = functions.get(f.id)?.returns; return hint ? fromHint(hint) : kinds.get(`${f.id}()`) || '';
        }
        if (f.type !== 'Attribute') return '';
        if (f.value.id === 'math' || f.value.id === 'random') return 'num';
        if (f.attr === 'dumps') return 'str';
        if (methods.has(f.attr)) return '';
        if (/^(upper|lower|strip|lstrip|rstrip|join|replace|title|capitalize|rjust|ljust|zfill|center)$/.test(f.attr)) return 'str';
        if (/^(split|splitlines|items|keys|values)$/.test(f.attr)) return 'list';
        if (/^(index|count|find)$/.test(f.attr)) return 'num';
        if (/^(startswith|endswith|isdigit|isalpha|isalnum|isupper|islower)$/.test(f.attr)) return 'bool';
        if (f.attr === 'copy') return kindOf(f.value);
        return '';
      }
      default: return '';
    }
  }
  const learn = (id: string, kind: Kind) => { if (id && kind && kind !== 'none') kinds.set(id, kinds.has(id) && kinds.get(id) !== kind ? '' : kind); };
  for (let pass = 0; pass < 3; pass += 1) {
    walk(tree, (n) => {
      if (n.type === 'Assign') n.targets.forEach((t: Node) => { learn(nameOf(t), kindOf(n.value)); if (t.type === 'Tuple' && n.value.type === 'Tuple' && t.elts.length === n.value.elts.length) t.elts.forEach((e: Node, i: number) => learn(nameOf(e), kindOf(n.value.elts[i]))); });
      if (n.type === 'AnnAssign') learn(nameOf(n.target), fromHint(n.annotation) || kindOf(n.value));
      if (n.type === 'arg' && n.annotation) learn(n.arg, fromHint(n.annotation));
      if (n.type === 'FunctionDef') {
        const offset = n.args.args.length - n.args.defaults.length;
        n.args.defaults.forEach((d: Node, i: number) => learn(n.args.args[offset + i].arg, kindOf(d)));
        const found = new Set<Kind>(); walk(n.body, (x) => { if (x.type === 'Return' && x.value) found.add(kindOf(x.value)); if (isScope(x)) return false; });
        if (found.size === 1) kinds.set(`${n.name}()`, [...found][0]);
      }
      if (n.type === 'For' || n.type === 'comprehension') {
        const call = n.iter.type === 'Call' ? n.iter.func.id : '';
        if (call === 'range') learn(nameOf(n.target), 'num');
        if (kindOf(n.iter) === 'str') learn(nameOf(n.target), 'str');
        if (n.iter.type === 'List' && n.iter.elts.length) { const k = unique(n.iter.elts.map(kindOf)); if (k.length === 1) learn(nameOf(n.target), k[0] as Kind); }
      }
      // What a function is called with tells us what its parameters are.
      if (n.type === 'Call' && n.func.type === 'Name') {
        const params = functions.get(n.func.id)?.args.args || classes.get(n.func.id)?.body.find((m: Node) => m.name === '__init__')?.args.args.slice(1);
        params?.forEach((p: Node, i: number) => { if (n.args[i] && !p.annotation) learn(p.arg, kindOf(n.args[i])); });
      }
    });
  }

  /* ---------- names ---------- */
  const name = (raw: string): string => {
    if (raw === 'self') return 'this';
    let safe = raw;
    if (TAKEN.has(raw)) { do safe += '_'; while (used.has(safe)); }
    return safe;
  };
  const caught: string[] = [];

  /* ---------- expressions ---------- */
  const quote = (v: string) => JSON.stringify(v);
  const ex = (n: Node, needed = 0) => wrap(expr(n), needed);
  const list = (items: Node[]) => items.map((i) => (i.type === 'Starred' ? `...${ex(i.value, 1)}` : ex(i, 1))).join(', ');
  const array = (n: Node, needed = 20) => {
    const kind = kindOf(n);
    if (n.type === 'GeneratorExp') return ex(n, needed);
    return kind === 'list' ? ex(n, needed) : kind === 'dict' ? `Object.keys(${ex(n, 1)})` : `[...${ex(n, 1)}]`;
  };
  const lambda = (n: Node) => { const params = args(n.args); const body = ex(n.body, 1); return `(${params}) => ${body.startsWith('{') ? `(${body})` : body}`; };
  const fn = (n: Node): string => {
    if (n.type === 'Lambda') return lambda(n);
    if (n.type === 'Name' && !functions.has(n.id)) { const builtin: Record<string, string> = { str: 'String', int: '(x) => Math.trunc(Number(x))', float: 'Number', len: '(x) => x.length', abs: 'Math.abs' }; if (builtin[n.id]) return builtin[n.id]; }
    if (n.type === 'Attribute' && n.value.id === 'str') return `(x) => x.${({ lower: 'toLowerCase', upper: 'toUpperCase', strip: 'trim' } as Record<string, string>)[n.attr] || stop(`str.${n.attr} as a function`, n)}()`;
    return ex(n, 1);
  };

  const truth = (n: Node, needed = 0): string => {
    const kind = kindOf(n);
    if (n.type === 'BoolOp' || (n.type === 'UnaryOp' && n.op.type === 'Not')) return wrap(logic(n, true), needed);
    if (kind === 'list' || (kind === 'str' && n.type !== 'Constant')) return kind === 'str' ? ex(n, needed) : wrap([`${ex(n, 20)}.length > 0`, 9], needed);
    if (kind === 'dict') return wrap([`Object.keys(${ex(n, 1)}).length > 0`, 9], needed);
    if (kind === 'set') return wrap([`${ex(n, 20)}.size > 0`, 9], needed);
    return ex(n, needed);
  };
  function logic(n: Node, test = false): Piece {
    if (n.type === 'UnaryOp') {
      const k = kindOf(n.operand);
      if (k === 'list') return [`${ex(n.operand, 20)}.length === 0`, 8];
      if (k === 'dict') return [`Object.keys(${ex(n.operand, 1)}).length === 0`, 8];
      if (k === 'set') return [`${ex(n.operand, 20)}.size === 0`, 8];
      return [`!${truth(n.operand, 14)}`, 14];
    }
    const [sign, strength] = n.op.type === 'And' ? ['&&', 4] : ['||', 3];
    return [n.values.map((v: Node) => { const piece = test ? truth(v, strength) : ex(v, strength); return sign === '||' && /&&/.test(piece) && !piece.startsWith('(') ? `(${piece})` : piece; }).join(` ${sign} `), strength];
  }

  function compare(a: Node, op: string, b: Node): string {
    if (op === 'In' || op === 'NotIn') {
      const no = op === 'NotIn' ? '!' : '';
      const kind = kindOf(b);
      if (kind === 'list' || kind === 'str') return `${no}${ex(b, 20)}.includes(${ex(a, 1)})`;
      if (kind === 'set') return `${no}${ex(b, 20)}.has(${ex(a, 1)})`;
      if (kind === 'dict') return `${no}Object.hasOwn(${ex(b, 1)}, ${ex(a, 1)})`;
      return `${no}${help('has')}(${ex(b, 1)}, ${ex(a, 1)})`;
    }
    const deep = [a, b].some((x) => /^(list|dict)$/.test(kindOf(x)));
    if (deep && /^(Eq|NotEq)$/.test(op)) return `${op === 'NotEq' ? '!' : ''}${help('same')}(${ex(a, 1)}, ${ex(b, 1)})`;
    return `${ex(a, 9)} ${COMPARE[op]} ${ex(b, 9)}`;
  }

  function template(parts: Node[]): string {
    return `\`${parts.map((p) => {
      if (p.type === 'Constant') return p.value.replace(/[\\`]|\$\{/g, (c: string) => `\\${c}`).replace(/\n/g, '\\n');
      if (p.type === 'JoinedStr') return p.values.map((v: Node) => template([v]).slice(1, -1)).join('');
      if (Number(p.conversion) > 0) stop('!r, !s and !a in an f-string', p);
      const spec = p.format_spec ? p.format_spec.values.map((v: Node) => (v.type === 'Constant' ? v.value : stop('A variable inside a format', p))).join('') : '';
      return `\${${spec ? format(p.value, spec, p) : message(p.value)}}`;
    }).join('')}\``;
  }
  const message = (n: Node) => (n.type === 'Name' && caught.includes(n.id) ? `${name(n.id)}.message` : ex(n, 0));
  function format(value: Node, spec: string, n: Node): string {
    const m = /^(.?[<>^])?(0?)(\d+)?(,)?(?:\.(\d+))?([dfs%]?)$/.exec(spec);
    if (!m) return stop(`The format ":${spec}"`, n);
    const [, align, zero, width, comma, digits, type] = m;
    let code = ex(value, digits || comma || type === '%' ? 20 : 0);
    if (type === '%') code = `(${ex(value, 12)} * 100).toFixed(${digits ?? 6})`;
    else if (comma) code = `${code}.toLocaleString("en-US"${digits ? `, { minimumFractionDigits: ${digits}, maximumFractionDigits: ${digits} }` : ''})`;
    else if (digits && type !== 's') code = `${code}.toFixed(${digits})`;
    else if (digits) code = `${code}.slice(0, ${digits})`;
    if (type === '%') code += ' + "%"';
    if (!width) return code;
    const left = align ? align.slice(-1) === '<' : kindOf(value) === 'str';
    if (align?.slice(-1) === '^') stop('Centred text in an f-string', n);
    const fill = zero ? '0' : align?.length === 2 ? align[0] : ' ';
    return `String(${code}).${left ? 'padEnd' : 'padStart'}(${width}${fill === ' ' ? '' : `, ${quote(fill)}`})`;
  }

  /** Loops inside brackets: [f(x) for x in items if test]. */
  function loop(n: Node, body: string): string {
    const go = (i: number): string => {
      const g = n.generators[i];
      if (g.is_async) stop('async for', n);
      const last = i === n.generators.length - 1;
      const target = pattern(g.target);
      const inner = last ? body : go(i + 1);
      const range = g.iter.type === 'Call' && g.iter.func.id === 'range' && !functions.has('range');
      if (range && last && !g.ifs.length && g.iter.args.length === 1) return `Array.from({ length: ${ex(g.iter.args[0], 1)} }, ${target === '_' ? '()' : `(_, ${target})`} => ${inner.startsWith('{') ? `(${inner})` : inner})`;
      let items = range ? ex(g.iter, 20) : iterate(g.iter, 20);
      const params = /^\w+$/.test(target) ? `(${target})` : `([${target.slice(1, -1)}])`;
      if (g.ifs.length) items += `.filter(${params} => ${g.ifs.map((t: Node) => truth(t, g.ifs.length > 1 ? 5 : 1)).join(' && ')})`;
      if (last && inner === target) return g.ifs.length || kindOf(g.iter) !== 'list' ? items : `[...${items}]`;
      return `${items}.${last ? 'map' : 'flatMap'}(${params} => ${inner.startsWith('{') ? `(${inner})` : inner})`;
    };
    return go(0);
  }
  const pattern = (t: Node): string => (t.type === 'Name' ? name(t.id) : t.type === 'Starred' ? `...${pattern(t.value)}` : /^(Tuple|List)$/.test(t.type) ? `[${t.elts.map(pattern).join(', ')}]` : ex(t));

  /** Something a for loop or an array method can run over. */
  function iterate(n: Node, needed = 0): string {
    if (n.type === 'Call' && n.func.type === 'Name' && n.func.id === 'enumerate' && !functions.has('enumerate')) {
      const from = n.args[1] || n.keywords[0]?.value;
      const items = iterate(n.args[0], 20);
      if (!needed && !from) return `${items.startsWith('[...') ? items : items}.entries()`;
      return `${items}.map((item, index) => [index${from ? ` + ${ex(from, 12)}` : ''}, item])`;
    }
    const kind = kindOf(n);
    if (kind === 'dict') return `Object.keys(${ex(n, 1)})`;
    if (!needed) return ex(n);
    return array(n, needed);
  }

  function expr(n: Node): Piece {
    switch (n.type) {
      case 'Constant': {
        if (n.kind === 'str') return [quote(n.value), ATOM];
        if (n.kind === 'bool') return [String(n.value), ATOM];
        if (n.kind === 'NoneType') return ['null', ATOM];
        if (n.kind === 'int') { if (!Number.isSafeInteger(Number(n.value))) stop('A whole number this large. JavaScript numbers lose precision above 9 quadrillion', n); return [n.value, ATOM]; }
        if (n.kind === 'float') return [n.value === 'inf' ? 'Infinity' : String(Number(n.value)), ATOM];
        return stop(`A ${n.kind} value`, n);
      }
      case 'Name': return [name(n.id), ATOM];
      case 'JoinedStr': return [template(n.values), ATOM];
      case 'List': case 'Tuple': return [n.end > n.line && n.elts.length > 1 ? `[\n${n.elts.map((e: Node) => `  ${list([e]).replace(/\n/g, '\n  ')},`).join('\n')}\n]` : `[${list(n.elts)}]`, ATOM];
      case 'Set': return [`new Set([${list(n.elts)}])`, ATOM];
      case 'Dict': {
        const parts = n.keys.map((k: Node, i: number) => {
          const v = ex(n.values[i], 1);
          if (!k) return `...${v}`;
          if (k.type === 'Constant' && k.kind === 'int') note('JavaScript objects turn number keys into text and list them first, in order.');
          return `${str(k) && /^[A-Za-z_]\w*$/.test(k.value) ? k.value : k.type === 'Constant' ? quote(String(k.value)) : `[${ex(k, 1)}]`}: ${v}`;
        });
        return [!parts.length ? '{}' : n.end > n.line && parts.length > 1 ? `{\n${parts.map((p: string) => `  ${p.replace(/\n/g, '\n  ')},`).join('\n')}\n}` : `{ ${parts.join(', ')} }`, ATOM];
      }
      case 'ListComp': case 'GeneratorExp': return [loop(n, ex(n.elt, 1)), ATOM];
      case 'SetComp': return [`new Set(${loop(n, ex(n.elt, 1))})`, ATOM];
      case 'DictComp': return [`Object.fromEntries(${loop(n, `[${ex(n.key, 1)}, ${ex(n.value, 1)}]`)})`, ATOM];
      case 'Lambda': return [lambda(n), 1];
      case 'IfExp': return [`${truth(n.test, 3)} ? ${ex(n.body, 1)} : ${ex(n.orelse, 1)}`, 2];
      case 'BoolOp': return logic(n);
      case 'UnaryOp': {
        if (n.op.type === 'Not') return logic(n);
        return [`${{ USub: '-', UAdd: '+', Invert: '~' }[n.op.type as 'USub']}${ex(n.operand, 14)}`, 14];
      }
      case 'Compare': {
        const items = [n.left, ...n.comparators];
        const parts = n.ops.map((op: Node, i: number) => compare(items[i], op.type, items[i + 1]));
        return [parts.join(' && '), parts.length > 1 ? 4 : /^!?[\w.[\]]+\(/.test(parts[0]) && !/ [<>=!]==? /.test(parts[0]) ? (parts[0][0] === '!' ? 14 : ATOM) : 8];
      }
      case 'BinOp': return binary(n);
      case 'Attribute': {
        if (n.value.id === 'math') { const known: Record<string, string> = { pi: 'Math.PI', e: 'Math.E', inf: 'Infinity', nan: 'NaN' }; if (known[n.attr]) return [known[n.attr], ATOM]; }
        return [`${ex(n.value, 20)}.${n.attr}`, ATOM];
      }
      case 'Subscript': return subscript(n);
      case 'Call': return call(n);
      case 'NamedExpr': return stop('The := operator', n);
      case 'Yield': case 'YieldFrom': return stop('Generators (yield)', n);
      case 'Await': return stop('Async code', n);
      default: return stop(`"${n.type}"`, n);
    }
  }

  function subscript(n: Node, writing = false): Piece {
    const o = ex(n.value, 20);
    const s = n.slice;
    if (s.type === 'Slice') {
      const step = s.step ? ex(s.step) : '1';
      if (step === '-1' && !s.lower && !s.upper) return [kindOf(n.value) === 'str' ? `[...${ex(n.value, 1)}].reverse().join("")` : `[...${ex(n.value, 1)}].reverse()`, ATOM];
      if (step !== '1') {
        if (s.upper || !/^\d+$/.test(step)) stop('A slice with this step', n);
        const from = s.lower ? ex(s.lower, 9) : '0';
        const filter = `.filter((_, i) => ${from === '0' ? '' : `i >= ${from} && `}${from === '0' ? 'i' : `(i - ${from})`} % ${step} === 0)`;
        return [kindOf(n.value) === 'str' ? `[...${ex(n.value, 1)}]${filter}.join("")` : `${o}${filter}`, ATOM];
      }
      return [`${o}.slice(${[s.lower ? ex(s.lower, 1) : s.upper ? '0' : '', s.upper ? ex(s.upper, 1) : ''].filter(Boolean).join(', ')})`, ATOM];
    }
    if (s.type === 'UnaryOp' && s.op.type === 'USub' && kindOf(n.value) !== 'dict') return [writing ? `${o}[${o}.length - ${ex(s.operand, 12)}]` : `${o}.at(${ex(s)})`, ATOM];
    if (s.type === 'Tuple') note('A tuple used as a key becomes text in JavaScript, such as "1,2".');
    if (str(s) && /^[A-Za-z_]\w*$/.test(s.value)) return [`${o}.${s.value}`, ATOM];
    return [`${o}[${ex(s, 1)}]`, ATOM];
  }

  function binary(n: Node): Piece {
    const op = n.op.type;
    const [a, b] = [kindOf(n.left), kindOf(n.right)];
    if (op === 'FloorDiv') return [`Math.floor(${ex(n.left, 12)} / ${ex(n.right, 13)})`, ATOM];
    if (op === 'Mod' && a === 'str') stop('Text formatting with %. Use an f-string', n);
    if (op === 'Mod') { if (!(n.right.type === 'Constant' && n.left.type === 'Constant')) note('For negative numbers, % gives a different result in JavaScript.'); }
    if (op === 'Mult' && (a === 'str' || b === 'str')) { const [t, c] = a === 'str' ? [n.left, n.right] : [n.right, n.left]; return [`${ex(t, 20)}.repeat(${ex(c, 1)})`, ATOM]; }
    if (op === 'Mult' && (a === 'list' || b === 'list')) {
      const [l, c] = a === 'list' ? [n.left, n.right] : [n.right, n.left];
      if (l.type !== 'List' || l.elts.length !== 1) return [`Array.from({ length: ${ex(c, 1)} }, () => ${ex(l, 1)}).flat()`, ATOM];
      return [`Array(${ex(c, 1)}).fill(${ex(l.elts[0], 1)})`, ATOM];
    }
    if (op === 'Add' && (a === 'list' || b === 'list')) return [`[${[n.left, n.right].map((x) => (x.type === 'List' ? list(x.elts) : `...${ex(x, 1)}`)).filter(Boolean).join(', ')}]`, ATOM];
    if (a === 'set' || b === 'set') {
      const [x, y] = [ex(n.left, 1), ex(n.right, 1)];
      if (op === 'BitOr') return [`new Set([...${x}, ...${y}])`, ATOM];
      if (op === 'BitAnd') return [`new Set([...${x}].filter((item) => ${ex(n.right, 20)}.has(item)))`, ATOM];
      if (op === 'Sub') return [`new Set([...${x}].filter((item) => !${ex(n.right, 20)}.has(item)))`, ATOM];
      stop('This set operation', n);
    }
    if (op === 'BitOr' && a === 'dict') return [`{ ...${ex(n.left, 1)}, ...${ex(n.right, 1)} }`, ATOM];
    if (!OPS[op]) stop(`The ${op} operator`, n);
    const [sign, strength] = OPS[op];
    return [`${ex(n.left, op === 'Pow' ? 15 : strength)} ${sign} ${ex(n.right, op === 'Pow' ? 13 : strength + 1)}`, strength];
  }

  const keyword = (n: Node, id: string) => n.keywords.find((k: Node) => k.arg === id)?.value;
  const ordering = (n: Node): string => {
    const [key, reverse] = [keyword(n, 'key'), keyword(n, 'reverse')];
    help('by');
    return `by(${[key ? fn(key) : reverse ? 'undefined' : '', reverse ? ex(reverse, 1) : ''].filter(Boolean).join(', ')})`;
  };
  const size = (n: Node): string => {
    const kind = kindOf(n);
    return kind === 'dict' ? `Object.keys(${ex(n, 1)}).length` : kind === 'set' ? `${ex(n, 20)}.size` : `${ex(n, 20)}.length`;
  };

  function call(n: Node): Piece {
    const { func: f, args: a } = n;
    const one = () => ex(a[0], 1);
    if (a.some((x: Node) => x.type === 'Starred') && f.type === 'Name' && f.id === 'print') return [`console.log(${list(a)})`, ATOM];
    if (f.type === 'Name' && !functions.has(f.id)) {
      if (classes.has(f.id)) return [`new ${name(f.id)}(${positional(n, classes.get(f.id)!.body.find((m: Node) => m.name === '__init__'), 1)})`, ATOM];
      if (ERRORS.test(f.id)) return [`new Error(${a.length ? one() : ''})`, ATOM];
      switch (f.id) {
        case 'print': return print(n);
        case 'len': return [size(a[0]), ATOM];
        case 'str': if (a[0]?.type === 'Name' && caught.includes(a[0].id)) return [`${name(a[0].id)}.message`, ATOM]; return [a.length ? `String(${one()})` : '""', ATOM];
        case 'int': if (a[1]) return [`parseInt(${one()}, ${ex(a[1], 1)})`, ATOM]; return [!a.length ? '0' : kindOf(a[0]) === 'num' ? `Math.trunc(${one()})` : kindOf(a[0]) === 'str' ? `Number(${one()})` : `Math.trunc(Number(${one()}))`, ATOM];
        case 'float': if (str(a[0]) && /^-?inf/.test(a[0].value)) return [a[0].value[0] === '-' ? '-Infinity' : 'Infinity', a[0].value[0] === '-' ? 14 : ATOM]; return [`Number(${one()})`, ATOM];
        case 'bool': return [`Boolean(${truth(a[0], 1)})`, ATOM];
        case 'abs': return [`Math.abs(${one()})`, ATOM];
        case 'round': if (a[1]) return [`Number(${ex(a[0], 20)}.toFixed(${ex(a[1], 1)}))`, ATOM]; note('Python rounds halves to the nearest even number. Math.round() rounds them up.'); return [`Math.round(${one()})`, ATOM];
        case 'min': case 'max': {
          const key = keyword(n, 'key');
          const items = a.length === 1 ? array(a[0]) : `[${list(a)}]`;
          if (key) return [`[...${a.length === 1 ? ex(a[0], 1) : items}].sort(${help('by')}(${fn(key)}${f.id === 'max' ? ', true' : ''}))[0]`, ATOM];
          const some = a.length === 1 ? a[0] : a[0];
          if (kindOf(some) === 'str' && a.length > 1) stop(`${f.id}() on text`, n);
          const fallback = keyword(n, 'default');
          if (fallback) return [`${ex(a[0], 20)}.length ? Math.${f.id}(...${ex(a[0], 1)}) : ${ex(fallback, 1)}`, 2];
          return [`Math.${f.id}(${a.length === 1 ? `...${/^\[\.\.\./.test(items) ? ex(a[0], 1) : items}` : list(a)})`, ATOM];
        }
        case 'sum': help('sum'); return [`sum(${[array(a[0], 1), ...(a[1] ? [ex(a[1], 1)] : [])].join(', ')})`, ATOM];
        case 'sorted': return [`[...${kindOf(a[0]) === 'dict' ? iterate(a[0], 1) : ex(a[0], 1)}].sort(${ordering(n)})`, ATOM];
        case 'reversed': return [`[...${ex(a[0], 1)}].reverse()`, ATOM];
        case 'list': case 'tuple': { if (!a.length) return ['[]', ATOM]; const fresh = a[0].type === 'Call' && /^(range|map|filter|zip|enumerate|reversed|sorted)$/.test(a[0].func.id) || a[0].type === 'GeneratorExp' || /^(items|keys|values)$/.test(a[0].func?.attr); return [fresh ? iterate(a[0], 20) : `[...${iterate(a[0]) }]`, ATOM]; }
        case 'set': return [a.length ? `new Set(${kindOf(a[0]) === 'dict' ? iterate(a[0]) : one()})` : 'new Set()', ATOM];
        case 'dict': if (n.keywords.length) return [`{ ${[...a.map((x: Node) => `...${ex(x, 1)}`), ...n.keywords.map((k: Node) => `${k.arg}: ${ex(k.value, 1)}`)].join(', ')} }`, ATOM]; return [a.length ? (kindOf(a[0]) === 'dict' ? `{ ...${one()} }` : `Object.fromEntries(${one()})`) : '{}', ATOM];
        case 'range': help('range'); return [`range(${a.length === 1 ? `0, ${one()}` : list(a)})`, ATOM];
        case 'enumerate': return [iterate(n, 20), ATOM];
        case 'zip': help('zip'); return [`zip(${a.map((x: Node) => array(x, 1)).join(', ')})`, ATOM];
        case 'map': return [`${array(a[1])}.map(${call1(a[0])})`, ATOM];
        case 'filter': return [`${array(a[1])}.filter(${a[0].kind === 'NoneType' ? 'Boolean' : call1(a[0])})`, ATOM];
        case 'any': case 'all': {
          const m = f.id === 'any' ? 'some' : 'every';
          if (a[0].type === 'GeneratorExp' && a[0].generators.length === 1 && !a[0].generators[0].ifs.length && a[0].generators[0].iter.func?.id !== 'range') { const g = a[0].generators[0]; return [`${iterate(g.iter, 20)}.${m}((${pattern(g.target)}) => ${truth(a[0].elt, 1)})`, ATOM]; }
          return [`${array(a[0])}.${m}(Boolean)`, ATOM];
        }
        case 'chr': return [`String.fromCharCode(${one()})`, ATOM];
        case 'ord': return [`${ex(a[0], 20)}.charCodeAt(0)`, ATOM];
        case 'pow': return [`${ex(a[0], 15)} ** ${ex(a[1], 13)}`, 13];
        case 'divmod': return [`[Math.floor(${ex(a[0], 12)} / ${ex(a[1], 13)}), ${ex(a[0], 12)} % ${ex(a[1], 13)}]`, ATOM];
        case 'isinstance': return isinstance(a[0], a[1], n);
        case 'callable': return [`typeof ${ex(a[0], 14)} === "function"`, 8];
        case 'super': return ['super', ATOM];
        case 'input': case 'open': case 'type': case 'getattr': case 'setattr': case 'hasattr': case 'iter': case 'next': case 'repr': case 'format': case 'eval': case 'exec': case 'hash': case 'id': case 'vars': case 'bin': case 'hex': case 'frozenset': case 'bytes': stop(`${f.id}()`, n);
      }
    }
    if (f.type === 'Name') return [`${name(f.id)}(${positional(n, functions.get(f.id), 0)})`, ATOM];
    if (f.type !== 'Attribute') return [`${ex(f, 20)}(${list(a)})`, ATOM];

    const o = f.value;
    const m = f.attr;
    if (o.type === 'Call' && o.func.id === 'super') return [m === '__init__' ? `super(${list(a)})` : `super.${m}(${list(a)})`, ATOM];
    if (o.id === 'math') {
      const known: Record<string, string> = { sqrt: 'sqrt', floor: 'floor', ceil: 'ceil', trunc: 'trunc', fabs: 'abs', sin: 'sin', cos: 'cos', tan: 'tan', atan: 'atan', atan2: 'atan2', exp: 'exp', log10: 'log10', log2: 'log2', hypot: 'hypot', pow: 'pow' };
      if (m === 'log') return [a[1] ? `Math.log(${one()}) / Math.log(${ex(a[1], 1)})` : `Math.log(${one()})`, a[1] ? 12 : ATOM];
      if (m === 'isqrt') return [`Math.floor(Math.sqrt(${one()}))`, ATOM];
      if (known[m]) return [`Math.${known[m]}(${list(a)})`, ATOM];
      stop(`math.${m}()`, n);
    }
    if (o.id === 'json') {
      if (m === 'loads') return [`JSON.parse(${one()})`, ATOM];
      if (m === 'dumps') { const space = keyword(n, 'indent'); return [`JSON.stringify(${one()}${space ? `, null, ${ex(space, 1)}` : ''})`, ATOM]; }
    }
    if (o.id === 'random') {
      if (m === 'random') return ['Math.random()', ATOM];
      if (m === 'randint') return [`Math.floor(Math.random() * (${ex(a[1], 11)} - ${ex(a[0], 12)} + 1)) + ${ex(a[0], 12)}`, 11];
      if (m === 'choice') return [`${ex(a[0], 20)}[Math.floor(Math.random() * ${ex(a[0], 20)}.length)]`, ATOM];
      stop(`random.${m}()`, n);
    }
    const self = ex(o, 20);
    const kind = kindOf(o);
    if (classes.has(o.id) || (methods.has(m) && !kind)) return [`${self}.${m}(${positional(n, [...classes.values()].flatMap((c) => c.body).find((x: Node) => x.name === m), 1)})`, ATOM];
    if (kind === 'set') {
      const sets: Record<string, () => Piece> = {
        add: () => [`${self}.add(${one()})`, ATOM], remove: () => [`${self}.delete(${one()})`, ATOM], discard: () => [`${self}.delete(${one()})`, ATOM], clear: () => [`${self}.clear()`, ATOM], copy: () => [`new Set(${self})`, ATOM],
        update: () => [`${array(a[0])}.forEach((item) => ${self}.add(item))`, ATOM], union: () => [`new Set([...${self}, ...${one()}])`, ATOM], intersection: () => [`new Set([...${self}].filter((item) => ${ex(a[0], 20)}.has(item)))`, ATOM],
      };
      return sets[m] ? sets[m]() : stop(`${m}() on a set`, n);
    }
    switch (m) {
      case 'items': return [`Object.entries(${ex(o, 1)})`, ATOM];
      case 'keys': return [`Object.keys(${ex(o, 1)})`, ATOM];
      case 'values': return [`Object.values(${ex(o, 1)})`, ATOM];
      case 'get': { const at = str(a[0]) && /^[A-Za-z_]\w*$/.test(a[0].value) ? `${self}.${a[0].value}` : `${self}[${one()}]`; return [`${at} ?? ${a[1] ? ex(a[1], 4) : 'null'}`, 3]; }
      case 'setdefault': return [`(${self}[${one()}] ??= ${a[1] ? ex(a[1], 1) : 'null'})`, ATOM];
      case 'append': case 'add': return [`${self}.push(${one()})`, ATOM];
      case 'extend': return [`${self}.push(...${one()})`, ATOM];
      case 'pop': if (kind === 'dict') return stop('pop() on a dictionary used as a value. Read the key first, then use del', n); if (!a.length) return [`${self}.pop()`, ATOM]; return [a[0].value === '0' ? `${self}.shift()` : `${self}.splice(${one()}, 1)[0]`, ATOM];
      case 'insert': return [a[0].value === '0' ? `${self}.unshift(${ex(a[1], 1)})` : `${self}.splice(${one()}, 0, ${ex(a[1], 1)})`, ATOM];
      case 'remove': return [`${self}.splice(${self}.indexOf(${one()}), 1)`, ATOM];
      case 'clear': if (kind === 'dict') stop('clear() on a dictionary', n); return [`${self}.length = 0`, 1];
      case 'copy': return [kind === 'dict' ? `{ ...${self} }` : `[...${self}]`, ATOM];
      case 'update': return [`Object.assign(${self}, ${one()})`, ATOM];
      case 'index': case 'find': return [`${self}.indexOf(${list(a)})`, ATOM];
      case 'count': return [kind === 'str' ? `(${self}.split(${one()}).length - 1)` : `${array(o)}.filter((item) => item === ${ex(a[0], 9)}).length`, ATOM];
      case 'sort': return [`${self}.sort(${ordering(n)})`, ATOM];
      case 'reverse': return [`${self}.reverse()`, ATOM];
      case 'join': { const items = a[0]; const g = kindOf(items) === 'str' || kindOf(items) === 'set' || !kindOf(items) ? array(items) : ex(items, 20); return [`${g}.join(${ex(o, 1)})`, ATOM]; }
      case 'split': return [a.length ? `${self}.split(${one()})` : `${self}.trim().split(/\\s+/)`, ATOM];
      case 'splitlines': return [`${self}.split("\\n")`, ATOM];
      case 'strip': case 'lstrip': case 'rstrip': if (a.length) stop(`${m}() with characters`, n); return [`${self}.${{ strip: 'trim', lstrip: 'trimStart', rstrip: 'trimEnd' }[m as 'strip']}()`, ATOM];
      case 'upper': return [`${self}.toUpperCase()`, ATOM];
      case 'lower': return [`${self}.toLowerCase()`, ATOM];
      case 'capitalize': return [`(${self}.charAt(0).toUpperCase() + ${self}.slice(1).toLowerCase())`, ATOM];
      case 'title': return [`${self}.toLowerCase().replace(/\\b[a-z]/g, (c) => c.toUpperCase())`, ATOM];
      case 'replace': return [`${self}.replaceAll(${list(a)})`, ATOM];
      case 'startswith': return [`${self}.startsWith(${one()})`, ATOM];
      case 'endswith': return [`${self}.endsWith(${one()})`, ATOM];
      case 'rjust': return [`${self}.padStart(${list(a)})`, ATOM];
      case 'ljust': return [`${self}.padEnd(${list(a)})`, ATOM];
      case 'zfill': return [`${self}.padStart(${one()}, "0")`, ATOM];
      case 'isdigit': return [`/^\\d+$/.test(${ex(o, 1)})`, ATOM];
      case 'isalpha': return [`/^\\p{L}+$/u.test(${ex(o, 1)})`, ATOM];
      case 'isalnum': return [`/^[\\p{L}\\d]+$/u.test(${ex(o, 1)})`, ATOM];
      case 'isupper': return [`(${self} !== ${self}.toLowerCase() && ${self} === ${self}.toUpperCase())`, ATOM];
      case 'islower': return [`(${self} !== ${self}.toUpperCase() && ${self} === ${self}.toLowerCase())`, ATOM];
    }
    return stop(`${m}()`, n);
  }
  // Array methods pass extra arguments, so a plain name is wrapped when that could matter.
  const call1 = (f: Node) => { const code = fn(f); return f.type === 'Lambda' || /=>/.test(code) || /^(String|Number|Math\.abs)$/.test(code) ? code : `(item) => ${code}(item)`; };

  function positional(n: Node, def: Node | undefined, skip: number): string {
    if (!n.keywords.length) return list(n.args);
    if (!def) stop('Named arguments to a function that is not in this code', n);
    const params = def!.args.args.slice(skip && def!.decorator_list.some((d: Node) => d.id === 'staticmethod') ? 0 : skip).map((p: Node) => p.arg);
    const out: string[] = n.args.map((x: Node) => ex(x, 1));
    for (const k of n.keywords) { const at = params.indexOf(k.arg); if (at < 0) stop(`The named argument ${k.arg || '**'}`, n); out[at] = ex(k.value, 1); }
    return Array.from(out, (x) => x ?? 'undefined').join(', ');
  }
  function print(n: Node): Piece {
    const [sep, end] = [keyword(n, 'sep'), keyword(n, 'end')];
    if (end) stop('print() with end. Build the whole line first, then print it', n);
    if (keyword(n, 'file')) stop('print() to a file', n);
    if (sep) return [`console.log([${list(n.args)}].join(${ex(sep, 1)}))`, ATOM];
    return [`console.log(${n.args.map((x: Node) => (x.type === 'Name' && caught.includes(x.id) ? message(x) : x.type === 'Starred' ? list([x]) : isObject(x) ? `String(${ex(x, 1)})` : ex(x, 1))).join(', ')})`, ATOM];
  }
  const isObject = (x: Node) => x.type === 'Name' && instances.has(x.id);
  const prints = (id: string): boolean => { const c = classes.get(id); return Boolean(c && (c.body.some((m: Node) => m.name === '__str__') || c.bases.some((b: Node) => prints(b.id)))); };
  const instances = new Set<string>();
  walk(tree, (n) => { if (n.type === 'Assign' && n.value.type === 'Call' && prints(n.value.func.id)) n.targets.forEach((t: Node) => t.type === 'Name' && instances.add(t.id)); });

  function isinstance(value: Node, type: Node, n: Node): Piece {
    if (type.type === 'Tuple') {
      const ids = unique(type.elts.map((t: Node) => isinstance(value, t, n)[0]) as string[]);
      return [ids.join(' || '), ids.length > 1 ? 3 : 8];
    }
    const v = ex(value, 14);
    switch (type.id) {
      case 'str': return [`typeof ${v} === "string"`, 8];
      case 'int': return [`Number.isInteger(${ex(value, 1)})`, ATOM];
      case 'float': return [`typeof ${v} === "number"`, 8];
      case 'bool': return [`typeof ${v} === "boolean"`, 8];
      case 'list': case 'tuple': return [`Array.isArray(${ex(value, 1)})`, ATOM];
      case 'dict': return [`${v}?.constructor === Object`, 8];
      case 'set': return [`${v} instanceof Set`, 9];
    }
    if (classes.has(type.id)) return [`${v} instanceof ${name(type.id)}`, 9];
    return stop('isinstance() with this type', n);
  }

  function args(a: Node, skip = 0): string {
    if (a.kwarg) stop('**kwargs', a.kwarg);
    if (a.kwonlyargs?.length || a.posonlyargs?.length) stop('Keyword-only parameters', a.kwonlyargs[0] || a.posonlyargs[0]);
    const offset = a.args.length - a.defaults.length;
    return [...a.args.map((p: Node, i: number) => `${name(p.arg)}${i >= offset ? ` = ${ex(a.defaults[i - offset], 1)}` : ''}`).slice(skip), ...(a.vararg ? [`...${name(a.vararg.arg)}`] : [])].join(', ');
  }

  /* ---------- where each name is declared ---------- */
  // Maps a statement list to the names it must declare first, and marks assignments that can declare by themselves.
  const first = new Map<Node, string[]>();
  const declares = new Map<Node, 'const' | 'let'>();
  const loopOwn = new Map<Node, 'const' | 'let'>();
  const lists = (s: Node): Node[][] => [s.body, s.orelse, s.finalbody, ...(s.handlers || []).map((h: Node) => h.body)].filter((l) => Array.isArray(l) && l.length);
  // A function or a bracket loop can have its own variable with the same name. That one does not count.
  const ownNames = (n: Node): Set<string> => {
    const own = new Set<string>([...n.args.args.map((a: Node) => a.arg), ...(n.args.vararg ? [n.args.vararg.arg] : [])]);
    const shared = new Set<string>();
    walk(n.body, (x) => {
      if (x.type === 'Global' || x.type === 'Nonlocal') x.names.forEach((y: string) => shared.add(y));
      if (/^(Assign|AnnAssign|AugAssign|For)$/.test(x.type)) (x.targets || [x.target]).flatMap(targets).forEach((y: string) => own.add(y));
      if (isScope(x) || /Comp$|GeneratorExp/.test(x.type)) return false;
    });
    shared.forEach((y) => own.delete(y));
    return own;
  };
  const mentions = (s: Node, id: string): boolean => {
    let hit = false;
    walk(s, (n) => {
      if ((n.type === 'Name' && n.id === id) || (n.type === 'FunctionDef' && n.name === id)) hit = true;
      if ((n.type === 'FunctionDef' || n.type === 'Lambda') && ownNames(n).has(id)) return false;
      if (/Comp$|GeneratorExp/.test(n.type) && n.generators.some((g: Node) => targets(g.target).includes(id))) { if (mentions(n.generators[0].iter, id)) hit = true; return false; }
    });
    return hit;
  };
  const headMentions = (s: Node, id: string) => Object.entries(s).some(([k, v]) => !['body', 'orelse', 'finalbody', 'handlers'].includes(k) && v && typeof v === 'object' && mentions(v, id));

  function plan(body: Node[], params: string[]) {
    const assigned = new Map<string, number>();
    const skip = new Set(params);
    const isLoopVar = new Map<string, Node[]>();
    walk(body, (n) => {
      if (n.type === 'Global' || n.type === 'Nonlocal') n.names.forEach((x: string) => skip.add(x));
      if (n.type === 'FunctionDef' || n.type === 'ClassDef') return false;
      if (n.type === 'Lambda' || /Comp$|GeneratorExp/.test(n.type)) return false;
      const add = (id: string, count = 1) => assigned.set(id, (assigned.get(id) || 0) + count);
      if (n.type === 'Assign') n.targets.flatMap(targets).forEach((x: string) => add(x));
      if (n.type === 'AnnAssign' && n.value) targets(n.target).forEach((x) => add(x));
      if (n.type === 'AugAssign') targets(n.target).forEach((x) => add(x, 2));
      if (n.type === 'For') targets(n.target).forEach((x) => { add(x, 0); isLoopVar.set(x, [...(isLoopVar.get(x) || []), n]); });
    });
    // A nested function may also change a name that belongs here.
    walk(body, (n) => { if (n.type === 'Nonlocal' || n.type === 'Global') n.names.forEach((x: string) => assigned.has(x) && assigned.set(x, 9)); });
    for (const [id, count] of assigned) {
      if (skip.has(id)) continue;
      const loops = isLoopVar.get(id) || [];
      const place = (items: Node[], inLoop: boolean, outer: Node[] | null): void => {
        const with_ = items.filter((s) => mentions(s, id));
        // Every mention is inside for loops that set the name themselves.
        if (loops.length && with_.every((s) => loops.includes(s) && !mentions(s.iter, id)) && count === 0) { with_.forEach((s) => loopOwn.set(s, 'const')); return; }
        const s = with_[0];
        const simple = (s.type === 'Assign' && s.targets.length === 1 && targets(s.targets[0]).includes(id) && !mentions(s.value, id)) || (s.type === 'AnnAssign' && s.target.id === id && s.value);
        if (simple) {
          const names = targets(s.targets?.[0] || s.target);
          if (names.length > 1) { first.set(items, [...(first.get(items) || []), id]); return; }
          declares.set(s, count > 1 || loops.length ? 'let' : 'const'); return;
        }
        if (with_.length === 1 && !headMentions(s, id) && !isScope(s)) {
          const inside = lists(s).filter((l) => l.some((x) => mentions(x, id)));
          const loop = /^(For|While)$/.test(s.type);
          if (inside.length === 1) return place(inside[0], loop, loop ? items : outer && inLoop ? outer : items);
        }
        // Declared inside a loop body, the name would reset on every turn.
        const at = inLoop && outer ? outer : items;
        first.set(at, unique([...(first.get(at) || []), id]));
      };
      place(body, false, null);
    }
  }

  /* ---------- statements ---------- */
  const indent = (lines: string[]) => lines.flatMap((l) => l.split('\n')).map((l) => (l ? `  ${l}` : l));
  const braces = (head: string, lines: string[]) => [`${head} {`, ...indent(lines), '}'];

  function block(items: Node[], from = 0): string[] {
    const out: string[] = [];
    let waiting = first.get(items) || [];
    let previous = from;
    items.forEach((s, i) => {
      const above = comments.find((c) => !c.used && c.line >= previous)?.line ?? Infinity;
      if (i && Math.min(above, s.line) - previous > 1 && out[out.length - 1] !== '') out.push('');
      comments.filter((c) => !c.used && c.line >= previous && c.line <= s.line).forEach((c) => { c.used = true; out.push(`// ${c.text}`); });
      const need = waiting.filter((id) => mentions(s, id));
      if (need.length) {
        const whole = s.type === 'Assign' && s.targets.length === 1 && s.targets[0].type === 'Tuple' ? targets(s.targets[0]) : [];
        if (whole.length && whole.every((x) => need.includes(x)) && whole.length === s.targets[0].elts.length && !whole.some((x) => mentions(s.value, x))) { declares.set(s, 'let'); } else out.push(`let ${need.map(name).join(', ')};`);
        waiting = waiting.filter((id) => !need.includes(id));
      }
      out.push(...statement(s));
      previous = s.end;
    });
    return out;
  }
  const doc = (body: Node[]): [string[], Node[]] => {
    const s = body[0];
    if (s?.type !== 'Expr' || !str(s.value)) return [[], body];
    const lines = s.value.value.trim().split('\n').map((l: string) => l.trim());
    return [lines.length === 1 ? [`/** ${lines[0]} */`] : ['/**', ...lines.map((l: string) => ` * ${l}`.trimEnd()), ' */'], body.slice(1)];
  };

  function define(s: Node, kind: 'function' | 'method' | 'static'): string[] {
    const decorators = s.decorator_list.map((d: Node) => d.id || d.attr || d.func?.id);
    const extra = decorators.filter((d: string) => !['staticmethod', 'property', 'classmethod'].includes(d));
    if (extra.length || decorators.includes('classmethod')) stop(`The @${extra[0] || 'classmethod'} decorator`, s);
    const [about, body] = doc(s.body);
    const params = [...s.args.args.map((a: Node) => a.arg), ...(s.args.vararg ? [s.args.vararg.arg] : [])];
    plan(body, params);
    const isStatic = decorators.includes('staticmethod');
    const id = s.name === '__init__' ? 'constructor' : s.name === '__str__' || s.name === '__repr__' ? 'toString' : s.name;
    if (kind !== 'function' && /^__/.test(s.name) && !/^__(init|str|repr)__$/.test(s.name)) stop(`The special method ${s.name}`, s);
    const head = kind === 'function' ? `function ${name(id)}` : `${isStatic ? 'static ' : decorators.includes('property') ? 'get ' : ''}${id}`;
    return [...about, ...braces(`${head}(${args(s.args, kind === 'function' || isStatic ? 0 : 1)})`, block(body, s.line))];
  }

  function statement(s: Node): string[] {
    const word = declares.get(s);
    switch (s.type) {
      case 'Pass': case 'Global': case 'Nonlocal': return [];
      case 'Import': case 'ImportFrom': {
        const ids = s.type === 'Import' ? s.names.map((x: Node) => (x.asname ? 'as' : x.name)) : [s.module];
        if (s.type === 'ImportFrom' && !/^(typing|__future__)$/.test(s.module)) stop(`"from ${s.module} import". Use "import ${s.module}"`, s);
        ids.forEach((id: string) => { if (!/^(math|random|json|typing|__future__)$/.test(id)) stop(`The ${id === 'as' ? s.names[0].name : id} module`, s); });
        return [];
      }
      case 'Expr': {
        if (s.value.type === 'Constant') return str(s.value) ? [`/* ${s.value.value.trim()} */`] : [];
        if (s.value.type === 'Call' && s.value.func.attr === 'pop' && kindOf(s.value.func.value) === 'dict') return [`delete ${ex(s.value.func.value, 20)}[${ex(s.value.args[0], 1)}];`];
        return [`${ex(s.value)};`];
      }
      case 'Assign': return assign(s, word);
      case 'AnnAssign': if (!s.value) return []; return [`${word ? `${word} ` : ''}${target(s.target)} = ${ex(s.value)};`];
      case 'AugAssign': {
        const op = s.op.type;
        const t = target(s.target);
        if (op === 'FloorDiv') return [`${t} = Math.floor(${t} / ${ex(s.value, 13)});`];
        if (op === 'Add' && (kindOf(s.target) === 'list' || kindOf(s.value) === 'list')) return [`${t}.push(${s.value.type === 'List' ? list(s.value.elts) : `...${ex(s.value, 1)}`});`];
        if (op === 'Mult' && /^(str|list)$/.test(kindOf(s.target))) return [`${t} = ${ex({ type: 'BinOp', op: s.op, left: s.target, right: s.value, line: s.line })};`];
        if (kindOf(s.target) === 'set') return [`${t} = ${ex({ type: 'BinOp', op: s.op, left: s.target, right: s.value, line: s.line })};`];
        if (!OPS[op]) stop('This operator', s);
        if (s.value.value === '1' && (op === 'Add' || op === 'Sub')) return [`${t}${op === 'Add' ? '++' : '--'};`];
        return [`${t} ${OPS[op][0]}= ${ex(s.value)};`];
      }
      case 'Return': return [s.value ? `return ${ex(s.value)};` : 'return;'];
      case 'If': {
        const t = s.test;
        if (t.type === 'Compare' && t.left.id === '__name__') return block(s.body, s.line);
        const out = braces(`if (${truth(t)})`, block(s.body, s.line));
        if (!s.orelse.length) return out;
        if (s.orelse.length === 1 && s.orelse[0].type === 'If' && !first.get(s.orelse)?.length) { const rest = block(s.orelse, s.body[s.body.length - 1].end); while (rest[0]?.startsWith('//')) out.splice(out.length - 1, 0, `  ${rest.shift()}`); out[out.length - 1] = `} else ${rest[0]}`; return [...out, ...rest.slice(1)]; }
        out[out.length - 1] = '} else {';
        return [...out, ...indent(block(s.orelse, s.body[s.body.length - 1].end)), '}'];
      }
      case 'While': if (s.orelse.length) stop('else on a loop', s); return braces(`while (${truth(s.test)})`, block(s.body, s.line));
      case 'For': return loopOver(s);
      case 'Break': return ['break;'];
      case 'Continue': return ['continue;'];
      case 'FunctionDef': return [...define(s, 'function'), ''];
      case 'AsyncFunctionDef': return stop('Async code', s);
      case 'ClassDef': return [...classOf(s), ''];
      case 'Raise': {
        if (!s.exc) { if (!caught.length) stop('raise without an error', s); return [`throw ${name(caught[caught.length - 1])};`]; }
        if (s.exc.type === 'Name' && ERRORS.test(s.exc.id)) return ['throw new Error();'];
        return [`throw ${ex(s.exc)};`];
      }
      case 'Try': return attempt(s);
      case 'Delete': return s.targets.map((t: Node) => { if (t.type !== 'Subscript') stop('del on a name', s); const kind = kindOf(t.value); if (kind === 'list') return `${ex(t.value, 20)}.splice(${ex(t.slice, 1)}, 1);`; return `delete ${ex(t.value, 20)}[${ex(t.slice, 1)}];`; });
      case 'Assert': return [`if (!${truth(s.test, 14)}) throw new Error(${s.msg ? ex(s.msg, 1) : ''});`];
      case 'With': return stop('with blocks', s);
      case 'Match': return stop('match statements', s);
      default: return stop(`"${s.type}"`, s);
    }
  }
  const target = (t: Node): string => (t.type === 'Subscript' ? (t.slice.type === 'Slice' ? stop('Assigning to a slice', t) : subscript(t, true)[0]) : t.type === 'Tuple' || t.type === 'List' ? `[${t.elts.map((e: Node) => (e.type === 'Starred' ? `...${target(e.value)}` : target(e))).join(', ')}]` : ex(t));

  function assign(s: Node, word?: string): string[] {
    const isFunction = s.value.type === 'Lambda';
    if (s.targets.length > 1) {
      const out = [`${target(s.targets[s.targets.length - 1])} = ${ex(s.value)};`];
      for (let i = s.targets.length - 2; i >= 0; i -= 1) out.push(`${target(s.targets[i])} = ${target(s.targets[s.targets.length - 1])};`);
      return out;
    }
    const t = s.targets[0];
    return [`${word ? `${word} ` : ''}${target(t)} = ${isFunction ? lambda(s.value) : ex(s.value)};`];
  }

  function loopOver(s: Node): string[] {
    if (s.orelse.length) stop('else on a loop', s);
    const own = loopOwn.has(s);
    const it = s.iter;
    const body = () => block(s.body, s.line);
    if (it.type === 'Call' && it.func.id === 'range' && !functions.has('range') && s.target.type === 'Name') {
      const id = name(s.target.id);
      const [from, to, step] = it.args.length === 1 ? [null, it.args[0], null] : it.args;
      const by = step ? (step.type === 'UnaryOp' ? -Number(step.operand.value) : Number(step.value)) : 1;
      if (!Number.isInteger(by) || !by) stop('range() with a variable step', it);
      let end = ex(to, 10);
      // range() reads its end once. Keep it in a name if the loop could change it.
      let pre: string[] = [];
      const simple = to.type === 'Constant' || (to.type === 'UnaryOp') || !writes(s.body, to);
      if (!simple) { const fixed = ['end', 'limit', 'stopAt'].find((x) => !used.has(x)) || 'loopEnd'; used.add(fixed); pre = [`const ${fixed} = ${ex(to)};`]; end = fixed; }
      if (!own) note('After a counting loop, Python keeps the last value used. JavaScript moves one step past it.');
      const upTo = by > 0 && !pre.length && to.type === 'BinOp' && to.op.type === 'Add' && to.right.value === '1';
      if (upTo) end = ex(to.left, 10);
      const keeps = writes(s.body, s.target);
      if (keeps) stop('Changing the loop variable inside a range() loop', s);
      return [...pre, ...braces(`for (${own ? 'let ' : ''}${id} = ${from ? ex(from, 1) : '0'}; ${id} ${by > 0 ? (upTo ? '<=' : '<') : '>'} ${end}; ${by === 1 ? `${id}++` : by === -1 ? `${id}--` : `${id} ${by > 0 ? '+' : '-'}= ${Math.abs(by)}`})`, body())];
    }
    const head = pattern(s.target);
    return braces(`for (${own ? 'const ' : ''}${head} of ${iterate(it)})`, body());
  }
  const writes = (body: Node, value: Node) => {
    const ids = new Set<string>(); walk(value, (n) => { if (n.type === 'Name') ids.add(n.id); if (n.type === 'Attribute') ids.add(`.${n.attr}`); });
    let hit = false;
    walk(body, (n) => {
      if (/^(Assign|AugAssign|AnnAssign|For)$/.test(n.type)) (n.targets || [n.target]).forEach((t: Node) => { targets(t).forEach((x) => ids.has(x) && (hit = true)); if (t.type === 'Attribute' && ids.has(`.${t.attr}`)) hit = true; });
      if (n.type === 'Call' && n.func.type === 'Attribute' && /^(append|pop|insert|remove|extend|clear|add|discard)$/.test(n.func.attr)) walk(n.func.value, (x) => { if (x.type === 'Name' && ids.has(x.id)) hit = true; });
      if (n.type === 'Delete') walk(n, (x) => { if (x.type === 'Name' && ids.has(x.id)) hit = true; });
    });
    return hit;
  };

  function attempt(s: Node): string[] {
    if (s.orelse.length) stop('else on a try block', s);
    const out = braces('try', block(s.body, s.line));
    if (s.handlers.length) {
      const id = s.handlers.find((h: Node) => h.name)?.name || 'error';
      out[out.length - 1] = `} catch (${name(id)}) {`;
      const plain = (h: Node) => !h.catches || (h.catches.type === 'Name' && !classes.has(h.catches.id));
      if (s.handlers.length === 1 && plain(s.handlers[0])) {
        const t = s.handlers[0].catches;
        if (t && !/^(Exception|BaseException)$/.test(t.id)) note(`This catches every error. Python only catches ${t.id}. Some Python errors, such as dividing by zero, do not happen in JavaScript at all.`);
        caught.push(id); out.push(...indent(block(s.handlers[0].body, s.handlers[0].line))); caught.pop();
      } else {
        let open = 'if';
        s.handlers.forEach((h: Node, i: number) => {
          caught.push(id);
          const lines = indent(block(h.body, h.line)); caught.pop();
          const last = i === s.handlers.length - 1;
          if (plain(h) && !last) stop('Telling built-in errors apart. Use one except block, or your own error classes', h);
          if (plain(h)) out.push(...indent([open === 'if' ? '{' : '} else {', ...lines]));
          else { const types = h.catches.type === 'Tuple' ? h.catches.elts : [h.catches]; out.push(...indent([`${open === 'if' ? '' : '} else '}if (${types.map((t: Node) => (classes.has(t.id) ? `${name(id)} instanceof ${name(t.id)}` : stop('Mixing built-in and own error classes', h))).join(' || ')}) {`, ...lines])); }
          open = 'else';
          if (last && !plain(h)) out.push(...indent(['} else {', `  throw ${name(id)};`]));
          if (h.name && h.name !== id) stop('Different names for the error in each except block', h);
        });
        out.push('  }');
      }
      out.push('}');
    }
    if (s.finalbody.length) { out[out.length - 1] = '} finally {'; out.push(...indent(block(s.finalbody, s.finalbody[0].line)), '}'); }
    return out;
  }

  function classOf(s: Node): string[] {
    if (s.decorator_list.length) stop('A decorated class', s);
    if (s.bases.length > 1) stop('A class with several parents', s);
    const base = s.bases[0] ? (ERRORS.test(s.bases[0].id) && !classes.has(s.bases[0].id) ? 'Error' : ex(s.bases[0])) : '';
    const [about, body] = doc(s.body);
    const out: string[] = [];
    for (const m of body) {
      comments.filter((c) => !c.used && c.line <= m.line && c.line >= s.line).forEach((c) => { c.used = true; out.push(`// ${c.text}`); });
      if (m.type === 'FunctionDef') out.push(...(out.length ? [''] : []), ...define(m, 'method'));
      else if (m.type === 'Assign' && m.targets[0].type === 'Name') { out.push(`static ${m.targets[0].id} = ${ex(m.value)};`); note('Class values are static in JavaScript. Read them through the class name, not through "this".'); } else if (m.type !== 'Pass') stop('This kind of class content', m);
    }
    return [...about, ...braces(`class ${name(s.name)}${base ? ` extends ${base}` : ''}`, out)];
  }

  /* ---------- whole program ---------- */
  plan(tree.body, []);
  const lines = block(tree.body, 1);
  comments.filter((c) => !c.used).forEach((c) => lines.push(`// ${c.text}`));
  const head = [...helpers].flatMap((h) => [...HELPERS[h].split('\n'), '']);
  const code = [...head, ...lines].join('\n').replace(/\n{3,}/g, '\n\n').replace(/\{\n\n/g, '{\n').replace(/\n\n(\s*\})/g, '\n$1').trim();
  return { code: `${code}\n`, notes: unique(notes) };
}
