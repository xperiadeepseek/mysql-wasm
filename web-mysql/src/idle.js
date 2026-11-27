import { EditorView, keymap, ViewPlugin, Decoration, lineNumbers } from '@codemirror/view';
//import { EditorView, keymap, ViewPlugin, Decoration } from '@codemirror/view';
import { EditorState } from '@codemirror/state';
import { syntaxHighlighting, HighlightStyle, indentUnit, syntaxTree } from '@codemirror/language';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { python } from '@codemirror/lang-python';
import { tags } from '@lezer/highlight';

const DEFAULT_CODE = `import pymysql

conn = pymysql.connect(
    host="localhost",
    user="root",
    password="password"
)
cur = conn.cursor()

cur.execute("SHOW DATABASES")
for row in cur.fetchall():
    print(row)

cur.close()
conn.close()
`;

const BUILTINS = new Set([
  'abs', 'all', 'any', 'bin', 'bool', 'chr', 'dict', 'dir', 'divmod',
  'enumerate', 'eval', 'filter', 'float', 'format', 'hex', 'id', 'input',
  'int', 'isinstance', 'len', 'list', 'map', 'max', 'min', 'oct', 'open',
  'ord', 'pow', 'print', 'range', 'repr', 'reversed', 'round', 'set',
  'sorted', 'str', 'sum', 'tuple', 'type', 'zip',
]);

const builtinMark = Decoration.mark({ class: 'cm-idle-builtin' });

const idleBuiltinsPlugin = ViewPlugin.fromClass(
  class {
    constructor(view) {
      this.decorations = this.build(view);
    }
    update(update) {
      if (update.docChanged || update.viewportChanged) {
        this.decorations = this.build(update.view);
      }
    }
    build(view) {
      const ranges = [];
      for (const { from, to } of view.visibleRanges) {
        syntaxTree(view.state).iterate({
          from,
          to,
          enter: (node) => {
            if (node.name === 'VariableName') {
              const word = view.state.doc.sliceString(node.from, node.to);
              if (BUILTINS.has(word)) {
                ranges.push(builtinMark.range(node.from, node.to));
              }
            }
          },
        });
      }
      return Decoration.set(ranges, true);
    }
  },
  { decorations: (v) => v.decorations }
);

const idleHighlight = HighlightStyle.define([
  { tag: tags.keyword, color: '#ff8000' },
  { tag: tags.operatorKeyword, color: '#ff8000' },
  { tag: tags.bool, color: '#ff8000' },
  { tag: tags.null, color: '#ff8000' },
  { tag: tags.string, color: '#02ff02' },
  { tag: tags.comment, color: '#dd0000' },
  { tag: [tags.definition(tags.variableName), tags.function(tags.definition(tags.variableName))], color: '#5e5eff' },
]);

