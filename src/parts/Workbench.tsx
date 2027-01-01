import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { jsToPython } from '../convert/jsToPython.ts';
import { pythonToJs } from '../convert/pythonToJs.ts';
import { NotCovered, sameText } from '../convert/shared.ts';
import { LANGUAGES, languageName } from '../data/languages.ts';
import { SAMPLES } from '../data/samples.ts';
import { api, hasServer, type User } from '../lib/api.ts';
import { pythonReady, pythonTree, runJs, runPython, type Run } from '../lib/runner.ts';
import { pairs } from '../lib/tokens.ts';
import { Editor, type EditorHandle } from './Editor.tsx';

export interface Work { from: string; to: string; source: string; result: string }
const MOST = 20_000;
const local = (id: string) => id === 'javascript' || id === 'python';
const ENDINGS: Record<string, string> = { javascript: 'js', python: 'py', typescript: 'ts', java: 'java', c: 'c', cpp: 'cpp', csharp: 'cs', go: 'go', rust: 'rs', php: 'php', ruby: 'rb', kotlin: 'kt', swift: 'swift', dart: 'dart', scala: 'scala', r: 'r' };

/** Sends copies of the shared words from one editor to the other. */
function fly(from: EditorHandle, to: EditorHandle, source: string, result: string) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const layer = document.createElement('div');
  layer.className = 'flying';
  layer.setAttribute('aria-hidden', 'true');
  const moves = pairs(source, result).slice(0, 90).flatMap(([a, b]) => { const [x, y] = [from.spot(a.at), to.spot(b.at)]; return x && y ? [{ text: a.text, x, y }] : []; });
  if (!moves.length) return;
  document.body.append(layer);
  const runs = moves.map(({ text, x, y }, i) => {
    const word = document.createElement('span');
    word.textContent = text;
    layer.append(word);
    const lift = Math.min(x.top, y.top) - 30 - (i % 5) * 12;
    return word.animate([
      { transform: `translate(${x.left}px, ${x.top}px)`, opacity: 1 },
      { transform: `translate(${(x.left + y.left) / 2}px, ${lift}px) rotate(${(i % 7) - 3}deg) scale(1.15)`, opacity: 1, offset: 0.5 },
      { transform: `translate(${y.left}px, ${y.top}px)`, opacity: 1, offset: 0.92 },
      { transform: `translate(${y.left}px, ${y.top}px)`, opacity: 0 },
    ], { duration: 850, delay: Math.min(i * 9, 500), easing: 'cubic-bezier(.5,0,.2,1)', fill: 'both' }).finished;
  });
  Promise.allSettled(runs).then(() => layer.remove());
}

type Check = { state: 'busy' } | { state: 'done'; from: Run; to: Run; same: boolean } | { state: 'failed'; why: string };
interface Props { user: User | null; opened: Work | null; signIn: () => void; done: (work: Work) => void; spent: () => void }

