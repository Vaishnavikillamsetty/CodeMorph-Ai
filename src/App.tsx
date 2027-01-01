import { useCallback, useEffect, useRef, useState } from 'react';
import { languageName } from './data/languages.ts';
import { api, hasServer, type Saved, type User } from './lib/api.ts';
import { Morph } from './parts/Morph.tsx';
import { Workbench, type Work } from './parts/Workbench.tsx';

const KEY = 'codemorph-history';
const readLocal = (): Saved[] => { try { const list = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(list) ? list : []; } catch { return []; } };
const writeLocal = (list: Saved[]) => { try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { /* Private mode or full storage: history lasts until the page closes. */ } };

function Dialog({ title, close, wide, children }: { title: string; close: () => void; wide?: boolean; children: React.ReactNode }) {
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (!box.current!.open) box.current!.showModal(); }, []);
  return (
    <dialog ref={box} className={wide ? 'wide' : ''} aria-label={title} onClose={close} onClick={(e) => e.target === box.current && box.current.close()}>
      <div className="inside"><header><h2>{title}</h2><button type="button" onClick={() => box.current!.close()}>Close</button></header>{children}</div>
    </dialog>
  );
}

function Account({ done }: { done: (user: User) => void }) {
  const [isNew, setNew] = useState(false);
  const [why, setWhy] = useState('');
  const [busy, setBusy] = useState(false);
  const send = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    setBusy(true); setWhy('');
    try { done(isNew ? await api.signUp(d.name, d.email, d.password) : await api.signIn(d.email, d.password)); } catch (error: any) { setWhy(error.message); setBusy(false); }
  };
  return (
    <form onSubmit={send}>
      <p>JavaScript and Python need no account. The other languages use a paid AI service, so they need one.</p>
      {isNew && <label>Name<input name="name" required minLength={2} maxLength={100} autoComplete="name" /></label>}
      <label>Email<input name="email" type={isNew ? 'email' : 'text'} required autoComplete="email" /></label>
      <label>Password<input name="password" type="password" required minLength={isNew ? 8 : 1} autoComplete={isNew ? 'new-password' : 'current-password'} /></label>
      {why && <p className="why" role="alert">{why}</p>}
      <button className="run" disabled={busy}>{isNew ? 'Create my account' : 'Sign in'}</button>
      <button type="button" className="text" onClick={() => { setNew(!isNew); setWhy(''); }}>{isNew ? 'I already have an account' : 'Create an account'}</button>
    </form>
  );
}

