import { javascript } from '@codemirror/lang-javascript';
import { python } from '@codemirror/lang-python';
import { HighlightStyle, indentUnit, syntaxHighlighting } from '@codemirror/language';
import { Compartment, EditorState } from '@codemirror/state';
import { EditorView, placeholder } from '@codemirror/view';
import { tags as t } from '@lezer/highlight';
import { minimalSetup } from 'codemirror';
import { lineNumbers } from '@codemirror/view';
import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';

const colours = (c: { word: string; text: string; number: string; name: string; note: string }) => syntaxHighlighting(HighlightStyle.define([
  { tag: [t.keyword, t.operatorKeyword, t.controlKeyword, t.definitionKeyword], color: c.word, fontWeight: '600' },
  { tag: [t.string, t.special(t.string)], color: c.text },
  { tag: [t.number, t.bool, t.null], color: c.number },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.className, t.definition(t.function(t.variableName))], color: c.name },
  { tag: [t.comment, t.docString], color: c.note, fontStyle: 'italic' },
]));
const DARK = colours({ word: '#ff9142', text: '#ffc9e3', number: '#8fd8ff', name: '#fff1a8', note: '#b79cc4' });
const LIGHT = colours({ word: '#2b36e0', text: '#b3206b', number: '#0b6e8f', name: '#8a3b00', note: '#6d5b76' });
const language = (id: string) => (id === 'python' ? [python(), indentUnit.of('    ')] : id === 'javascript' ? [javascript(), indentUnit.of('  ')] : id === 'typescript' ? [javascript({ typescript: true }), indentUnit.of('  ')] : [indentUnit.of('    ')]);

export interface EditorHandle { spot: (at: number) => { left: number; top: number } | null; go: (line: number) => void }
interface Props { value: string; language: string; label: string; dark?: boolean; readOnly?: boolean; hint?: string; onChange?: (value: string) => void }

export const Editor = forwardRef<EditorHandle, Props>(function Editor({ value, language: id, label, dark, readOnly, hint, onChange }, ref) {
  const box = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const change = useRef(onChange);
  change.current = onChange;
  const lang = useRef(new Compartment());

  useEffect(() => {
    const editor = new EditorView({
      parent: box.current!,
      state: EditorState.create({
        doc: value,
        extensions: [
          minimalSetup, lineNumbers(), lang.current.of(language(id)), dark ? DARK : LIGHT, EditorView.theme({}, { dark }),
          EditorView.contentAttributes.of({ 'aria-label': label }), ...(hint ? [placeholder(hint)] : []),
          ...(readOnly ? [EditorState.readOnly.of(true)] : []),
          EditorView.updateListener.of((u) => { if (u.docChanged && u.transactions.some((tr) => !tr.isUserEvent('set'))) change.current?.(u.state.doc.toString()); }),
        ],
      }),
    });
    view.current = editor;
    return () => editor.destroy();
    // The editor is made once. The effects below keep it up to date.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    const v = view.current!;
    if (v.state.doc.toString() !== value) { v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: value }, userEvent: 'set' }); v.scrollDOM.scrollTo(0, 0); }
  }, [value]);
  useEffect(() => { view.current!.dispatch({ effects: lang.current.reconfigure(language(id)) }); }, [id]);

  useImperativeHandle(ref, () => ({
    spot: (at) => {
      const v = view.current!;
      const c = at <= v.state.doc.length ? v.coordsAtPos(at) : null;
      const area = v.scrollDOM.getBoundingClientRect();
      return c && c.top >= area.top && c.bottom <= area.bottom && c.left < area.right ? { left: c.left, top: c.top } : null;
    },
    go: (line) => {
      const v = view.current!;
      const at = v.state.doc.line(Math.min(Math.max(line, 1), v.state.doc.lines));
      v.dispatch({ selection: { anchor: at.from, head: at.to }, scrollIntoView: true }); v.focus();
    },
  }), []);
  return <div ref={box} className={dark ? 'editor dark' : 'editor'} />;
});
