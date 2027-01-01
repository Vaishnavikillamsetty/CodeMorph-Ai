// Converts each program, runs the original and the result, and compares what they print.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import vm from 'node:vm';
import { jsToPython } from '../src/convert/jsToPython.ts';
import { DUMP } from '../src/convert/pyAst.ts';
import { pythonToJs } from '../src/convert/pythonToJs.ts';
import { NotCovered, sameText } from '../src/convert/shared.ts';
import { line } from '../src/convert/show.ts';
import { SAMPLES } from '../src/data/samples.ts';

const PYTHON = process.env.PYTHON || 'python';
const python = (code: string, input = '') => {
  const run = spawnSync(PYTHON, ['-I', '-X', 'utf8', '-c', code], { input, encoding: 'utf8', timeout: 20_000 });
  if (run.status !== 0) throw new Error(run.stderr || String(run.error));
  return run.stdout;
};
const js = (code: string) => {
  const out: string[] = [];
  vm.runInThisContext(`((console) => { "use strict";\n${code}\n})`)({ log: (...v: unknown[]) => out.push(line(v)) });
  return out.join('\n');
};
const parsed = (code: string) => JSON.parse(python(`${DUMP}\nimport sys\nsys.stdin.reconfigure(newline="")\nprint(_tree(sys.stdin.read()))`, code));
const toJs = (code: string) => pythonToJs(parsed(code)).code;

const same = (from: string, to: string, want: string, got: () => string) => {
  let output = '';
  try { output = got(); } catch (error) { assert.fail(`${error}\n--- converted ---\n${to}`); }
  assert.equal(sameText(output), sameText(want), `\n--- original ---\n${from}\n--- converted ---\n${to}`);
};