export function createIdleApp({ queryMySQL, isActive }) {
  const editorHost = document.getElementById('idle-editor');
  const shellContainer = document.getElementById('idle-shell');
  const shellOutput = document.getElementById('shell-output');
  const shellInputRow = document.getElementById('shell-input-row');
  const shellPrompt = document.getElementById('shell-prompt');
  const shellInput = document.getElementById('shell-input');

  const btnNew = document.getElementById('btn-new');
  const btnOpen = document.getElementById('btn-open');
  const btnSave = document.getElementById('btn-save');
  const btnRun = document.getElementById('btn-run');
  const btnRestart = document.getElementById('btn-restart');
  const filePicker = document.getElementById('file-picker');

  // CodeMirror 6 with IDLE Classic look and NO auto-close/autocomplete
  const savedCode = localStorage.getItem('idle_code') || DEFAULT_CODE;
  const editor = new EditorView({
    state: EditorState.create({
      doc: savedCode,
      extensions: [
        lineNumbers(),
        python(),
        history(),
        indentUnit.of('    '),
        syntaxHighlighting(idleHighlight),
        idleBuiltinsPlugin,
        keymap.of([indentWithTab, ...defaultKeymap, ...historyKeymap]),
        EditorView.updateListener.of((u) => {
          if (u.docChanged) {
            localStorage.setItem('idle_code', u.state.doc.toString());
          }
        }),
      ],
    }),
    parent: editorHost,
  });

  // SharedArrayBuffer for synchronous SQL & input()
  const sab = new SharedArrayBuffer(2 * 1024 * 1024);
  const ctrl = new Int32Array(sab, 0, 2);
  const dataBytes = new Uint8Array(sab, 8);
  const encoder = new TextEncoder();

  let worker = null;
  let ready = false;
  let running = false;
  let waitingForInput = false;

  function appendShell(text, cls) {
    const span = document.createElement('span');
    span.className = cls;
    span.textContent = text;
    shellOutput.appendChild(span);
    shellContainer.scrollTop = shellContainer.scrollHeight;
  }

  function writeResponse(str) {
    const encoded = encoder.encode(str);
    dataBytes.set(encoded);
    Atomics.store(ctrl, 1, encoded.length);
    Atomics.store(ctrl, 0, 1);
    Atomics.notify(ctrl, 0, 1);
  }

  function setBusy(busy) {
    running = busy;
    if (!waitingForInput) {
      shellInputRow.classList.toggle('hidden', busy);
    }
  }

  function ensureStarted() {
    if (worker) return;
    shellInputRow.classList.add('hidden');
    appendShell('Loading Python 3.12 (IDLE)...\n', 'idle-out');

    worker = new Worker(new URL('./pyWorker.js', import.meta.url), { type: 'module' });
    worker.onmessage = async (e) => {
      const msg = e.data;

      if (msg.type === 'ready') {
        ready = true;
        shellOutput.innerHTML = '';
        appendShell('Python 3.12 (Pyodide) on browser\n', 'idle-user-text');
        appendShell('Type Python commands below or press F5 to run main.py.\n', 'idle-user-text');
        shellPrompt.textContent = '>>> ';
        setBusy(false);
        return;
      }

      if (msg.type === 'stdout') {
        appendShell(msg.text, 'idle-out');
        return;
      }

      if (msg.type === 'stderr') {
        appendShell(msg.text, 'idle-err');
        return;
      }

      if (msg.type === 'input') {
        waitingForInput = true;
        shellPrompt.textContent = '';
        shellInputRow.classList.remove('hidden');
        shellInput.focus();
        shellContainer.scrollTop = shellContainer.scrollHeight;
        return;
      }

      if (msg.type === 'sql') {
        const res = await queryMySQL(msg.sql);
        const payload = JSON.stringify(res, (_, v) => (typeof v === 'bigint' ? Number(v) : v));
        writeResponse(payload);
        return;
      }

      if (msg.type === 'done') {
        waitingForInput = false;
        shellPrompt.textContent = msg.more ? '    ' : '>>> ';
        setBusy(false);
        shellInput.focus();
      }
    };

    worker.postMessage({ type: 'init', sab });
  }

  function runModule() {
    if (!ready || running) return;
    appendShell('\n================= RESTART: main.py =================\n', 'idle-out');
    setBusy(true);
    worker.postMessage({ type: 'runModule', code: editor.state.doc.toString() });
  }

  function restartShell() {
    if (!ready || running) return;
    appendShell('\n================== RESTART: Shell ==================\n', 'idle-out');
    setBusy(true);
    worker.postMessage({ type: 'restart' });
  }

  shellInput.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const val = shellInput.value;
    shellInput.value = '';

    if (waitingForInput) {
      waitingForInput = false;
      appendShell(val + '\n', 'idle-user-text');
      shellInputRow.classList.add('hidden');
      writeResponse(val);
      return;
    }

    if (!ready || running) return;
    appendShell(shellPrompt.textContent, 'idle-prompt-text');
    appendShell(val + '\n', 'idle-user-text');
    setBusy(true);
    worker.postMessage({ type: 'shellLine', line: val });
  });

  shellContainer.addEventListener('click', () => {
    if (!shellInputRow.classList.contains('hidden')) shellInput.focus();
  });

  btnRun.addEventListener('click', runModule);
  btnRestart.addEventListener('click', restartShell);

  btnNew.addEventListener('click', () => {
    editor.dispatch({
      changes: { from: 0, to: editor.state.doc.length, insert: '' },
    });
    editor.focus();
  });

  btnSave.addEventListener('click', () => {
    const blob = new Blob([editor.state.doc.toString()], { type: 'text/x-python' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'main.py';
    a.click();
    URL.revokeObjectURL(a.href);
  });

  btnOpen.addEventListener('click', () => filePicker.click());
  filePicker.addEventListener('change', async () => {
    const file = filePicker.files[0];
    if (!file) return;
    const text = await file.text();
    editor.dispatch({
      changes: { from: 0, to: editor.state.doc.length, insert: text },
    });
    filePicker.value = '';
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'F5' && isActive()) {
      e.preventDefault();
      runModule();
    }
  });

  return {
    activate() {
      ensureStarted();
      editor.focus();
    },
  };
}