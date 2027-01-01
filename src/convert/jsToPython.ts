import { parse } from 'acorn';
import { ATOM, NotCovered, unique, wrap, type Kind, type Node, type Piece, type Result } from './shared.ts';

// Names that mean something in Python, or that the output itself calls.
const TAKEN = new Set(
  ('False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield self ' +
    'abs all any bool chr dict enumerate filter float int isinstance len list map max min next ord print range reversed round set sorted str sum super tuple type zip math json random functools').split(' '),
);
const BINARY: Record<string, [string, number]> = {
  '**': ['**', 14], '*': ['*', 12], '/': ['/', 12], '%': ['%', 12], '+': ['+', 11], '-': ['-', 11], '<<': ['<<', 10], '>>': ['>>', 10],
  '&': ['&', 9], '^': ['^', 8], '|': ['|', 7], '==': ['==', 6], '===': ['==', 6], '!=': ['!=', 6], '!==': ['!=', 6], '<': ['<', 6], '>': ['>', 6], '<=': ['<=', 6], '>=': ['>=', 6],
};
const HELPERS: Record<string, string> = {
  compare_text: 'def compare_text(a, b):\n    return (a > b) - (a < b)',
  index_of: 'def index_of(items, value):\n    if isinstance(items, str):\n        return items.find(value)\n    return items.index(value) if value in items else -1',
};
const LOCALE = 'localeCompare() sorts by language rules. Python compares character codes, so accents and capitals can land elsewhere.';
const ERRORS = new Set(['Error', 'TypeError', 'RangeError', 'SyntaxError', 'ReferenceError']);
const isFunction = (n: Node) => n && /Function/.test(n.type);

function walk(node: Node, visit: (n: Node) => boolean | void) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) return node.forEach((n) => walk(n, visit));
  if (node.type && visit(node) === false) return;
  for (const key in node) if (key !== 'loc' && key !== 'type') walk(node[key], visit);
}
const namesIn = (pattern: Node): string[] => {
  if (!pattern) return [];
  switch (pattern.type) {
    case 'Identifier': return [pattern.name];
    case 'AssignmentPattern': return namesIn(pattern.left);
    case 'RestElement': return namesIn(pattern.argument);
    case 'ArrayPattern': return pattern.elements.flatMap(namesIn);
    case 'ObjectPattern': return pattern.properties.flatMap((p: Node) => namesIn(p.value || p.argument));
    default: return [];
  }
};