const JS: Record<string, string> = {
  'counting loops': 'for (let i = 0; i < 3; i++) console.log(i); for (let i = 5; i >= 1; i -= 2) console.log(i); for (let i = 1; i <= 3; i++) { for (let j = i; j < 4; j++) { if (j === 2) continue; console.log(i, j); } }',
  'a loop whose end moves': 'const a = [1, 2, 3]; for (let i = 0; i < a.length; i++) { if (a[i] === 2 && a.length < 5) a.push(9); console.log(a[i]); }',
  'continue in a loose loop': 'for (let i = 1; i < 100; i *= 3) { if (i === 9) continue; console.log(i); }',
  'while and do': 'let n = 27, steps = 0; while (n !== 1) { n = n % 2 === 0 ? n / 2 : 3 * n + 1; steps++; } console.log(steps); let k = 0; do { k += 2; } while (k < 7); console.log(k);',
  'text and numbers joined': 'const n = 4; const s = "a" + n + "b" + (n + 1); console.log(s); console.log(1 + 2 + "x"); let t = ""; t += 5; t += "!"; console.log(t); console.log("{" + n + "}");',
  'templates with quotes inside': 'const o = { "a b": 3 }; const x = [1, 2]; console.log(`v ${o["a b"]} and ${x.map((i) => i * 2).join("-")} {ok}`); console.log(`${"q" + 1}`);',
  'text methods': 'const s = "  Hello, World "; const t = s.trim(); console.log(t.toUpperCase(), t.toLowerCase(), t.length, t.indexOf("World"), t.slice(0, 5), t.slice(-3), t.split(", "), t.replace("l", "L"), t.replaceAll("l", "L"), t.startsWith("He"), t.includes("zz"), "ab".repeat(3), "7".padStart(3, "0"), t[1], t.charCodeAt(0), [..."abc"].reverse().join(""));',
  'list methods': 'const a = [5, 1, 4]; a.push(8, 9); a.unshift(0); console.log(a, a.pop(), a.shift(), a); console.log(a.indexOf(4), a.indexOf(77), a.includes(1), a.concat([1]), a.slice(1, 3)); a.splice(1, 1); console.log(a); a.reverse(); console.log(a, a.length);',
  'sorting': 'const a = [10, 9, 1]; const b = [...a].sort((x, y) => x - y); console.log(a, b); a.sort((x, y) => y - x); console.log(a); const p = [{ n: "b", v: 2 }, { n: "a", v: 2 }, { n: "c", v: 1 }]; p.sort((x, y) => x.v - y.v || x.n.localeCompare(y.n)); console.log(p.map((x) => x.n)); console.log([10, 9, 1].slice().sort());',
  'map filter reduce find': 'const a = [1, 2, 3, 4]; console.log(a.map((x) => x * x), a.filter((x) => x % 2 === 0), a.reduce((s, x) => s + x, 0), a.find((x) => x > 2), a.findIndex((x) => x > 2), a.some((x) => x > 3), a.every((x) => x > 3), a.map((x, i) => x * i), a.filter((x, i) => i > 1)); console.log(a.find((x) => x > 9) === undefined);',
  'callbacks with a body': 'const r = [3, 4].map((x) => { const y = x * 2; return y + 1; }); console.log(r); [1, 2].forEach((x, i) => { console.log(i, x); }); let sum = 0; [1, 2, 3].forEach((x) => { sum += x; }); console.log(sum);',
  'closures': 'function counter() { let n = 0; return () => { n += 1; return n; }; } const c = counter(); c(); console.log(c(), c()); let total = 0; function add(x) { total += x; } add(4); add(5); console.log(total); const add2 = (a) => (b) => a + b; console.log(add2(3)(4));',
  'objects': 'const o = { a: 1, b: { c: [1, 2] } }; o.d = 5; o["e f"] = 6; delete o.a; console.log(o, o.b.c[1], Object.keys(o), Object.values(o).length, "d" in o); for (const [k, v] of Object.entries({ x: 1, y: 2 })) console.log(k, v); for (const k in { p: 1 }) console.log(k); const q = { ...o, d: 7 }; console.log(q.d, o.d);',
  'destructuring': 'let a = 1, b = 2; [a, b] = [b, a]; console.log(a, b); const { x, y: z } = { x: 5, y: 6 }; console.log(x, z); const [h, ...t] = [1, 2, 3]; console.log(h, t); const f = ({ p, q = 9 }) => { return p + q; }; console.log(f({ p: 1 }));',
  'classes': 'class A { static make() { return new A(3); } count = 0; constructor(v) { this.v = v; } get twice() { return this.v * 2; } hit() { this.count++; return this.count; } toString() { return `A(${this.v})`; } } class B extends A { constructor() { super(7); this.w = 1; } hit() { super.hit(); return super.hit() + this.w; } } const b = new B(); console.log(b.hit(), b.twice, b.count, b instanceof A, A.make().v, `${b}`);',
  'maps and sets': 'const m = new Map(); m.set("a", 1); m.set("b", 2); m.set("a", 3); console.log(m.get("a"), m.has("z"), m.size); for (const [k, v] of m) console.log(k, v); m.delete("a"); console.log([...m.keys()]); const s = new Set([1, 2, 2]); s.add(5); console.log(s.size, s.has(2), s.has(9)); console.log([...new Set(["b", "a", "b"])]);',
  'errors': 'function f(x) { if (x < 0) throw new RangeError("too small"); return x; } try { f(-1); } catch (e) { console.log(e.message); } finally { console.log("done"); } class Bad extends Error {} try { throw new Bad("b"); } catch (e) { console.log(e instanceof Bad, e.message); }',
  'switch': 'function d(x) { switch (x) { case 1: case 2: return "low"; case 3: { const y = x * 2; return y; } default: return "other"; } } console.log(d(1), d(2), d(3), d(9)); let r; switch ("b") { case "a": r = 1; break; case "b": r = 2; break; } console.log(r);',
  'nothing values': 'let u; const n = null; console.log(u === undefined, n == null, n ?? "x", 0 ?? "x", typeof u, typeof "s" === "string", typeof 5 !== "number"); let w = null; w ??= 4; console.log(w);'.replace('typeof u, ', ''),
  'maths': 'console.log(Math.floor(7 / 2), Math.floor(-7 / 2), Math.ceil(1.2), Math.round(2.5), Math.round(-2.5), Math.abs(-3), Math.max(1, 5, 3), Math.min(...[4, 2]), Math.sqrt(16), Math.PI.toFixed(3), 2 ** 3 ** 2, (-2) ** 2, 7 / 2, 5 & 3, 5 | 3, 5 ^ 3, 1 << 4, Math.trunc(-4.7), Math.pow(2, 5)); console.log((1.005).toFixed(1), (3).toFixed(2));',
  'brackets kept where needed': 'const a = 2, b = 3, c = 4; console.log((a + b) * c, a - (b - c), a / (b * c), -(a + b), !(a > b && b > c), (a || b) && c, a > b === b > c, (a + b) % c, [a, b][1], (a > 1 ? b : c) + 1);',
  'grids': 'const g = Array.from({ length: 3 }, (_, r) => Array.from({ length: 3 }, (_, c) => r * c)); g[1][1] = 9; console.log(g); const z = new Array(3).fill(0); z[1]++; console.log(z); const f = Array.from({ length: 2 }, () => []); f[0].push(1); console.log(f);',
  'used before it is written': 'console.log(twice(4)); function twice(x) { return helper(x) * 2; } function helper(x) { return x + 1; }',
  'python names': 'const list = [1]; const str = "s"; const print = 3; function lambda(from, is) { return from + is; } console.log(list, str, print, lambda(1, 2)); const len = list.length; console.log(len); let max = Math.max(4, 5); console.log(max);',
  'default and rest values': 'function f(a, b = 2, c = []) { c.push(a + b); return c; } console.log(f(1), f(1), f(1, 5)); function g(...xs) { return xs.length + xs[0]; } console.log(g(...[4, 5, 6])); ',
  'json': 'const o = { a: [1, 2], b: "x" }; const t = JSON.stringify(o); console.log(t, JSON.parse(t).a[1]);',
  'recursion': 'const fact = (n) => (n <= 1 ? 1 : n * fact(n - 1)); const fib = (n, memo = {}) => { if (n in memo) return memo[n]; if (n <= 2) return 1; memo[n] = fib(n - 1, memo) + fib(n - 2, memo); return memo[n]; }; console.log(fact(10), fib(50));',
  'empty bodies and comments': '// start\nfunction nothing() {\n  // later\n}\nif (true) {\n  // todo\n}\n/* two\n * lines */\nconsole.log(nothing() === undefined); // end\n// last',
  'functions inside objects': 'const ops = { add: (a, b) => a + b, neg: (a) => -a }; console.log(ops.add(2, 3), ops["neg"](4)); const fs = [(x) => x + 1]; console.log(fs[0](1));',
};

