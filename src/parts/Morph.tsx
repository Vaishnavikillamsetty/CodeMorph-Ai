import { useEffect, useMemo, useState } from 'react';
import { pairs, tokens } from '../lib/tokens.ts';

const SHOW: [js: string, python: string][] = [
  ['for (let i = 0; i < 3; i++) {\n  console.log("tick", i);\n}', 'for i in range(3):\n    print("tick", i)'],
  ['const big = ages.filter(\n  (age) => age > 18\n);', 'big = [\n    age for age in ages if age > 18\n]'],
  ['if (name === null) {\n  throw new Error("Who?");\n}', 'if name is None:\n    raise Exception("Who?")'],
];
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const spot = (code: string, at: number) => { const before = code.slice(0, at).split('\n'); return { '--row': before.length - 1, '--col': before[before.length - 1].length } as React.CSSProperties; };

/** One small program that keeps turning into the other. Shared words travel, the rest is swapped. */
export function Morph() {
  const [step, setStep] = useState(0);
  const [paused, setPaused] = useState(still);
  useEffect(() => {
    if (paused) return undefined;
    const timer = setInterval(() => setStep((s) => (s + 1) % (SHOW.length * 2)), 2600);
    return () => clearInterval(timer);
  }, [paused]);
  const pair = SHOW[Math.floor(step / 2)];
  const python = step % 2 === 1;
  const pieces = useMemo(() => {
    const shared = pairs(pair[0], pair[1]);
    const [a, b] = [new Set(shared.map(([x]) => x.at)), new Set(shared.map(([, y]) => y.at))];
    return [
      ...shared.map(([x, y], i) => ({ key: `s${i}`, text: x.text, js: x.at, py: y.at })),
      ...tokens(pair[0]).filter((t) => !a.has(t.at)).map((t) => ({ key: `j${t.at}`, text: t.text, js: t.at, py: null })),
      ...tokens(pair[1]).filter((t) => !b.has(t.at)).map((t) => ({ key: `p${t.at}`, text: t.text, js: null, py: t.at })),
    ];
  }, [pair]);
  return (
    <div className={python ? 'morph python' : 'morph'}>
      <div className="stage" aria-hidden="true" key={Math.floor(step / 2)}>
        {pieces.map((p) => {
          const here = python ? p.py : p.js;
          const place = here ?? (python ? p.js : p.py)!;
          const code = here === null ? pair[python ? 0 : 1] : pair[python ? 1 : 0];
          return <span key={p.key} className={`${p.js !== null && p.py !== null ? 'shared' : 'own'}${here === null ? ' away' : ''}`} style={spot(code, place)}>{p.text}</span>;
        })}
      </div>
      <div className="names"><span>JavaScript</span><i aria-hidden="true" /><span>Python</span>
        <button type="button" onClick={() => setPaused(!paused)}>{paused ? 'Play' : 'Pause'}</button></div>
    </div>
  );
}
