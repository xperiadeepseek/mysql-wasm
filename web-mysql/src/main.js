import './style.css';
import { MySQL } from 'mysql-wasm';
import { createIdleApp } from './idle.js';

const modeToggle = document.getElementById('mode-toggle');
const mysqlView = document.getElementById('mysql-view');
const idleView = document.getElementById('idle-view');
const outputEl = document.getElementById('output');
const promptEl = document.getElementById('prompt');
const cmdInput = document.getElementById('cmd');

let mode = 'mysql';
let db = null;
let resolveDbReady;
const dbReady = new Promise((r) => (resolveDbReady = r));

let buffer = '';
const history = JSON.parse(localStorage.getItem('mysql_history') || '[]');
let historyIndex = history.length;

function print(text = '') {
  outputEl.textContent += text + '\n';
  window.scrollTo(0, document.body.scrollHeight);
}

function setPrompt(text) {
  promptEl.textContent = text;
}

function formatAsciiTable(fields, rows, elapsed) {
  if (rows.length === 0) return `Empty set (${elapsed} sec)\n`;
  const headers = fields.map((f) => f.name);
  const strRows = rows.map((r) => r.map((v) => (v === null ? 'NULL' : String(v))));
  const widths = headers.map((h, i) =>
    Math.max(h.length, ...strRows.map((r) => r[i].length))
  );
  const border = '+' + widths.map((w) => '-'.repeat(w + 2)).join('+') + '+';
  const formatRow = (cols) =>
    '|' + cols.map((c, i) => ` ${c.padEnd(widths[i])} `).join('|') + '|';

  return [
    border,
    formatRow(headers),
    border,
    ...strRows.map(formatRow),
    border,
    `${rows.length} ${rows.length === 1 ? 'row' : 'rows'} in set (${elapsed} sec)\n`,
  ].join('\n');
}

function formatVertical(fields, rows, elapsed) {
  if (rows.length === 0) return `Empty set (${elapsed} sec)\n`;
  const headers = fields.map((f) => f.name);
  const maxLen = Math.max(...headers.map((h) => h.length));
  const blocks = rows.map((r, idx) => {
    const lines = [`*************************** ${idx + 1}. row ***************************`];
    headers.forEach((h, i) => {
      const val = r[i] === null ? 'NULL' : String(r[i]);
      lines.push(`${h.padStart(maxLen)}: ${val}`);
    });
    return lines.join('\n');
  });
  return blocks.join('\n') + `\n${rows.length} ${rows.length === 1 ? 'row' : 'rows'} in set (${elapsed} sec)\n`;
}

async function initMySQL() {
  cmdInput.disabled = true;
  print('Starting MySQL Community Server (WebAssembly)...');
  try {
    db = await MySQL.create({ dataDir: 'idb://mysql-practice' });
    resolveDbReady(db);
    outputEl.textContent = '';
    print('Welcome to the MySQL monitor.  Commands end with ; or \\g.');
    print('Server version: MySQL Community Server (WASM)');
    print('');
    print("Type 'help;' or '\\h' for help. Type '\\c' to clear the current input statement.");
    print("Extra browser commands: 'clear', '\\reset' (wipes local DB).\n");
  } catch (err) {
    print(`Failed to start MySQL: ${err.message}`);
  } finally {
    cmdInput.disabled = false;
    if (mode === 'mysql') cmdInput.focus();
  }
}

async function executeBuffer(vertical = false) {
  const sql = buffer.trim();
  buffer = '';
  setPrompt('mysql> ');
  if (!sql) return;

  history.push(sql);
  localStorage.setItem('mysql_history', JSON.stringify(history.slice(-200)));
  historyIndex = history.length;

  const start = performance.now();
  try {
    const res = await db.query(sql, undefined, { rowMode: 'array' });
    const elapsed = ((performance.now() - start) / 1000).toFixed(2);
    if (res.fields && res.fields.length > 0) {
      print(
        vertical
          ? formatVertical(res.fields, res.rows, elapsed)
          : formatAsciiTable(res.fields, res.rows, elapsed)
      );
    } else {
      print(`Query OK, ${res.affectedRows ?? 0} rows affected (${elapsed} sec)\n`);
    }
  } catch (err) {
    print(`ERROR: ${err.message}\n`);
  }
}

cmdInput.addEventListener('keydown', async (e) => {
  if (e.key === 'ArrowUp') {
    e.preventDefault();
    if (historyIndex > 0) cmdInput.value = history[--historyIndex];
    return;
  }
  if (e.key === 'ArrowDown') {
    e.preventDefault();
    cmdInput.value = historyIndex < history.length - 1 ? history[++historyIndex] : '';
    return;
  }
  if (e.key !== 'Enter') return;

  const raw = cmdInput.value;
  cmdInput.value = '';
  print(promptEl.textContent + raw);

  const trimmed = raw.trim();
  if (!buffer && (trimmed === 'clear' || trimmed === 'system clear')) {
    outputEl.textContent = '';
    return;
  }
  if (!buffer && (trimmed === 'help;' || trimmed === '\\h')) {
    print('MySQL commands end with ; or \\g (or \\G for vertical output).');
    print('  \\c      Clear the current input statement.');
    print('  clear   Clear the terminal screen.');
    print('  \\reset  Delete your local browser database and restart fresh.\n');
    return;
  }
  if (!buffer && trimmed === '\\reset') {
    indexedDB.deleteDatabase('mysql-practice');
    location.reload();
    return;
  }
  if (trimmed.endsWith('\\c')) {
    buffer = '';
    setPrompt('mysql> ');
    return;
  }

  buffer += (buffer ? '\n' : '') + raw;
  if (trimmed.endsWith(';')) {
    buffer = buffer.trim().slice(0, -1);
    await executeBuffer(false);
  } else if (trimmed.endsWith('\\g')) {
    buffer = buffer.trim().slice(0, -2);
    await executeBuffer(false);
  } else if (trimmed.endsWith('\\G')) {
    buffer = buffer.trim().slice(0, -2);
    await executeBuffer(true);
  } else {
    setPrompt('    -> ');
  }
});

mysqlView.addEventListener('click', () => {
  if (mode === 'mysql') cmdInput.focus();
});

// Shared SQL bridge used by IDLE's pymysql shim
async function queryMySQLFromPython(sql) {
  try {
    const activeDb = await dbReady;
    const res = await activeDb.query(sql, undefined, { rowMode: 'array' });
    return {
      ok: true,
      fields: res.fields ? res.fields.map((f) => f.name) : [],
      rows: res.rows || [],
      affectedRows: res.affectedRows ?? 0,
    };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

const idleApp = createIdleApp({
  queryMySQL: queryMySQLFromPython,
  isActive: () => mode === 'idle',
});

// Top-right switch button
modeToggle.addEventListener('click', () => {
  if (mode === 'mysql') {
    mode = 'idle';
    document.body.className = 'mode-idle';
    document.title = 'IDLE - PyMySQL';
    mysqlView.classList.add('hidden');
    idleView.classList.remove('hidden');
    modeToggle.textContent = 'Switch to MySQL Client';
    idleApp.activate();
  } else {
    mode = 'mysql';
    document.body.className = 'mode-mysql';
    document.title = 'MySQL Monitor';
    idleView.classList.add('hidden');
    mysqlView.classList.remove('hidden');
    modeToggle.textContent = 'Switch to PyMySQL';
    cmdInput.focus();
  }
});

initMySQL();