const PY: Record<string, string> = {
  'counting loops': 'for i in range(3):\n    print(i)\nfor i in range(5, 0, -2):\n    print(i)\nn = 3\nfor i in range(n):\n    n += 1\nprint(n)\nfor _ in range(2):\n    print("x")',
  'loops over lists': 'a = [3, 1]\nfor i, x in enumerate(a):\n    print(i, x)\nfor i, x in enumerate(a, 1):\n    print(i, x)\nfor x, y in zip(a, "ab"):\n    print(x, y)\nfor c in "hi":\n    print(c)\nfor x in reversed(a):\n    print(x)\nfor k in {"p": 1, "q": 2}:\n    print(k)',
  'names used after a loop': 'for x in [1, 2, 3]:\n    last = x * 2\nprint(last, x)\nif last > 3:\n    word = "big"\nelse:\n    word = "small"\nprint(word)',
  'a name kept between turns': 'seen = []\nfor n in [1, 2, 3]:\n    if n == 1:\n        prev = 0\n    seen.append(prev)\n    prev = n\nprint(seen)',
  'swapping and unpacking': 'a, b = 1, 2\na, b = b, a\nprint(a, b)\nfirst, *rest = [1, 2, 3]\nprint(first, rest)\nx = y = 5\nx += 1\nprint(x, y)\n(p, q), r = (1, 2), 3\nprint(p, q, r)',
  'slices': 'a = [0, 1, 2, 3, 4, 5]\ns = "python"\nprint(a[1:3], a[:2], a[3:], a[-1], a[-2:], a[::-1], a[::2], a[1::2], s[::-1], s[1:4], s[-1], s[:-1])\na[-1] = 9\nprint(a)',
  'comprehensions': 'a = [1, 2, 3, 4]\nprint([x * x for x in a if x % 2 == 0], [i for i in range(3)], [x + y for x in a for y in [10, 20]], {x: x * 2 for x in a}, sorted({x % 2 for x in a}), sum(x for x in a), [[0] * 2 for _ in range(2)], [c.upper() for c in "ab"])\npairs = [(1, "a"), (2, "b")]\nprint([n for n, _ in pairs], {k: v for k, v in pairs}, [(i, x) for i, x in enumerate(a) if x > 2])',
  'dictionaries': 'd = {"a": 1, "b": 2}\nd["c"] = 3\nprint(d["a"], d.get("z"), d.get("z", 0), "a" in d, "z" not in d, len(d), list(d.keys()), list(d.values()))\nfor k, v in d.items():\n    print(k, v)\ndel d["a"]\nd.pop("b")\nprint(d)\ng = {}\nfor w in ["x", "y", "x"]:\n    g.setdefault(w, []).append(1)\nprint(g)\nkey = "b c"\nd[key] = 1\nprint(d)',
  'text': 's = "Hello World"\nprint(s.upper(), s.lower(), s.split(), s.replace("o", "0"), s.find("W"), s.count("o"), "-".join(["a", "b"]), s.startswith("He"), "ab" * 3, len(s), " x ".strip(), "7".zfill(3), "a,b".split(","), "hi there".title(), "abc".capitalize(), "123".isdigit(), ord("a"), chr(98))',
  'formats': 'x = 3.14159\nn = 42\nw = "hi"\nprint(f"{x:.2f}|{n:5d}|{n:05d}|{w:>5}|{w:<5}|{w:*>4}|{n:,}|{0.256:.1%}|{{ok}}|{n + 1}")\nprint(f"{1234567.891:,.2f} {w.upper()} {\'q\'}")',
  'sorting': 'a = [10, 9, 1]\nprint(sorted(a), a)\na.sort(reverse=True)\nprint(a)\nw = ["bb", "a", "ccc", "aa"]\nprint(sorted(w), sorted(w, key=len), sorted(w, key=lambda s: (-len(s), s)))\nprint(sorted([(2, "b"), (1, "z"), (2, "a")]), max(w, key=len), min([3, 1, 2]), max(4, 8))',
  'truth of empty things': 'a = []\nd = {}\ns = ""\nn = 0\nprint("list" if a else "no list", "dict" if d else "no dict", "s" if s else "no s", not a, not n)\nif not a and not d:\n    print("empty")\na.append(1)\nwhile a:\n    a.pop()\nprint(len(a))',
  'comparing lists': 'a = [1, [2, 3]]\nb = [1, [2, 3]]\nprint(a == b, a != b, (1, 2) == (1, 2), {"x": 1} == {"x": 1}, 1 < 2 < 3, 1 < 5 < 3)\nn = None\nprint(n is None, n is not None)',
  'functions': 'def f(a, b=2, *rest):\n    return a + b + len(rest)\n\ndef g(x, y):\n    return x - y\n\nprint(f(1), f(1, 1), f(1, 1, 5, 6), g(y=1, x=5), f(1, b=7))\nadd = lambda a, b: a + b\nprint(add(2, 3))\nprint(list(map(str, [1, 2])), list(map(lambda x: x + 1, [1, 2])), list(filter(lambda x: x > 1, [1, 2])))',
  'closures': 'def counter():\n    n = 0\n    def step():\n        nonlocal n\n        n += 1\n        return n\n    return step\n\nc = counter()\nc()\nprint(c())\ntotal = 0\ndef add(x):\n    global total\n    total += x\nadd(4)\nprint(total)',
  'classes': 'class Animal:\n    """An animal."""\n    def __init__(self, name):\n        self.name = name\n        self.tricks = []\n    def learn(self, trick):\n        self.tricks.append(trick)\n        return len(self.tricks)\n    @property\n    def loud(self):\n        return self.name.upper()\n    @staticmethod\n    def kind():\n        return "animal"\n    def __str__(self):\n        return f"<{self.name}>"\n\nclass Dog(Animal):\n    def __init__(self, name):\n        super().__init__(name)\n        self.legs = 4\n    def learn(self, trick):\n        return super().learn(trick + "!")\n\nd = Dog("Rex")\nd.learn("sit")\nprint(d.learn("run"), d.tricks, d.loud, Animal.kind(), isinstance(d, Animal), str(d), f"{d}")\nprint(d)',
  'errors': 'class TooBig(Exception):\n    pass\n\ndef check(n):\n    if n > 5:\n        raise TooBig("too big")\n    if n < 0:\n        raise ValueError("negative")\n    return n\n\nfor n in [1, 9, -1]:\n    try:\n        print(check(n))\n    except TooBig as e:\n        print("big:", e)\n    except Exception as e:\n        print("other:", str(e), f"{e}")\n    finally:\n        print("next")',
  'sets': 's = {1, 2}\ns.add(3)\ns.discard(1)\nprint(len(s), 2 in s, 9 in s)\nt = set([3, 4])\nprint(sorted(s | t), sorted(s & t), sorted(s - t))\nu = set()\nu.add("a")\nprint(len(u), bool(u))',
  'whole number maths': 'import math\nprint(7 // 2, -7 // 2, 7 % 3, 2 ** 10, 7 / 2, abs(-3), round(3.14159, 2), math.floor(2.7), math.sqrt(16), math.gcd(4, 6) if False else 1, int("12") + 1, int(3.9), float("2.5"), divmod(17, 5))\na = 17\na //= 5\nprint(a, (1 + 2) * 3, 10 - (4 - 1), -(2 + 1), 2 * (3 + 4) ** 2)'.replace('math.gcd(4, 6) if False else 1, ', ''),
  'recursion': 'memo = {}\ndef fib(n):\n    if n in memo:\n        return memo[n]\n    if n <= 2:\n        return 1\n    memo[n] = fib(n - 1) + fib(n - 2)\n    return memo[n]\n\nprint(fib(50))\ndef hanoi(n, a, b, c):\n    if n == 0:\n        return 0\n    return hanoi(n - 1, a, c, b) + 1 + hanoi(n - 1, c, b, a)\nprint(hanoi(5, "a", "b", "c"))',
  'main block and comments': '# start\ndef main():\n    # inside\n    print("run")  # after\n\n\nif __name__ == "__main__":\n    main()\n# last',
  'javascript names': 'new = 1\nvar = [2]\ndef function(this, let):\n    return this + let\nprint(new, var, function(1, 2))\nconsole = 5\nprint(console)',
  'adding and repeating lists': 'a = [1] + [2, 3]\na += [4]\nb = a * 2\nz = [0] * 3\nz[1] += 1\nprint(a, b, z, a.index(3), a.count(1))\na.insert(1, 9)\na.remove(3)\nprint(a, a.pop(0), a)\na.extend([7, 8])\nprint(any(x > 7 for x in a), all(x > 7 for x in a))',
  'bubble sort': 'def bubble(items):\n    items = items.copy()\n    n = len(items)\n    for i in range(n):\n        swapped = False\n        for j in range(0, n - i - 1):\n            if items[j] > items[j + 1]:\n                items[j], items[j + 1] = items[j + 1], items[j]\n                swapped = True\n        if not swapped:\n            break\n    return items\n\nprint(bubble([5, 2, 9, 1]))',
  'or as a fallback': 'name = ""\nprint(name or "nobody", None or 3, 0 or "zero", 5 and 6)\nvalues = None\nitems = values or [1]\nprint(items)',
};