export function jsToPython(source: string): Result {
  const comments: { text: string; line: number; used?: boolean }[] = [];
  let tree: Node;
  try {
    tree = parse(source, {
      ecmaVersion: 2022, sourceType: 'module', locations: true,
      onComment: (block, text, _s, _e, start) => {
        text.split('\n').forEach((t, i) => { const clean = block ? t.replace(/^\s*\*+ ?/, '').trim() : t.trim(); if (clean) comments.push({ text: clean, line: start!.line + i }); });
      },
    });
  } catch (error: any) {
    throw new NotCovered(`This is not valid JavaScript: ${error.message.replace(/ \(\d+:\d+\)$/, '')}.`, error.loc?.line || 1);
  }

  const imports = new Set<string>();
  const helpers = new Set<string>();
  const notes: string[] = [];
  const note = (text: string) => { if (!notes.includes(text)) notes.push(text); };
  const stop = (what: string, node: Node): never => { throw new NotCovered(what, node.loc.start.line); };

  /* ---------- a first look at the whole program ---------- */
  const classes = new Set<string>();
  const members = new Set<string>();
  const keys = new Set<string>();
  const kinds = new Map<string, Kind>();
  walk(tree, (n) => {
    if (n.type === 'ClassDeclaration') classes.add(n.id.name);
    if (n.type === 'MethodDefinition' || n.type === 'PropertyDefinition') members.add(n.key.name);
    if (n.type === 'AssignmentExpression' && n.left.type === 'MemberExpression' && n.left.object.type === 'ThisExpression') members.add(n.left.property.name);
    if (n.type === 'ObjectExpression') n.properties.forEach((p: Node) => p.key && keys.add(p.key.name ?? String(p.key.value)));
  });

  const kindName = (n: Node) => (n?.type === 'Identifier' ? n.name : n?.type === 'MemberExpression' && n.object.type === 'ThisExpression' ? `this.${n.property.name}` : '');
  function kindOf(n: Node): Kind {
    if (!n) return '';
    switch (n.type) {
      case 'Literal': return n.value === null ? 'none' : typeof n.value === 'string' ? 'str' : typeof n.value === 'number' ? 'num' : typeof n.value === 'boolean' ? 'bool' : '';
      case 'TemplateLiteral': return 'str';
      case 'ArrayExpression': return 'list';
      case 'ObjectExpression': return 'dict';
      case 'UnaryExpression': return n.operator === '!' ? 'bool' : n.operator === 'typeof' ? 'str' : 'num';
      case 'UpdateExpression': return 'num';
      case 'BinaryExpression': {
        if (/^([<>]=?|[!=]==?|in|instanceof)$/.test(n.operator)) return 'bool';
        if (n.operator !== '+') return 'num';
        const [a, b] = [kindOf(n.left), kindOf(n.right)];
        return a === 'str' || b === 'str' ? 'str' : a === 'num' && b === 'num' ? 'num' : '';
      }
      case 'LogicalExpression': case 'ConditionalExpression': {
        const [a, b] = n.type === 'LogicalExpression' ? [kindOf(n.left), kindOf(n.right)] : [kindOf(n.consequent), kindOf(n.alternate)];
        return a === b ? a : '';
      }
      case 'NewExpression': return n.callee.name === 'Map' ? 'map' : n.callee.name === 'Set' ? 'set' : n.callee.name === 'Array' ? 'list' : '';
      case 'MemberExpression': if (!n.computed && (n.property.name === 'length' || n.property.name === 'size')) return 'num'; return kinds.get(kindName(n)) || '';
      case 'Identifier': return kinds.get(n.name) || '';
      case 'CallExpression': {
        const c = n.callee;
        if (c.type === 'Identifier') return c.name === 'String' ? 'str' : /^(Number|parseInt|parseFloat)$/.test(c.name) ? 'num' : '';
        if (c.type !== 'MemberExpression' || c.computed) return '';
        const m = c.property.name;
        if (c.object.name === 'Math') return 'num';
        if (c.object.name === 'Object' || (c.object.name === 'Array' && m === 'from')) return 'list';
        if (c.object.name === 'JSON') return m === 'stringify' ? 'str' : '';
        if (/^(toUpperCase|toLowerCase|trim|join|repeat|replace|replaceAll|padStart|padEnd|charAt|toFixed|toString|substring)$/.test(m)) return 'str';
        if (/^(map|filter|split|fill|sort|reverse)$/.test(m)) return 'list';
        if (/^(slice|concat)$/.test(m)) return kindOf(c.object);
        if (/^(indexOf|charCodeAt)$/.test(m)) return 'num';
        if (/^(includes|startsWith|endsWith|some|every|has)$/.test(m)) return 'bool';
        return '';
      }
      default: return '';
    }
  }
  const learn = (name: string, kind: Kind) => { if (name && kind && kind !== 'none') kinds.set(name, kinds.has(name) && kinds.get(name) !== kind ? '' : kind); };
  for (let pass = 0; pass < 2; pass += 1) {
    walk(tree, (n) => {
      if (n.type === 'VariableDeclarator' && n.init) learn(kindName(n.id), kindOf(n.init));
      if (n.type === 'AssignmentExpression' && n.operator === '=') learn(kindName(n.left), kindOf(n.right));
      if (n.type === 'PropertyDefinition' && n.value) learn(`this.${n.key.name}`, kindOf(n.value));
      if (n.type === 'AssignmentPattern') learn(kindName(n.left), kindOf(n.right));
    });
  }

  /* ---------- names ---------- */
  const used = new Set<string>();
  walk(tree, (n) => { if (n.type === 'Identifier') used.add(n.name); });
  const name = (raw: string) => {
    let safe = raw.replace(/\$/g, '_');
    if (/^__/.test(safe)) safe = `x${safe}`;
    if (TAKEN.has(safe) || HELPERS[safe]) { do safe += '_'; while (used.has(safe)); }
    return safe;
  };
  let temp = 0;
  const fresh = (base: string) => { let n = base; while (used.has(n) || TAKEN.has(n)) { temp += 1; n = `${base}_${temp}`; } used.add(n); return n; };

  const scopes: { names: Set<string>; module: boolean }[] = [];
  const declaredIn = (body: Node, params: Node[] = []) => {
    const found = new Set(params.flatMap(namesIn));
    walk(body, (n) => {
      if (n.type === 'VariableDeclaration') n.declarations.forEach((d: Node) => namesIn(d.id).forEach((x) => found.add(x)));
      if (n.type === 'FunctionDeclaration' || n.type === 'ClassDeclaration') found.add(n.id.name);
      if (isFunction(n) || n.type === 'ClassBody') return false;
    });
    return found;
  };
  const outerNames = (body: Node, own: Set<string>) => {
    const changed = new Set<string>();
    walk(body, (n) => {
      if (n.type === 'AssignmentExpression') namesIn(n.left).forEach((x) => changed.add(x));
      if (n.type === 'UpdateExpression') namesIn(n.argument).forEach((x) => changed.add(x));
      if (isFunction(n)) return false;
    });
    const lines: string[] = [];
    for (const word of ['global', 'nonlocal'] as const) {
      const list = [...changed].filter((x) => !own.has(x)).filter((x) => { const s = [...scopes].reverse().find((scope) => scope.names.has(x)); return s && s.module === (word === 'global'); });
      if (list.length) lines.push(`${word} ${list.map(name).join(', ')}`);
    }
    return lines;
  };

  /* ---------- expressions ---------- */
  const spans = (n: Node) => n.loc.end.line > n.loc.start.line;
  let before: string[] = []; // statements an expression needs first, such as a named function
  const text = (value: string) => {
    const body = JSON.stringify(value).slice(1, -1).replace(/[\u007f-\uffff]/g, (c) => c);
    return `"${body}"`;
  };
  const ex = (n: Node, needed = 0) => wrap(expr(n), needed);
  const list = (items: Node[]) => items.map((i) => (i === null ? 'None' : i.type === 'SpreadElement' ? `*${ex(i.argument, 7)}` : ex(i, 1))).join(', ');

  function fstring(parts: (string | Node)[]): Piece {
    const inner = parts.map((p) => (typeof p === 'string' ? p : inBraces(p)));
    if (inner.some((p, i) => typeof parts[i] !== 'string' && /["\\{}\n]|^\s/.test(p as string))) {
      // Older Python versions do not allow quotes inside the braces.
      return [parts.map((p, i) => (typeof p === 'string' ? (p ? text(p) : '') : kindOf(p) === 'str' ? ex(p, 11) : `str(${inner[i]})`)).filter(Boolean).join(' + ') || '""', 11];
    }
    const body = parts.map((p, i) => (typeof p === 'string' ? text(p).slice(1, -1).replace(/[{}]/g, '$&$&') : `{${inner[i]}}`)).join('');
    return [`f"${body}"`, ATOM];
  }
  const inBraces = (p: Node) => {
    if (p.type === 'CallExpression' && p.callee.property?.name === 'toFixed') return `${ex(p.callee.object, 7)}:.${p.arguments[0]?.value ?? 0}f`;
    const code = ex(p, 1);
    return /lambda|^\{/.test(code) ? `(${code})` : code;
  };

  function callable(fn: Node, hint = 'step'): string {
    if (!isFunction(fn)) return ex(fn, 1);
    if (fn.body.type !== 'BlockStatement') {
      if (fn.params.some((p: Node) => p.type !== 'Identifier')) return named(fn, hint);
      return `lambda${fn.params.length ? ` ${fn.params.map((p: Node) => name(p.name)).join(', ')}` : ''}: ${ex(fn.body, 1)}`;
    }
    return named(fn, hint);
  }
  const named = (fn: Node, hint: string) => { const id = fresh(hint); before.push(...define(id, fn)); return id; };

  /** Turns a callback into "expression for name in items". Blocks become a named function first. */
  function each(fn: Node, items: Node, limit = 1): { target: string; items: string; body: string } {
    const over = ex(items, 2);
    if (isFunction(fn) && fn.params.length > limit + 1) stop('A callback with this many parameters', fn);
    if (isFunction(fn) && fn.body.type !== 'BlockStatement' && fn.params.every((p: Node) => p.type === 'Identifier' || (p.type === 'ArrayPattern' && p.elements.every((e: Node) => e?.type === 'Identifier')))) {
      const [value, index] = fn.params;
      const target = value ? (value.type === 'ArrayPattern' ? (index ? `(${value.elements.map((e: Node) => name(e.name)).join(', ')})` : value.elements.map((e: Node) => name(e.name)).join(', ')) : name(value.name)) : '_';
      return { target: index ? `${name(index.name)}, ${target}` : target, items: index ? `enumerate(${over})` : over, body: ex(fn.body, 1) };
    }
    const called = callable(fn, 'convert_item');
    const two = isFunction(fn) && fn.params.length > 1;
    const call = called.startsWith('lambda') ? `(${called})` : called;
    return { target: two ? 'index, item' : 'item', items: two ? `enumerate(${over})` : over, body: two ? `${call}(item, index)` : `${call}(item)` };
  }

  function member(n: Node): Piece {
    const o = n.object;
    if (n.optional) stop('Optional chaining (?.)', n);
    if (n.computed) {
      if (n.property.type === 'UnaryExpression') stop('A negative index', n);
      return [`${ex(o, 20)}[${ex(n.property, 1)}]`, ATOM];
    }
    const p = n.property.name;
    if (o.name === 'Math') {
      if (p === 'PI' || p === 'E') { imports.add('math'); return [`math.${p.toLowerCase()}`, ATOM]; }
      stop(`Math.${p} used as a value`, n);
    }
    if (o.name === 'Number') {
      const known: Record<string, string> = { MAX_SAFE_INTEGER: '9007199254740991', MIN_SAFE_INTEGER: '-9007199254740991', POSITIVE_INFINITY: 'float("inf")', NEGATIVE_INFINITY: 'float("-inf")' };
      if (known[p]) return [known[p], known[p][0] === '-' ? 13 : ATOM];
    }
    if (o.type === 'ThisExpression') return [`self.${name(p)}`, ATOM];
    if ((p === 'length' || p === 'size') && !members.has(p) && !keys.has(p)) return [`len(${ex(o, 1)})`, ATOM];
    if (classes.has(o.name)) return [`${name(o.name)}.${name(p)}`, ATOM];
    if (p === 'message' && kindOf(o) === 'error') return [`str(${ex(o)})`, ATOM];
    if (members.has(p) && keys.has(p)) stop(`"${p}" is both a class field and an object key here, so its meaning is unclear. Rename one of them`, n);
    if (members.has(p)) return [`${ex(o, 20)}.${name(p)}`, ATOM];
    return [`${ex(o, 20)}[${text(p)}]`, ATOM];
  }

  
  function expr(n: Node): Piece {
    switch (n.type) {
      case 'Literal':
        if (n.regex) stop('Regular expressions', n);
        if (n.bigint) return [n.bigint, ATOM];
        if (n.value === null) return ['None', ATOM];
        if (typeof n.value === 'boolean') return [n.value ? 'True' : 'False', ATOM];
        if (typeof n.value === 'string') return [text(n.value), ATOM];
        return [/^0[bxo]|[_e]/i.test(n.raw) ? n.raw : String(n.value), ATOM];
      case 'TemplateLiteral': return fstring(n.quasis.flatMap((q: Node, i: number) => (n.expressions[i] ? [q.value.cooked, n.expressions[i]] : [q.value.cooked])));
      case 'Identifier':
        if (n.name === 'undefined') return ['None', ATOM];
        if (n.name === 'Infinity') return ['float("inf")', ATOM];
        if (n.name === 'NaN') return ['float("nan")', ATOM];
        return [name(n.name), ATOM];
      case 'ThisExpression': return ['self', ATOM];
      case 'ParenthesizedExpression': return expr(n.expression);
      case 'ArrayExpression': {
        const only = n.elements.length === 1 && n.elements[0]?.type === 'SpreadElement' ? n.elements[0].argument : null;
        if (only?.type === 'NewExpression' && only.callee.name === 'Set' && only.arguments.length) return [`list(dict.fromkeys(${ex(only.arguments[0], 1)}))`, ATOM];
        return [spans(n) && n.elements.length > 1 ? `[\n${n.elements.map((e: Node) => `    ${list([e]).replace(/\n/g, '\n    ')},`).join('\n')}\n]` : `[${list(n.elements)}]`, ATOM];
      }
      case 'ObjectExpression': {
        const parts = n.properties.map((p: Node) => {
          if (p.type === 'SpreadElement') return `**${ex(p.argument, 7)}`;
          if (p.kind !== 'init') stop('Getters and setters in an object', p);
          const key = p.computed ? ex(p.key, 1) : text(p.key.name ?? String(p.key.value));
          return `${key}: ${isFunction(p.value) ? callable(p.value, name(p.key.name ?? 'action')) : ex(p.value, 1)}`;
        });
        return [spans(n) && parts.length > 1 ? `{\n${parts.map((p: string) => `    ${p.replace(/\n/g, '\n    ')},`).join('\n')}\n}` : `{${parts.join(', ')}}`, ATOM];
      }
      case 'ArrowFunctionExpression': case 'FunctionExpression': {
        if (n.async || n.generator) stop('Async functions and generators', n);
        const code = callable(n); return [code, code.startsWith('lambda') ? 0 : ATOM];
      }
      case 'MemberExpression': return member(n);
      case 'UnaryExpression': {
        if (n.operator === '!') {
          const a = n.argument;
          if (a.type === 'CallExpression' && a.callee.property?.name === 'includes' && !members.has('includes')) return [`${ex(a.arguments[0], 7)} not in ${ex(a.callee.object, 7)}`, 6];
          return [`not ${ex(n.argument, 5)}`, 5];
        }
        if (n.operator === '-' || n.operator === '~') return [`${n.operator}${ex(n.argument, 13)}`, 13];
        if (n.operator === '+') return [`float(${ex(n.argument, 1)})`, ATOM];
        return stop(`"${n.operator}" used this way`, n);
      }
      case 'BinaryExpression': return binary(n);
      case 'LogicalExpression': {
        if (n.operator === '??') { const a = ex(n.left, 7); return [`${a} if ${a} is not None else ${ex(n.right, 2)}`, 1]; }
        const [word, strength] = n.operator === '&&' ? ['and', 4] : ['or', 3];
        return [`${ex(n.left, strength)} ${word} ${ex(n.right, strength + 1)}`, strength];
      }
      case 'ConditionalExpression': return [`${ex(n.consequent, 2)} if ${ex(n.test, 2)} else ${ex(n.alternate, 1)}`, 1];
      case 'CallExpression': return call(n);
      case 'NewExpression': return create(n);
      case 'AssignmentExpression': case 'UpdateExpression': return stop('A value changed in the middle of an expression. Put it on its own line', n);
      default: return stop(`"${n.type.replace(/(Expression|Statement|Declaration)$/, '').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()}"`, n);
    }
  }

  function binary(n: Node): Piece {
    const { operator: op, left, right } = n;
    if (left.type === 'UnaryExpression' && left.operator === 'typeof' && right.type === 'Literal') {
      const a = ex(left.argument, 1);
      const no = op[0] === '!' ? 'not ' : '';
      if (right.value === 'undefined') return [`${wrap([a, ATOM], 7)} is ${no}None`, 6];
      const kind: Record<string, string> = { string: 'str', boolean: 'bool', number: '(int, float)', object: '(dict, list)' };
      if (right.value === 'function') return [`${no}callable(${a})`, no ? 5 : ATOM];
      if (kind[right.value]) return [`${no}isinstance(${a}, ${kind[right.value]})`, no ? 5 : ATOM];
    }
    if (op === 'instanceof') return [`isinstance(${ex(left, 1)}, ${ERRORS.has(right.name) ? 'Exception' : ex(right, 1)})`, ATOM];
    if (op === 'in') return [`${ex(left, 7)} in ${ex(right, 7)}`, 6];
    const nothing = (x: Node) => (x.type === 'Literal' && x.value === null && !x.regex) || x.name === 'undefined';
    if (/^[!=]==?$/.test(op) && (nothing(left) || nothing(right))) return [`${ex(nothing(left) ? right : left, 7)} is ${op[0] === '!' ? 'not ' : ''}None`, 6];
    if (op === '|' && right.value === 0) return [`int(${ex(left, 1)})`, ATOM];
    if (op === '+' && kindOf(n) === 'str') {
      const parts: Node[] = [];
      (function flat(x: Node) { if (x.type === 'BinaryExpression' && x.operator === '+' && kindOf(x) === 'str') { flat(x.left); flat(x.right); } else parts.push(x); })(n);
      if (parts.every((p) => kindOf(p) === 'str' && p.type !== 'Literal')) return [parts.map((p) => ex(p, 11)).join(' + '), 11];
      return fstring(parts.flatMap((p) => (p.type === 'Literal' && typeof p.value === 'string' ? [p.value] : p.type === 'TemplateLiteral' ? p.quasis.flatMap((q: Node, i: number) => (p.expressions[i] ? [q.value.cooked, p.expressions[i]] : [q.value.cooked])) : [p])));
    }
    if (!BINARY[op]) stop(`The ${op} operator`, n);
    const [sign, strength] = BINARY[op];
    if (op === '%') note('For negative numbers, % gives a different result in Python.');
    if (op === '==' || op === '!=') note('Python does not convert types before comparing, so 1 == "1" is false.');
    // Python chains comparisons, so both sides need brackets when they are comparisons too.
    return [`${ex(left, op === '**' ? 15 : strength === 6 ? 7 : strength)} ${sign} ${ex(right, op === '**' ? 13 : strength + 1)}`, strength];
  }

  function create(n: Node): Piece {
    const id = n.callee.name;
    const args = n.arguments;
    if (id === 'Set') return [args.length ? `set(${ex(args[0], 1)})` : 'set()', ATOM];
    if (id === 'Map') {
      if (args[0]?.type === 'ArrayExpression' && args[0].elements.every((e: Node) => e.type === 'ArrayExpression' && e.elements.length === 2)) return [`{${args[0].elements.map((e: Node) => `${ex(e.elements[0], 1)}: ${ex(e.elements[1], 1)}`).join(', ')}}`, ATOM];
      return [args.length ? `dict(${ex(args[0], 1)})` : '{}', ATOM];
    }
    if (id === 'Array') return [args.length === 1 ? `[None] * ${ex(args[0], 13)}` : `[${list(args)}]`, args.length === 1 ? 12 : ATOM];
    if (ERRORS.has(id)) return [`${{ TypeError: 'TypeError', RangeError: 'ValueError' }[id as 'TypeError'] || 'Exception'}(${list(args)})`, ATOM];
    if (!classes.has(id)) stop(`new ${id || 'object'}`, n);
    return [`${name(id)}(${list(args)})`, ATOM];
  }

  function call(n: Node): Piece {
    const { callee: c, arguments: a } = n;
    const one = () => ex(a[0], 1);
    if (n.optional) stop('Optional chaining (?.)', n);
    if (c.type === 'Super') return [`super().__init__(${list(a)})`, ATOM];
    if (c.type === 'Identifier') {
      if (!scopes.some((s) => s.names.has(c.name))) {
        switch (c.name) {
          case 'String': return [`str(${one()})`, ATOM];
          case 'Boolean': return [`bool(${one()})`, ATOM];
          case 'parseInt': if (a[1]) return [`int(${ex(a[0], 1)}, ${ex(a[1], 1)})`, ATOM]; return [`int(${one()})`, ATOM];
          case 'parseFloat': case 'Number': return [`float(${one()})`, ATOM];
          case 'Array': return create(n);
          case 'isNaN': imports.add('math'); return [`math.isnan(${one()})`, ATOM];
          case 'fetch': case 'setTimeout': case 'setInterval': case 'require': case 'alert': case 'prompt': stop(`${c.name}()`, n);
        }
      }
      return [`${name(c.name)}(${list(a)})`, ATOM];
    }
    if (c.type !== 'MemberExpression' || c.computed) return [`${ex(c, 20)}(${list(a)})`, ATOM];
    if (c.optional) stop('Optional chaining (?.)', n);
    const o = c.object;
    const m = c.property.name;
    const self = () => ex(o, 20);

    if (o.name === 'console') return [`print(${list(a)})`, ATOM];
    if (o.name === 'Math') return mathCall(m, a, n);
    if (o.name === 'JSON') {
      imports.add('json');
      if (m === 'parse') return [`json.loads(${one()})`, ATOM];
      if (a.length > 1) { if (a[1]?.value !== null || typeof a[2]?.value !== 'number') stop('JSON.stringify with these options', n); return [`json.dumps(${one()}, indent=${a[2].value}, ensure_ascii=False)`, ATOM]; }
      return [`json.dumps(${one()}, separators=(",", ":"), ensure_ascii=False)`, ATOM];
    }
    if (o.name === 'Object') {
      const view: Record<string, string> = { keys: 'keys', values: 'values', entries: 'items' };
      if (view[m]) return [m === 'keys' ? `list(${one()})` : `list(${ex(a[0], 20)}.${view[m]}())`, ATOM];
      if (m === 'freeze') return expr(a[0]);
      if (m === 'fromEntries') return [`dict(${one()})`, ATOM];
      if (m === 'assign') return [`{${a.map((x: Node) => `**${ex(x, 7)}`).join(', ')}}`, ATOM];
    }
    if (o.name === 'Number') {
      if (m === 'isInteger') return [`float(${one()}).is_integer()`, ATOM];
      if (m === 'parseInt') return [`int(${one()})`, ATOM];
      if (m === 'parseFloat') return [`float(${one()})`, ATOM];
    }
    if (o.name === 'Array') {
      if (m === 'isArray') return [`isinstance(${one()}, list)`, ATOM];
      if (m === 'of') return [`[${list(a)}]`, ATOM];
      if (m === 'from') {
        const size = a[0].type === 'ObjectExpression' && a[0].properties.find((p: Node) => p.key?.name === 'length');
        if (size) {
          const count = ex(size.value, 1);
          if (!a[1]) return [`[None] * ${ex(size.value, 13)}`, 12];
          if (!isFunction(a[1]) || a[1].body.type === 'BlockStatement') { const f = callable(a[1], 'make_item'); return [`[${f}(None, i) for i in range(${count})]`, ATOM]; }
          const index = a[1].params[1];
          return [`[${ex(a[1].body, 1)} for ${index ? name(index.name) : '_'} in range(${count})]`, ATOM];
        }
        if (!a[1]) return [`list(${one()})`, ATOM];
        const e = each(a[1], a[0]); return [`[${e.body} for ${e.target} in ${e.items}]`, ATOM];
      }
    }
    if (o.name === 'String' && m === 'fromCharCode') return a.length === 1 ? [`chr(${one()})`, ATOM] : stop('String.fromCharCode with several values', n);
    if (o.type === 'Super') return [`super().${name(m)}(${list(a)})`, ATOM];
    const known = kindOf(o);
    if (members.has(m) && !(known && known !== 'error')) return [`${self()}.${name(m)}(${list(a)})`, ATOM];
    if (known === 'map' || known === 'set') {
      switch (m) {
        case 'has': return [`${ex(a[0], 7)} in ${ex(o, 7)}`, 6];
        case 'get': return [`${self()}.get(${one()})`, ATOM];
        case 'add': return [`${self()}.add(${one()})`, ATOM];
        case 'set': return [`${self()}.__setitem__(${list(a)})`, ATOM];
        case 'delete': return [known === 'map' ? `${self()}.pop(${one()}, None)` : `${self()}.discard(${one()})`, ATOM];
        case 'clear': return [`${self()}.clear()`, ATOM];
        case 'keys': return [known === 'map' ? `list(${ex(o, 1)})` : `list(${ex(o, 1)})`, ATOM];
        case 'values': return [known === 'map' ? `list(${self()}.values())` : `list(${ex(o, 1)})`, ATOM];
        case 'entries': return [`list(${self()}.items())`, ATOM];
      }
      stop(`${m}() on a ${known === 'map' ? 'Map' : 'Set'}`, n);
    }
    switch (m) {
      case 'push': return a.length === 1 && a[0].type !== 'SpreadElement' ? [`${self()}.append(${one()})`, ATOM] : [`${self()}.extend(${a.length === 1 ? ex(a[0].argument, 1) : `[${list(a)}]`})`, ATOM];
      case 'pop': return [`${self()}.pop()`, ATOM];
      case 'shift': return [`${self()}.pop(0)`, ATOM];
      case 'unshift': if (a.length !== 1) stop('unshift() with several values', n); return [`${self()}.insert(0, ${one()})`, ATOM];
      case 'at': return [`${self()}[${one()}]`, ATOM];
      case 'slice': case 'substring': {
        if (m === 'substring') note('substring() swaps its two numbers when the first is larger. A Python slice does not.');
        return [`${self()}[${a[0] && !(a[0].value === 0) ? ex(a[0], 1) : ''}:${a[1] ? ex(a[1], 1) : ''}]`, ATOM];
      }
      case 'join': {
        const sep = a[0] ? ex(a[0], 20) : '","';
        const inner = o.type === 'CallExpression' && o.callee.property?.name === 'split';
        return [`${sep}.join(${inner ? ex(o, 1) : `map(str, ${ex(o, 1)})`})`, ATOM];
      }
      case 'includes': return [`${ex(a[0], 7)} in ${ex(o, 7)}`, 6];
      case 'indexOf': if (known === 'str') return [`${self()}.find(${list(a)})`, ATOM]; if (a.length > 1) stop('indexOf() with a start position', n); helpers.add('index_of'); return [`index_of(${ex(o, 1)}, ${one()})`, ATOM];
      case 'concat': return [`${ex(o, 11)} + ${a.map((x: Node) => ex(x, 12)).join(' + ')}`, 11];
      case 'map': case 'filter': {
        // items.filter(...).map(...) becomes one comprehension.
        const inner = m === 'map' && o.type === 'CallExpression' && o.callee.property?.name === 'filter' && !members.has('filter') ? o.arguments[0] : null;
        if (inner && [inner, a[0]].every((f: Node) => isFunction(f) && f.body.type !== 'BlockStatement' && f.params.length === 1 && f.params[0].type === 'Identifier') && inner.params[0].name === a[0].params[0].name) {
          return [`[${ex(a[0].body, 1)} for ${name(inner.params[0].name)} in ${ex(o.callee.object, 2)} if ${ex(inner.body, 2)}]`, ATOM];
        }
        const e = each(a[0], o);
        if (m === 'map') return [`[${e.body} for ${e.target} in ${e.items}]`, ATOM];
        const value = e.target.includes(',') && e.items.startsWith('enumerate') ? e.target.split(', ').slice(1).join(', ') : e.target;
        if (a[0].params?.[0]?.type === 'ArrayPattern') { const f = callable(a[0], 'keep_item'); return [`[item for item in ${ex(o, 2)} if ${f.startsWith('lambda') ? `(${f})` : f}(item)]`, ATOM]; }
        return [`[${value} for ${e.target} in ${e.items} if ${e.body}]`, ATOM];
      }
      case 'some': case 'every': { const e = each(a[0], o); return [`${m === 'some' ? 'any' : 'all'}(${e.body} for ${e.target} in ${e.items})`, ATOM]; }
      case 'find': { const e = each(a[0], o); if (e.target.includes(',')) stop('find() with an index or a pattern', n); return [`next((${e.target} for ${e.target} in ${e.items} if ${e.body}), None)`, ATOM]; }
      case 'findIndex': { const e = each(a[0], o); if (e.target.includes(',')) stop('findIndex() with an index or a pattern', n); return [`next((i_ for i_, ${e.target} in enumerate(${e.items}) if ${e.body}), -1)`, ATOM]; }
      case 'reduce': {
        imports.add('functools');
        if (isFunction(a[0]) && a[0].params.length > 2) stop('reduce() with an index', n);
        return [`functools.reduce(${[callable(a[0], 'combine'), ex(o, 1), ...(a[1] ? [ex(a[1], 1)] : [])].join(', ')})`, ATOM];
      }
      case 'forEach': return stop('forEach() used as a value', n);
      case 'sort': return [sortOf(n)!, ATOM];
      case 'reverse': return [`${self()}[::-1]`, ATOM];
      case 'fill': if (o.callee?.name === 'Array' && o.arguments.length === 1) return [`[${one()}] * ${ex(o.arguments[0], 13)}`, 12]; break;
      case 'flat': if (!a.length) return [`[item for group in ${ex(o, 2)} for item in group]`, ATOM]; break;
      case 'localeCompare': helpers.add('compare_text'); note(LOCALE); return [`compare_text(${ex(o, 1)}, ${one()})`, ATOM];
      case 'toUpperCase': return [`${self()}.upper()`, ATOM];
      case 'toLowerCase': return [`${self()}.lower()`, ATOM];
      case 'trim': return [`${self()}.strip()`, ATOM];
      case 'trimStart': return [`${self()}.lstrip()`, ATOM];
      case 'trimEnd': return [`${self()}.rstrip()`, ATOM];
      case 'split': if (!a.length) return [`[${ex(o, 1)}]`, ATOM]; return [a[0].value === '' ? `list(${ex(o, 1)})` : `${self()}.split(${one()})`, ATOM];
      case 'replace': return [`${self()}.replace(${one()}, ${ex(a[1], 1)}, 1)`, ATOM];
      case 'replaceAll': return [`${self()}.replace(${one()}, ${ex(a[1], 1)})`, ATOM];
      case 'startsWith': return [`${self()}.startswith(${one()})`, ATOM];
      case 'endsWith': return [`${self()}.endswith(${one()})`, ATOM];
      case 'repeat': return [`${ex(o, 12)} * ${ex(a[0], 13)}`, 12];
      case 'charAt': return [`${self()}[${a[0] ? one() : '0'}]`, ATOM];
      case 'charCodeAt': case 'codePointAt': return [`ord(${self()}[${a[0] ? one() : '0'}])`, ATOM];
      case 'padStart': return [`${self()}.rjust(${list(a)})`, ATOM];
      case 'padEnd': return [`${self()}.ljust(${list(a)})`, ATOM];
      case 'toFixed': if (a[0] && a[0].type !== 'Literal') stop('toFixed() with a variable', n); return [`f"{${inBraces(n)}}"`, ATOM];
      case 'toString': if (a.length) stop('toString() with a number base', n); return [`str(${ex(o, 1)})`, ATOM];
    }
    if (keys.has(m)) return [`${self()}[${text(m)}](${list(a)})`, ATOM];
    return stop(`${m}()`, n);
  }

  function mathCall(m: string, a: Node[], n: Node): Piece {
    const one = () => ex(a[0], 1);
    const use = (code: string, strength = ATOM): Piece => { imports.add('math'); return [code, strength]; };
    switch (m) {
      case 'floor':
        if (a[0].type === 'BinaryExpression' && a[0].operator === '/') return [`${ex(a[0].left, 12)} // ${ex(a[0].right, 13)}`, 12];
        if (a[0].type === 'BinaryExpression' && a[0].operator === '*' && a[0].left.callee?.property?.name === 'random') { imports.add('random'); return [`random.randrange(${ex(a[0].right, 1)})`, ATOM]; }
        return use(`math.floor(${one()})`);
      case 'round': note('Math.round always rounds halves up. Python\'s round() does not, so math.floor(x + 0.5) is used.'); return use(`math.floor(${ex(a[0], 11)} + 0.5)`);
      case 'abs': return [`abs(${one()})`, ATOM];
      case 'max': case 'min': return [a.length === 1 && a[0].type === 'SpreadElement' ? `${m}(${ex(a[0].argument, 1)})` : `${m}(${list(a)})`, ATOM];
      case 'pow': return [`${ex(a[0], 15)} ** ${ex(a[1], 13)}`, 14];
      case 'random': imports.add('random'); return ['random.random()', ATOM];
      case 'sign': return use(`int(math.copysign(1, ${one()}))`);
      case 'log': case 'log2': case 'log10': case 'sqrt': case 'ceil': case 'trunc': case 'sin': case 'cos': case 'tan': case 'atan': case 'atan2': case 'exp': case 'hypot': return use(`math.${m}(${list(a)})`);
      default: return stop(`Math.${m}()`, n);
    }
  }

  /* ---------- statements ---------- */
  const indent = (lines: string[]) => lines.flatMap((l) => l.split('\n')).map((l) => (l ? `    ${l}` : l));

  function block(body: Node[], from: number, to: number): string[] {
    const out: string[] = [];
    let previous = from;
    const take = (until: number) => comments.filter((c) => !c.used && c.line >= previous && c.line <= until).forEach((c) => { c.used = true; out.push(`# ${c.text}`); });
    for (const s of body) {
      const above = comments.find((c) => !c.used && c.line >= previous)?.line ?? Infinity;
      const wide = scopes.length === 1 && /^(Function|Class)Declaration$/.test(s.type);
      if (out.length && wide) out.push('', '');
      else if (out.length && Math.min(above, s.loc.start.line) - previous > 1 && out[out.length - 1] !== '') out.push('');
      take(s.loc.start.line);
      const saved = before;
      before = [];
      const lines = statement(s);
      out.push(...before, ...lines);
      before = saved;
      previous = s.loc.end.line;
    }
    take(to);
    return out;
  }
  const nested = (s: Node): string[] => {
    const lines = s.type === 'BlockStatement' ? block(s.body, s.loc.start.line, s.loc.end.line) : block([s], s.loc.start.line, s.loc.start.line);
    return indent(lines.some((l) => !l.trim().startsWith('#')) ? lines : [...lines, 'pass']);
  };

  function define(id: string, fn: Node, method = false): string[] {
    if (fn.async || fn.generator) stop('Async functions and generators', fn);
    const body = fn.body.type === 'BlockStatement' ? fn.body.body : [{ type: 'ReturnStatement', argument: fn.body, loc: fn.body.loc }];
    const own = declaredIn(fn.body, fn.params);
    scopes.push({ names: own, module: false });
    const start: string[] = [];
    const params = fn.params.map((p: Node) => {
      if (p.type === 'Identifier') return name(p.name);
      if (p.type === 'RestElement') { start.push(`${name(p.argument.name)} = list(${name(p.argument.name)})`); return `*${name(p.argument.name)}`; }
      if (p.type === 'AssignmentPattern' && p.left.type === 'Identifier') {
        if (/^(Array|Object|New|Call)Expression$/.test(p.right.type)) { start.push(`if ${name(p.left.name)} is None:`, `    ${name(p.left.name)} = ${ex(p.right, 1)}`); return `${name(p.left.name)}=None`; }
        return `${name(p.left.name)}=${ex(p.right, 1)}`;
      }
      const whole = fresh('item'); start.push(...unpack(p, whole)); return whole;
    });
    scopes.pop();
    const outer = outerNames(fn.body, own);
    scopes.push({ names: own, module: false });
    const lines = [...outer, ...start, ...block(body, fn.loc.start.line, fn.loc.end.line)];
    scopes.pop();
    return [`def ${id}(${[...(method ? ['self'] : []), ...params].join(', ')}):`, ...indent(lines.some((l) => !l.startsWith('#')) ? lines : [...lines, 'pass'])];
  }

  function unpack(pattern: Node, from: string): string[] {
    if (pattern.type === 'ArrayPattern') {
      const targets = pattern.elements.map((e: Node) => (!e ? '_' : e.type === 'RestElement' ? `*${name(e.argument.name)}` : e.type === 'Identifier' ? name(e.name) : e.type === 'MemberExpression' ? ex(e) : stop('This kind of destructuring', e)));
      if (targets.length === 1) return [`${targets[0]} = ${from}[0]`];
      return [`${targets.join(', ')} = ${from}`];
    }
    if (pattern.type === 'ObjectPattern') {
      return pattern.properties.map((p: Node) => {
        if (p.type !== 'Property' || p.computed) stop('This kind of destructuring', p);
        const key = p.key.name ?? String(p.key.value);
        const field = members.has(key) && !keys.has(key) ? `${from}.${name(key)}` : `${from}[${text(key)}]`;
        if (p.value.type === 'AssignmentPattern') return `${name(p.value.left.name)} = ${from}.get(${text(key)}, ${ex(p.value.right, 1)})`;
        if (p.value.type !== 'Identifier') stop('Nested destructuring', p);
        return `${name(p.value.name)} = ${field}`;
      });
    }
    return stop('This kind of destructuring', pattern);
  }

  function assign(target: Node, value: Node): string[] {
    if (target.type === 'Identifier' && isFunction(value)) return define(name(target.name), value);
    if (target.type === 'ArrayPattern') {
      if (value.type === 'ArrayExpression' && target.elements.length === value.elements.length) return [`${target.elements.map((e: Node) => (e.type === 'Identifier' ? name(e.name) : ex(e))).join(', ')} = ${list(value.elements)}`];
      return unpack(target, ex(value, 20));
    }
    if (target.type === 'ObjectPattern') {
      if (value.type === 'Identifier' || value.type === 'ThisExpression') return unpack(target, ex(value));
      const whole = fresh('data'); return [`${whole} = ${ex(value)}`, ...unpack(target, whole)];
    }
    const sorted = sortOf(value);
    if (sorted) return [`${ex(target)} = ${sorted}`];
    return [`${ex(target)} = ${ex(value)}`];
  }

  /** items.sort(...) as sorted(...). Only safe when the list is a fresh copy. */
  function sortOf(n: Node): string | null {
    if (n?.type !== 'CallExpression' || n.callee.property?.name !== 'sort' || members.has('sort')) return null;
    const source = n.callee.object;
    const copy = (source.type === 'ArrayExpression' && source.elements[0]?.type === 'SpreadElement' && source.elements.length === 1) || (source.type === 'CallExpression' && /^(map|filter|slice|split|keys|values|entries|from|concat)$/.test(source.callee.property?.name));
    if (!copy) stop('sort() also changes the original list here. Copy it first with [...items].sort()', n);
    const items = source.type === 'ArrayExpression' && source.elements[0].argument.type !== 'NewExpression' ? ex(source.elements[0].argument, 1) : ex(source, 1);
    return `sorted(${[items, ...order(n)].join(', ')})`;
  }
  function order(n: Node): string[] {
    const f = n.arguments[0];
    if (!f) { note('sort() without a function compares values as text, so key=str is used.'); return ['key=str']; }
    if (isFunction(f) && f.params.length === 2 && f.params.every((p: Node) => p.type === 'Identifier') && f.body.type !== 'BlockStatement') {
      const [a, b] = f.params.map((p: Node) => p.name);
      const body = f.body;
      const same = (x: Node, y: Node, p: string, q: string): boolean => JSON.stringify(strip(x, p)) === JSON.stringify(strip(y, q));
      const uses = (x: Node, id: string) => { let hit = false; walk(x, (k) => { if (k.type === 'Identifier' && k.name === id) hit = true; }); return hit; };
      let [x, y] = [body.left, body.right];
      if (body.type === 'CallExpression' && body.callee.property?.name === 'localeCompare') { [x, y] = [body.callee.object, body.arguments[0]]; note(LOCALE); } else if (body.operator !== '-') [x, y] = [null, null];
      if (x && y) {
        const up = uses(x, a) && !uses(x, b) && same(x, y, a, b);
        const down = uses(x, b) && !uses(x, a) && same(x, y, b, a);
        if (up || down) {
          const key = x.type === 'Identifier' ? [] : [`key=lambda ${name(up ? a : b)}: ${ex(x, 1)}`];
          return [...key, ...(down ? ['reverse=True'] : [])];
        }
      }
    }
    imports.add('functools');
    return [`key=functools.cmp_to_key(${callable(f, 'compare')})`];
  }
  const strip = (n: Node, id: string): any => JSON.parse(JSON.stringify(n, (k, v) => (k === 'loc' || k === 'start' || k === 'end' ? undefined : v && v.type === 'Identifier' && v.name === id ? { type: 'Identifier', name: '#' } : v)));

  const changes = (body: Node, id: string) => {
    let found = false;
    walk(body, (n) => { if ((n.type === 'AssignmentExpression' && namesIn(n.left).includes(id)) || (n.type === 'UpdateExpression' && n.argument.name === id)) found = true; });
    return found;
  };
  /** for (let i = a; i < b; i++) as range(a, b), when the body does not change the numbers involved. */
  function asRange(n: Node): string | null {
    const d = n.init?.type === 'VariableDeclaration' && n.init.declarations.length === 1 ? n.init.declarations[0] : null;
    if (!d || d.id.type !== 'Identifier' || !d.init || n.test?.type !== 'BinaryExpression' || n.test.left.name !== d.id.name) return null;
    const id = d.id.name;
    const u = n.update;
    let step: number | null = null;
    if (u?.type === 'UpdateExpression' && u.argument.name === id) step = u.operator === '++' ? 1 : -1;
    else if (u?.type === 'AssignmentExpression' && u.left.name === id && /^[+-]=$/.test(u.operator) && typeof u.right.value === 'number') step = u.operator === '+=' ? u.right.value : -u.right.value;
    if (!step || !Number.isInteger(step) || changes(n.body, id)) return null;
    const op = n.test.operator;
    if (!(step > 0 ? ['<', '<='] : ['>', '>=']).includes(op)) return null;
    // range() reads its end once, so the end must stay the same during the loop.
    let fixed = true;
    walk(n.test.right, (x) => {
      if (x.type === 'CallExpression' && x.callee.object?.name !== 'Math') fixed = false;
      if (x.type === 'Identifier' && changes(n.body, x.name)) fixed = false;
      if (x.type === 'MemberExpression' && x.object.type !== 'Identifier' && x.object.type !== 'ThisExpression' && x.property.name !== 'length') fixed = false;
      if (x.type === 'MemberExpression' && x.property.name === 'length') walk(n.body, (y) => { if (y.type === 'CallExpression' && /^(push|pop|shift|unshift|splice)$/.test(y.callee.property?.name) && JSON.stringify(strip(y.callee.object, '')) === JSON.stringify(strip(x.object, ''))) fixed = false; });
    });
    if (!fixed) return null;
    const right = n.test.right;
    if (kindOf(right) === 'num' && right.type === 'Literal' && !Number.isInteger(right.value)) return null;
    if (d.init.type === 'Literal' && !Number.isInteger(d.init.value)) return null;
    if (right.type === 'BinaryExpression' && right.operator === '/') return null;
    let end = ex(right, op.length === 2 ? 11 : 1);
    if (op.length === 2) end = right.type === 'Literal' ? String(right.value + Math.sign(step)) : step > 0 ? (end.endsWith(' - 1') ? end.slice(0, -4) : `${end} + 1`) : `${end} - 1`;
    if (/math\.sqrt\(/.test(end) && !/floor/.test(end)) return null;
    const startAt = ex(d.init, 1);
    const parts = step !== 1 ? [startAt, end, String(step)] : startAt === '0' ? [end] : [startAt, end];
    return `for ${name(id)} in range(${parts.join(', ')}):`;
  }

  function looseFor(n: Node): string[] {
    const start = n.init ? (n.init.type === 'VariableDeclaration' ? statement(n.init) : action(n.init)) : [];
    const update = n.update ? action(n.update) : [];
    let skips = false;
    walk(n.body, (x) => { if (x.type === 'ContinueStatement') skips = true; if (isFunction(x) || (x !== n.body && /^(For|While|DoWhile)/.test(x.type))) return false; });
    if (skips && update.length) continues.push(update); else continues.push([]);
    const body = nested(n.body);
    continues.pop();
    return [...start, `while ${n.test ? ex(n.test) : 'True'}:`, ...body, ...indent(update)];
  }
  const continues: string[][] = [];

  /** An expression used as a statement. */
  function action(n: Node): string[] {
    if (n.type === 'SequenceExpression') return n.expressions.flatMap(action);
    if (n.type === 'UpdateExpression') return [`${ex(n.argument)} ${n.operator[0]}= 1`];
    if (n.type === 'AssignmentExpression') {
      if (n.operator === '=') {
        if (n.right.type === 'AssignmentExpression' && n.right.operator === '=') return [...action(n.right), ...assign(n.left, n.right.left)];
        return assign(n.left, n.right);
      }
      if (/^(\?\?|\|\||&&)=$/.test(n.operator)) { const t = ex(n.left); return [n.operator === '??=' ? `if ${t} is None:` : n.operator === '||=' ? `if not ${t}:` : `if ${t}:`, `    ${t} = ${ex(n.right)}`]; }
      if (n.operator === '>>>=') stop('The >>> operator', n);
      const value = n.operator === '+=' && kindOf(n.left) === 'str' && kindOf(n.right) !== 'str' ? `str(${ex(n.right, 1)})` : ex(n.right);
      return [`${ex(n.left)} ${n.operator} ${value}`];
    }
    if (n.type === 'UnaryExpression' && n.operator === 'delete') return [`${ex(n.argument.object, 20)}.pop(${n.argument.computed ? ex(n.argument.property, 1) : text(n.argument.property.name)}, None)`];
    if (n.type === 'LogicalExpression' && n.operator === '&&') return [`if ${ex(n.left)}:`, ...indent(action(n.right))];
    if (n.type === 'ConditionalExpression') return [`if ${ex(n.test)}:`, ...indent(action(n.consequent)), 'else:', ...indent(action(n.alternate))];
    if (n.type === 'CallExpression' && n.callee.type === 'MemberExpression' && !n.callee.computed) {
      const { object: o, property: { name: m } } = n.callee;
      const own = members.has(m) && !kindOf(o);
      if (m === 'set' && kindOf(o) === 'map') return [`${ex(o, 20)}[${ex(n.arguments[0], 1)}] = ${ex(n.arguments[1])}`];
      if (m === 'reverse' && !own) return [`${ex(o, 20)}.reverse()`];
      if (m === 'sort' && !own) return [`${ex(o, 20)}.sort(${order(n).join(', ')})`];
      if (m === 'splice' && !own) {
        const [at, count, ...added] = n.arguments;
        if (!count) return [`del ${ex(o, 20)}[${ex(at, 1)}:]`];
        if (!added.length && count.value === 1) return [`del ${ex(o, 20)}[${ex(at, 1)}]`];
        if (!added.length || count.value === 0) return [`${ex(o, 20)}[${ex(at, 1)}:${count.value === 0 ? ex(at, 1) : `${ex(at, 11)} + ${ex(count, 12)}`}] = [${list(added)}]`];
      }
      if (m === 'forEach' && !own) {
        const f = n.arguments[0];
        if (!isFunction(f)) return [`for item in ${ex(o)}:`, `    ${ex(f, 20)}(item)`];
        let returns = false;
        walk(f.body, (x) => { if (x.type === 'ReturnStatement') returns = true; if (isFunction(x)) return false; });
        if (returns || f.params.length > 2) { const e = each(f, o); return [`for ${e.target} in ${e.items}:`, `    ${e.body}`]; }
        const [value, index] = f.params;
        const map = kindOf(o) === 'map';
        const target = !value ? '_' : value.type === 'Identifier' ? name(value.name) : value.type === 'ArrayPattern' ? value.elements.map((e: Node) => name(e.name)).join(', ') : fresh('item');
        const head = map ? `for ${index ? name(index.name) : '_'}, ${target} in ${ex(o, 20)}.items():` : index ? `for ${name(index.name)}, ${value.type === 'ArrayPattern' ? `(${target})` : target} in enumerate(${ex(o)}):` : `for ${target} in ${ex(o)}:`;
        const body = f.body.type === 'BlockStatement' ? nested(f.body) : indent(action(f.body));
        return [head, ...(value?.type === 'ObjectPattern' ? indent(unpack(value, target)) : []), ...body];
      }
    }
    return [ex(n)];
  }

  const gap = () => (scopes.length === 1 ? ['', ''] : ['']);
  function statement(s: Node): string[] {
    switch (s.type) {
      case 'EmptyStatement': return [];
      case 'ExpressionStatement': return s.directive ? [] : action(s.expression);
      case 'BlockStatement': return block(s.body, s.loc.start.line, s.loc.end.line);
      case 'VariableDeclaration': return s.declarations.flatMap((d: Node) => (d.init ? assign(d.id, d.init) : [`${name(d.id.name)} = None`]));
      case 'FunctionDeclaration': return [...define(name(s.id.name), s), ...gap()];
      case 'ReturnStatement': {
        if (!s.argument) return ['return'];
        const sorted = sortOf(s.argument);
        if (sorted) return [`return ${sorted}`];
        if (isFunction(s.argument) && s.argument.body.type === 'BlockStatement') { const id = fresh(s.argument.id?.name || 'inner'); return [...define(id, s.argument), `return ${id}`]; }
        return [`return ${ex(s.argument)}`];
      }
      case 'IfStatement': {
        const out = [`if ${ex(s.test)}:`, ...nested(s.consequent)];
        if (s.alternate?.type === 'IfStatement') {
          const count = before.length;
          const rest = statement(s.alternate);
          if (before.length > count) { const extra = before.splice(count); return [...out, 'else:', ...indent([...extra, ...rest])]; }
          return [...out, `el${rest[0]}`, ...rest.slice(1)];
        }
        return s.alternate ? [...out, 'else:', ...nested(s.alternate)] : out;
      }
      case 'WhileStatement': { continues.push([]); const body = nested(s.body); continues.pop(); return [`while ${ex(s.test)}:`, ...body]; }
      case 'DoWhileStatement': {
        let skips = false; walk(s.body, (x) => { if (x.type === 'ContinueStatement') skips = true; });
        if (skips) stop('continue inside do...while', s);
        return ['while True:', ...nested(s.body), `    if not ${ex(s.test, 5)}:`, '        break'];
      }
      case 'ForStatement': { const head = asRange(s); if (!head) return looseFor(s); continues.push([]); const body = nested(s.body); continues.pop(); return [head, ...body]; }
      case 'ForOfStatement': case 'ForInStatement': {
        if (s.await) stop('for await', s);
        const target = s.left.type === 'VariableDeclaration' ? s.left.declarations[0].id : s.left;
        let over = ex(s.right);
        const entries = s.right.type === 'CallExpression' && s.right.callee.property?.name === 'entries';
        if (s.type === 'ForInStatement' && kindOf(s.right) === 'list') stop('for...in over an array. Use for...of, or a counting loop', s);
        if (entries && s.right.callee.object.name === 'Object') over = `${ex(s.right.arguments[0], 20)}.items()`;
        else if (entries && kindOf(s.right.callee.object) !== 'map') over = `enumerate(${ex(s.right.callee.object, 1)})`;
        else if (entries || kindOf(s.right) === 'map') over = `${ex(entries ? s.right.callee.object : s.right, 20)}.items()`;
        const head = target.type === 'Identifier' ? name(target.name) : target.type === 'ArrayPattern' ? target.elements.map((e: Node) => (e ? name(e.name) : '_')).join(', ') : fresh('item');
        continues.push([]); const body = nested(s.body); continues.pop();
        return [`for ${head} in ${over}:`, ...(target.type === 'ObjectPattern' ? indent(unpack(target, head)) : []), ...body];
      }
      case 'BreakStatement': if (s.label) stop('Labels', s); return ['break'];
      case 'ContinueStatement': if (s.label) stop('Labels', s); return [...(continues[continues.length - 1] || []), 'continue'];
      case 'ThrowStatement': return [`raise ${s.argument.type === 'NewExpression' || s.argument.type === 'Identifier' ? ex(s.argument) : `Exception(${ex(s.argument, 1)})`}`];
      case 'TryStatement': {
        const out = ['try:', ...nested(s.block)];
        if (s.handler) { const id = s.handler.param?.name; if (id) kinds.set(id, 'error'); out.push(`except Exception${id ? ` as ${name(id)}` : ''}:`, ...nested(s.handler.body)); }
        if (s.finalizer) out.push('finally:', ...nested(s.finalizer));
        return out;
      }
      case 'SwitchStatement': return choose(s);
      case 'ClassDeclaration': return [...classOf(s), ...gap()];
      case 'ExportNamedDeclaration': if (s.declaration) return statement(s.declaration); return [];
      case 'ImportDeclaration': case 'ExportDefaultDeclaration': return stop('import and export', s);
      default: return stop(`"${s.type.replace(/Statement|Declaration/, '').toLowerCase()}"`, s);
    }
  }

  function choose(s: Node): string[] {
    const on = s.discriminant.type === 'Identifier' ? ex(s.discriminant) : fresh('choice');
    const out = s.discriminant.type === 'Identifier' ? [] : [`${on} = ${ex(s.discriminant)}`];
    let waiting: string[] = [];
    let word = 'if';
    s.cases.forEach((c: Node, i: number) => {
      if (c.test) waiting.push(ex(c.test, 7));
      if (!c.consequent.length && i < s.cases.length - 1) { if (!c.test) stop('default before other cases', c); return; }
      const inner = c.consequent.length === 1 && c.consequent[0].type === 'BlockStatement' ? c.consequent[0].body : c.consequent;
      const last = inner[inner.length - 1];
      if (i < s.cases.length - 1 && !/^(Break|Return|Throw|Continue)Statement$/.test(last?.type)) stop('A case that runs on into the next one', c);
      if (!c.test && i < s.cases.length - 1) stop('default before other cases', c);
      const body = last?.type === 'BreakStatement' ? inner.slice(0, -1) : inner;
      body.forEach((b: Node) => walk(b, (x) => { if (x.type === 'BreakStatement') stop('break in the middle of a case', x); if (isFunction(x) || /^(For|While|DoWhile|Switch)/.test(x.type)) return false; }));
      const lines = block(body, c.loc.start.line, c.loc.end.line);
      if (!c.test && word === 'if') out.push(...lines);
      else out.push(c.test ? `${word} ${waiting.length > 1 ? `${on} in (${waiting.join(', ')})` : `${on} == ${waiting[0]}`}:` : 'else:', ...indent(lines.length ? lines : ['pass']));
      waiting = []; word = 'elif';
    });
    return out;
  }

  function classOf(s: Node): string[] {
    const base = s.superClass ? (ERRORS.has(s.superClass.name) ? 'Exception' : ex(s.superClass)) : '';
    const fields = s.body.body.filter((m: Node) => m.type === 'PropertyDefinition' && !m.static);
    const methods = s.body.body.filter((m: Node) => m.type === 'MethodDefinition');
    const out: string[] = [];
    const fieldLines = (): string[] => fields.map((f: Node) => `self.${name(f.key.name)} = ${f.value ? ex(f.value) : 'None'}`);
    for (const f of s.body.body.filter((m: Node) => m.type === 'PropertyDefinition' && m.static)) out.push(`${name(f.key.name)} = ${ex(f.value)}`);
    if (fields.length && !methods.some((m: Node) => m.kind === 'constructor')) out.push('', ...(base ? ['def __init__(self, *args):', '    super().__init__(*args)'] : ['def __init__(self):']), ...indent(fieldLines()));
    for (const m of methods) {
      if (m.computed) stop('Computed method names', m);
      const id = m.kind === 'constructor' ? '__init__' : m.key.name === 'toString' ? '__str__' : name(m.key.name);
      let lines = define(id, m.value, !m.static);
      if (m.kind === 'constructor' && fields.length) {
        const after = lines.findIndex((l) => l.trim().startsWith('super().__init__('));
        lines = [...lines.slice(0, after < 0 ? 1 : after + 1), ...indent(fieldLines()), ...lines.slice(after < 0 ? 1 : after + 1).filter((l) => l !== '    pass')];
      }
      out.push('', ...comments.filter((c) => !c.used && c.line < m.loc.start.line && c.line >= s.loc.start.line).map((c) => { c.used = true; return `# ${c.text}`; }), ...(m.static ? ['@staticmethod'] : m.kind === 'get' ? ['@property'] : m.kind === 'set' ? [`@${id}.setter`] : []), ...lines);
    }
    while (out[0] === '') out.shift();
    return [`class ${name(s.id.name)}${base ? `(${base})` : ''}:`, ...indent(out.length ? out : ['pass'])];
  }

  /* ---------- whole program ---------- */
  scopes.push({ names: declaredIn(tree.body), module: true });
  // JavaScript can call a function above the line that defines it. Python cannot.
  const body = tree.body;
  const firstRun = body.findIndex((s: Node) => !/^(FunctionDeclaration|ClassDeclaration)$/.test(s.type));
  const late = firstRun < 0 ? [] : body.filter((s: Node, i: number) => i > firstRun && s.type === 'FunctionDeclaration');
  const early = late.some((s: Node) => body.slice(0, body.indexOf(s)).some((b: Node) => { let hit = false; if (b.type !== 'FunctionDeclaration') walk(b, (x) => { if (x.type === 'Identifier' && x.name === s.id.name) hit = true; }); return hit; }));
  if (!early) late.length = 0;
  const lateLines = late.flatMap((s: Node) => block([s], body[body.indexOf(s) - 1]?.loc.end.line + 1 || 1, s.loc.start.line));
  const rest = block(body.filter((s: Node) => !late.includes(s)), 1, Infinity);
  if (notes.length === 0 && /\bif (not )?\w+(:| and| or)/.test(rest.join('\n')) && [...kinds.values()].some((k) => k === 'list' || k === 'dict')) note('An empty list or object counts as true in JavaScript and false in Python.');

  const head = [...[...imports].sort().map((i) => `import ${i}`), ...(imports.size ? [''] : []), ...[...helpers].flatMap((h) => ['', ...HELPERS[h].split('\n'), '', ''])];
  const code = [...head, ...lateLines, ...(lateLines.length ? ['', ''] : []), ...rest].join('\n').replace(/\n{4,}/g, '\n\n\n').trim();
  return { code: `${code}\n`, notes: unique(notes) };
}