export function Workbench({ user, opened, signIn, done, spent }: Props) {
  const [from, setFrom] = useState('javascript');
  const [to, setTo] = useState('python');
  const [source, setSource] = useState(SAMPLES[0].code);
  const [result, setResult] = useState('');
  const [notes, setNotes] = useState<string[]>([]);
  const [problem, setProblem] = useState<{ text: string; line?: number } | null>(null);
  const [busy, setBusy] = useState('');
  const [check, setCheck] = useState<Check | null>(null);
  const [copied, setCopied] = useState(false);
  const left = useRef<EditorHandle>(null);
  const right = useRef<EditorHandle>(null);
  const turn = useRef(0);
  const choices = hasServer ? LANGUAGES : LANGUAGES.filter(([id]) => local(id));
  const builtIn = local(from) && local(to);

  const clear = () => { turn.current += 1; setResult(''); setNotes([]); setProblem(null); setCheck(null); setBusy(''); };
  useEffect(() => { if (opened) { clear(); setFrom(opened.from); setTo(opened.to); setSource(opened.source); setResult(opened.result); } }, [opened]);

  const pickFrom = (id: string) => { clear(); if (id === to) setTo(from); setFrom(id); };
  const pickTo = (id: string) => { clear(); if (id === from) setFrom(to); setTo(id); };
  const sample = (title: string) => { const s = SAMPLES.find((x) => x.title === title); if (!s) return; clear(); setFrom(s.language); if (to === s.language || !local(to)) setTo(s.language === 'python' ? 'javascript' : 'python'); setSource(s.code); };
  const swap = () => { const next = result || source; clear(); setFrom(to); setTo(from); setSource(next); };

  async function convert(withAi = false) {
    const mine = (turn.current += 1);
    setProblem(null); setCheck(null); setResult(''); setNotes([]);
    if (!source.trim()) return setProblem({ text: 'Write or paste some code first.' });
    if (source.length > MOST) return setProblem({ text: `This is too long. Use up to ${MOST.toLocaleString('en')} characters.` });
    const ai = withAi || !builtIn;
    if (ai && !user) return signIn();
    setBusy(ai ? 'The AI is writing' : from === 'python' && !pythonReady() ? 'Starting Python, a few seconds the first time' : 'Converting');
    try {
      const made = ai ? await api.convert(from, to, source).then((r) => ({ code: r.target_code, notes: r.notes })) : from === 'javascript' ? jsToPython(source) : pythonToJs(await pythonTree(source));
      if (mine !== turn.current) return;
      flushSync(() => { setResult(made.code); setNotes(made.notes); setBusy(''); });
      if (left.current && right.current) fly(left.current, right.current, source, made.code);
      done({ from, to, source, result: made.code });
      if (ai) spent();
    } catch (e: any) {
      if (mine !== turn.current) return;
      if (e instanceof NotCovered) { setProblem({ text: /^This is not valid/.test(e.message) ? e.message : `Not covered yet: ${e.message.replace(/\.$/, '')}.`, line: e.line }); left.current?.go(e.line); } else setProblem({ text: e.message });
    }
    setBusy('');
  }

  async function compare() {
    const mine = turn.current;
    setCheck({ state: 'busy' });
    const run = (id: string, code: string) => (id === 'python' ? runPython(code) : runJs(code));
    try {
      const [a, b] = await Promise.all([run(from, source), run(to, result)]);
      if (mine === turn.current) setCheck({ state: 'done', from: a, to: b, same: !a.error && !b.error && sameText(a.output) === sameText(b.output) });
    } catch (e: any) { if (mine === turn.current) setCheck({ state: 'failed', why: e.message }); }
  }
  const copy = async () => { try { await navigator.clipboard.writeText(result); setCopied(true); setTimeout(() => setCopied(false), 1600); } catch { setProblem({ text: 'Your browser blocked copying. Select the code and copy it yourself.' }); } };
  const save = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([result])); a.download = `program.${ENDINGS[to] || 'txt'}`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); };
  const options = choices.map(([id, name]) => <option key={id} value={id}>{name}</option>);

  return (
    <section className="bench" id="convert" aria-label="Converter">
      <div className="sheet from">
        <div className="bar">
          <select aria-label="From" value={from} onChange={(e) => pickFrom(e.target.value)}>{options}</select>
          <select aria-label="Try a sample" value="" onChange={(e) => sample(e.target.value)}><option value="" disabled>Samples</option>{SAMPLES.map((s) => <option key={s.title}>{s.title}</option>)}</select>
        </div>
        <Editor ref={left} dark value={source} language={from} label="Your code" hint="Paste your code here" onChange={(v) => { setSource(v); turn.current += 1; setCheck(null); setProblem(null); setResult(''); setNotes([]); setBusy(''); }} />
      </div>
      <div className="middle">
        <button type="button" className="go" disabled={Boolean(busy)} onClick={() => convert()}>{busy ? 'Working' : 'Convert'}</button>
        <button type="button" className="swap" onClick={swap} aria-label="Swap the two languages"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 8h16l-5-5M21 16H5l5 5" /></svg></button>
      </div>
      <div className={busy ? 'sheet to busy' : 'sheet to'}>
        <div className="bar">
          <select aria-label="To" value={to} onChange={(e) => pickTo(e.target.value)}>{options}</select>
          {result && <><button type="button" onClick={copy}>{copied ? 'Copied' : 'Copy'}</button><button type="button" onClick={save}>Download</button></>}
        </div>
        <Editor ref={right} value={result} language={to} label="Converted code" readOnly />
        {!result && <div className="empty" role="status">{busy ? <><span className="dots" aria-hidden="true"><i /><i /><i /></span>{busy}</> : problem ? <div className="trouble"><strong>{problem.line ? `Line ${problem.line}` : 'Not converted'}</strong><p>{problem.text}</p>{builtIn && hasServer && problem.line && <button type="button" onClick={() => convert(true)}>Ask the AI instead</button>}</div> : <p>Your {languageName(to)} appears here.</p>}</div>}
      </div>
      {result && (
        <div className="proof">
          {notes.length > 0 && <div className="notes"><h2>Worth knowing</h2><ul>{notes.map((n) => <li key={n}>{n}</li>)}</ul></div>}
          {builtIn ? (
            <div className="checks">
              <div className="lead"><h2>Does it still do the same thing?</h2><button type="button" className="run" disabled={check?.state === 'busy'} onClick={compare}>{check?.state === 'busy' ? (pythonReady() ? 'Running both' : 'Starting Python') : 'Run both and compare'}</button></div>
              {check?.state === 'failed' && <p className="why" role="alert">{check.why}</p>}
              {check?.state === 'done' && (
                <div className="outputs" role="status">
                  {[[from, check.from], [to, check.to]].map(([id, run]) => { const r = run as Run; return <div key={id as string}><h3>{languageName(id as string)} printed</h3><pre tabIndex={0}>{r.output || (r.error ? '' : 'Nothing')}{r.error && <em>{r.error}</em>}</pre></div>; })}
                  <p className={check.same ? 'stamp yes' : 'stamp no'}>{check.same ? 'Same output' : check.from.error ? 'The original has an error' : check.to.error ? 'The new code has an error' : 'The outputs differ'}</p>
                </div>
              )}
            </div>
          ) : <p>An AI wrote this. Read it and run it before you use it.</p>}
        </div>
      )}
    </section>
  );
}
