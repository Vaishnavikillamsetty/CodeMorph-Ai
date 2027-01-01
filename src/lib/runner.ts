import { DUMP } from '../convert/pyAst.ts';
import { show } from '../convert/show.ts';

export interface Run { output: string; error?: string }
const LIMIT = 20_000; // characters of output kept
const SECONDS = 6;
const PYODIDE = 'https://cdn.jsdelivr.net/pyodide/v0.27.7/full/';

// Code runs in a worker, so an endless loop cannot freeze the page.
const start = (source: string) => {
  const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
  const worker = new Worker(url);
  URL.revokeObjectURL(url);
  return worker;
};

export function runJs(code: string): Promise<Run> {
  const worker = start(`
    const show = ${show.toString()};
    let out = "";
    const print = (...v) => { if (out.length < ${LIMIT}) out += v.map((x) => show(x)).join(" ") + "\\n"; else throw new Error("Stopped: too much output."); };
    const console = { log: print, info: print, warn: print, error: print };
    onmessage = ({ data }) => {
      let error;
      try { new Function("console", '"use strict";\\n' + data)(console); } catch (e) { error = String(e); }
      postMessage({ output: out, error });
    };`);
  return new Promise((done) => {
    const finish = (run: Run) => { clearTimeout(timer); worker.terminate(); done(run); };
    const timer = setTimeout(() => finish({ output: '', error: `Stopped after ${SECONDS} seconds.` }), SECONDS * 1000);
    worker.onmessage = (e) => finish(e.data);
    worker.onerror = (e) => finish({ output: '', error: e.message });
    worker.postMessage(code);
  });
}

/* ---------- Python: the real interpreter, compiled for the browser ---------- */

const SETUP = `${DUMP}
import contextlib as _ctx

class _Out(_io.StringIO):
    def write(self, text):
        if self.tell() > ${LIMIT}:
            raise RuntimeError("Stopped: too much output.")
        return super().write(text)

def _run(source):
    out, error = _Out(), None
    with _ctx.redirect_stdout(out):
        try:
            exec(compile(source, "program.py", "exec"), {"__name__": "__main__"})
        except BaseException as problem:
            error = f"{type(problem).__name__}: {problem}"
    return _json.dumps({"output": out.getvalue(), "error": error})
`;
const SOURCE = `
  importScripts(${JSON.stringify(`${PYODIDE}pyodide.js`)});
  const ready = loadPyodide({ indexURL: ${JSON.stringify(PYODIDE)} }).then((py) => { py.runPython(${JSON.stringify(SETUP)}); return py; });
  ready.then(() => postMessage({ ready: true }), (e) => postMessage({ failed: String(e) }));
  onmessage = async ({ data: { id, work, code } }) => {
    const py = await ready;
    const f = py.globals.get(work === "tree" ? "_tree" : "_run");
    try { postMessage({ id, result: f(code) }); } catch (e) { postMessage({ id, problem: String(e).trim().split("\\n").pop() }); } finally { f.destroy(); }
  };`;

let worker: Worker | null = null;
let loading: Promise<void> | null = null;
let next = 0;
const NO_PYTHON = 'Python could not be loaded. Check your connection, then try again.';
const drop = () => { worker?.terminate(); worker = null; loading = null; };

function loadPython(): Promise<void> {
  loading ??= new Promise((ready, fail) => {
    const mine = start(SOURCE);
    worker = mine;
    const stop = () => { clearTimeout(timer); drop(); fail(new Error(NO_PYTHON)); };
    const timer = setTimeout(stop, 90_000);
    mine.onerror = stop;
    mine.onmessage = (e) => { if (e.data.ready) { clearTimeout(timer); ready(); } else if (e.data.failed) stop(); };
  });
  return loading;
}
export const pythonReady = () => loading !== null;

let line: Promise<unknown> = Promise.resolve();
function ask(work: 'tree' | 'run', code: string): Promise<any> {
  const job = line.then(async () => {
    await loadPython();
    const id = (next += 1);
    return new Promise((done, fail) => {
      const timer = setTimeout(() => { drop(); fail(new Error(`Stopped after ${SECONDS} seconds.`)); }, SECONDS * 1000);
      worker!.onmessage = ({ data }) => { if (data.id !== id) return; clearTimeout(timer); if (data.problem) fail(new Error(data.problem)); else done(JSON.parse(data.result)); };
      worker!.postMessage({ id, work, code });
    });
  });
  line = job.catch(() => {});
  return job;
}
export const pythonTree = (code: string) => ask('tree', code);
export const runPython = async (code: string): Promise<Run> => {
  try { return await ask('run', code); } catch (e: any) { if (e.message === NO_PYTHON) throw e; return { output: '', error: e.message }; }
};