function History({ items, open, forget, why }: { items: Saved[] | null; open: (s: Saved) => void; forget: (id: number) => void; why: string }) {
  if (why) return <p className="why">{why}</p>;
  if (!items) return <p>Opening your history</p>;
  if (!items.length) return <p>Nothing here yet. Each conversion is kept {hasServer ? 'in your account or this browser' : 'in this browser only'}.</p>;
  return (
    <ul className="past">
      {items.map((s) => (
        <li key={s.id}><button type="button" onClick={() => open(s)}><strong>{languageName(s.source_language)} to {languageName(s.target_language)}</strong><code>{s.source_code.trim().split('\n').find((l) => !/^\s*(\/\/|#|import|$)/.test(l))?.trim() || 'Code'}</code><span>{new Date(s.created_at).toLocaleString('en', { dateStyle: 'medium', timeStyle: 'short' })}</span></button>
          <button type="button" className="text" onClick={() => forget(s.id)}>Delete<span className="hide"> this conversion</span></button></li>
      ))}
    </ul>
  );
}

function Admin({ me }: { me: User }) {
  const [figures, setFigures] = useState<Awaited<ReturnType<typeof api.metrics>> | null>(null);
  const [people, setPeople] = useState<User[]>([]);
  const [search, setSearch] = useState('');
  const [why, setWhy] = useState('');
  useEffect(() => { api.metrics().then(setFigures).catch((e) => setWhy(e.message)); }, []);
  useEffect(() => { const t = setTimeout(() => api.people(search).then((r) => setPeople(r.users)).catch((e) => setWhy(e.message)), 250); return () => clearTimeout(t); }, [search]);
  const change = async (u: User, body: Parameters<typeof api.change>[1]) => { setWhy(''); try { const r = await api.change(u.id, body); setPeople((list) => list.map((x) => (x.id === u.id ? r.user : x))); } catch (e: any) { setWhy(e.message); } };
  const most = Math.max(1, ...(figures?.pairs.map((p) => p.count) || []));
  return (
    <div className="admin">
      {why && <p className="why" role="alert">{why}</p>}
      {figures && <><p className="figures"><span><b>{figures.users.total}</b> people</span><span><b>{figures.users.new_today}</b> joined today</span><span><b>{figures.conversions.total}</b> AI conversions</span><span><b>{figures.conversions.today}</b> today</span></p>
        {figures.pairs.length > 0 && <ul className="bars">{figures.pairs.map((p) => <li key={p.source + p.target}><span>{languageName(p.source)} to {languageName(p.target)}</span><i style={{ width: `${(p.count / most) * 100}%` }} /><b>{p.count}</b></li>)}</ul>}</>}
      <label>Find a person<input type="search" value={search} onChange={(e) => setSearch(e.target.value)} /></label>
      <div className="table"><table><thead><tr><th>Person</th><th>Free uses</th><th>Role</th><th>Access</th></tr></thead><tbody>
        {people.map((u) => <tr key={u.id}><td><strong>{u.full_name}</strong><br />{u.email}</td><td>{u.free_credits_used}{u.free_credits_used > 0 && u.id !== me.id && <button type="button" className="text" onClick={() => change(u, { free_credits_used: 0 })}>Reset</button>}</td>
          <td><select aria-label={`Role of ${u.full_name}`} value={u.role} disabled={u.id === me.id} onChange={(e) => change(u, { role: e.target.value as User['role'] })}><option value="USER">Free</option><option value="PRO">Unlimited</option><option value="ADMIN">Admin</option></select></td>
          <td>{u.id === me.id ? 'You' : <button type="button" className="text" onClick={() => change(u, { is_active: !u.is_active })}>{u.is_active ? 'Turn off' : 'Turn on'}</button>}</td></tr>)}
      </tbody></table></div>
    </div>
  );
}

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [dialog, setDialog] = useState<'account' | 'history' | 'admin' | null>(null);
  const [items, setItems] = useState<Saved[] | null>(null);
  const [why, setWhy] = useState('');
  const [opened, setOpened] = useState<Work | null>(null);
  const refresh = useCallback(() => { if (api.remembered()) api.me().then(setUser).catch(() => setUser(null)); }, []);
  useEffect(refresh, [refresh]);

  const showHistory = async () => {
    setWhy(''); setItems(null); setDialog('history');
    const here = readLocal();
    if (!user) return setItems(here);
    try { setItems([...(await api.history()), ...here].sort((a, b) => b.created_at.localeCompare(a.created_at))); } catch (e: any) { setWhy(e.message); }
  };
  const keep = (w: Work) => {
    // The server already keeps what its AI wrote.
    if (![w.from, w.to].every((x) => x === 'javascript' || x === 'python')) return;
    const list = readLocal().filter((s) => s.source_code !== w.source || s.target_language !== w.to);
    writeLocal([{ id: -Date.now(), source_language: w.from, target_language: w.to, source_code: w.source, target_code: w.result, created_at: new Date().toISOString() }, ...list].slice(0, 20));
  };
  const forget = async (id: number) => {
    try { if (id > 0) await api.forget(id); else writeLocal(readLocal().filter((s) => s.id !== id)); setItems((list) => list!.filter((s) => s.id !== id)); } catch (e: any) { setWhy(e.message); }
  };
  return (
    <>
      <a className="skip" href="#convert">Skip to the converter</a>
      <header className="top"><a className="brand" href="#top"><span aria-hidden="true">&lt;]</span>CodeMorph</a>
        <nav aria-label="Main"><button type="button" onClick={showHistory}>History</button>
          {user?.role === 'ADMIN' && <button type="button" onClick={() => setDialog('admin')}>People</button>}
          {hasServer && (user ? <button type="button" onClick={() => { api.signOut(); setUser(null); }}>Sign out</button> : <button type="button" onClick={() => setDialog('account')}>Sign in</button>)}</nav></header>
      <main id="top">
        <section className="hero"><div><h1>New language. Same meaning.</h1><p>Turn JavaScript into Python, or Python into JavaScript. Then run both, right here, to see that they agree.</p></div><Morph /></section>
        {user?.role === 'USER' && <p className="left">{user.remaining_free_credits} free AI conversions left. JavaScript and Python are always free.</p>}
        <Workbench user={user} opened={opened} signIn={() => setDialog('account')} done={keep} spent={refresh} />
        <section className="how"><h2>It reads the code. It does not guess.</h2><div>
          <p>Your program is parsed into a tree, the same way a compiler does it, and written out again in the other language. Python is read by the real Python, running in your browser.</p>
          <p>It covers functions, classes, loops, lists, dictionaries, text, errors and more. When something is not covered, such as async code, it stops and shows you the line.</p>
          <p>Nothing you {hasServer ? 'convert between these two languages' : 'type'} leaves your computer.</p></div></section>
      </main>
      <footer>Built by Vaishnavi Killamsetty.</footer>
      {dialog === 'account' && <Dialog title="Your account" close={() => setDialog(null)}><Account done={(u) => { setUser(u); setDialog(null); refresh(); }} /></Dialog>}
      {dialog === 'history' && <Dialog title="History" close={() => setDialog(null)}><History items={items} why={why} forget={forget} open={(s) => { setOpened({ from: s.source_language, to: s.target_language, source: s.source_code, result: s.target_code }); setDialog(null); document.getElementById('convert')?.scrollIntoView(); }} /></Dialog>}
      {dialog === 'admin' && user && <Dialog wide title="People" close={() => setDialog(null)}><Admin me={user} /></Dialog>}
    </>
  );
}