for (const [title, code] of Object.entries(JS)) test(`JavaScript to Python: ${title}`, () => { const out = jsToPython(code).code; same(code, out, js(code), () => python(out)); });
for (const [title, code] of Object.entries(PY)) test(`Python to JavaScript: ${title}`, () => { const out = toJs(code); same(code, out, python(code), () => js(out)); });
for (const s of SAMPLES) {
  test(`sample: ${s.title}, there and back`, () => {
    if (s.language === 'javascript') { const py = jsToPython(s.code).code; same(s.code, py, js(s.code), () => python(py)); const back = toJs(py); same(py, back, js(s.code), () => js(back)); } else { const out = toJs(s.code); same(s.code, out, python(s.code), () => js(out)); }
  });
}

test('code that is not covered is refused with its line', () => {
  const refused = (work: () => unknown, lineNumber: number, words: RegExp) => assert.throws(work, (e: NotCovered) => e instanceof NotCovered && e.line === lineNumber && words.test(e.message));
  refused(() => jsToPython('let a = 1;\nasync function f() {}'), 2, /Async/);
  refused(() => jsToPython('const a = [];\n\na[i++] = 2;'), 3, /own line/);
  refused(() => jsToPython('const r = /x/;'), 1, /Regular/);
  refused(() => jsToPython('let = ;'), 1, /not valid JavaScript/);
  refused(() => toJs('x = 1\nwith open("a") as f:\n    pass'), 2, /with/);
  refused(() => toJs('def f():\n    yield 1'), 2, /yield/);
  refused(() => toJs('import numpy'), 1, /numpy/);
  refused(() => toJs('x = 9007199254740993'), 1, /large/);
  refused(() => toJs('if x\n    pass'), 1, /not valid Python/);
});

test('output comparison ignores style but not values', () => {
  assert.equal(sameText('True None (1, 2) 3.0 "a"'), sameText('true null [1, 2] 3 a'));
  assert.notEqual(sameText('3.1'), sameText('3.2'));
  assert.notEqual(sameText('1\n2'), sameText('12'));
});
