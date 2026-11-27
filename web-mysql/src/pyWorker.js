let pyodide = null;
let ctrl = null;
let dataBytes = null;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

function syncRequest(message) {
  Atomics.store(ctrl, 0, 0);
  self.postMessage(message);
  Atomics.wait(ctrl, 0, 0);
  const len = Atomics.load(ctrl, 1);
  const copy = new Uint8Array(len);
  copy.set(dataBytes.subarray(0, len));
  return decoder.decode(copy);
}

self._js_write = (text, kind) => {
  self.postMessage({ type: kind, text });
};

self._js_input = () => {
  return syncRequest({ type: 'input' });
};

self._js_sql = (sql) => {
  return syncRequest({ type: 'sql', sql });
};

const BOOTSTRAP_PY = `
import sys, types, json, builtins, code, traceback
from js import _js_write, _js_input, _js_sql

class _IdleStream:
    def __init__(self, kind):
        self.kind = kind
    def write(self, s):
        if s:
            _js_write(str(s), self.kind)
        return len(s)
    def flush(self):
        pass

sys.stdout = _IdleStream("stdout")
sys.stderr = _IdleStream("stderr")

def _idle_input(prompt=""):
    if prompt:
        sys.stdout.write(str(prompt))
    return _js_input()

builtins.input = _idle_input

# ---- Exam-ready pymysql shim ----
pymysql = types.ModuleType("pymysql")
cursors_mod = types.ModuleType("pymysql.cursors")

class MySQLError(Exception):
    pass

class Error(MySQLError):
    pass

class ProgrammingError(Error):
    pass

class OperationalError(Error):
    pass

class IntegrityError(Error):
    pass

def _escape(val):
    if val is None:
        return "NULL"
    if isinstance(val, bool):
        return "1" if val else "0"
    if isinstance(val, (int, float)):
        return str(val)
    s = str(val).replace("\\\\", "\\\\\\\\").replace("'", "\\\\'")
    return f"'{s}'"

def _format_sql(sql, args):
    if args is None:
        return sql
    if isinstance(args, dict):
        return sql % {k: _escape(v) for k, v in args.items()}
    if not isinstance(args, (tuple, list)):
        args = (args,)
    return sql % tuple(_escape(v) for v in args)

class Cursor:
    def __init__(self, conn):
        self.connection = conn
        self._rows = []
        self._idx = 0
        self.rowcount = -1
        self.description = None
        self._closed = False

    def execute(self, query, args=None):
        if self._closed or not self.connection.open:
            raise ProgrammingError("Cursor or connection is closed")
        final_sql = _format_sql(query, args)
        res = json.loads(_js_sql(final_sql))
        if not res.get("ok"):
            raise Error(res.get("error", "MySQL Error"))
        fields = res.get("fields") or []
        raw_rows = res.get("rows") or []
        if fields:
            self.description = tuple((f, None, None, None, None, None, None) for f in fields)
            self._rows = [self._convert_row(fields, r) for r in raw_rows]
            self.rowcount = len(self._rows)
        else:
            self.description = None
            self._rows = []
            self.rowcount = res.get("affectedRows", 0)
        self._idx = 0
        return self.rowcount

    def _convert_row(self, fields, row):
        return tuple(row)

    def executemany(self, query, seq_of_args):
        total = 0
        for args in seq_of_args:
            total += self.execute(query, args)
        self.rowcount = total
        return total

    def fetchone(self):
        if self._idx >= len(self._rows):
            return None
        row = self._rows[self._idx]
        self._idx += 1
        return row

    def fetchmany(self, size=1):
        end = self._idx + size
        chunk = self._rows[self._idx:end]
        self._idx = min(end, len(self._rows))
        return tuple(chunk)

    def fetchall(self):
        chunk = self._rows[self._idx:]
        self._idx = len(self._rows)
        return tuple(chunk)

    def close(self):
        self._closed = True

    def __iter__(self):
        return self

    def __next__(self):
        row = self.fetchone()
        if row is None:
            raise StopIteration
        return row

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.close()

class DictCursor(Cursor):
    def _convert_row(self, fields, row):
        return dict(zip(fields, row))

class Connection:
    def __init__(self, host="localhost", user="root", password="", passwd=None,
                 database=None, db=None, port=3306, charset="utf8mb4",
                 autocommit=True, cursorclass=Cursor, **kwargs):
        self.host = host
        self.user = user
        self.port = port
        self.charset = charset
        self.cursorclass = cursorclass
        self.open = True
        target_db = database or db
        if target_db:
            self.select_db(target_db)

    def select_db(self, db_name):
        res = json.loads(_js_sql(f"USE \`{db_name}\`"))
        if not res.get("ok"):
            raise OperationalError(res.get("error", f"Unknown database '{db_name}'"))

    def cursor(self, cursor=None):
        cls = cursor or self.cursorclass
        return cls(self)

    def commit(self):
        json.loads(_js_sql("COMMIT"))

    def rollback(self):
        json.loads(_js_sql("ROLLBACK"))

    def close(self):
        self.open = False

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.close()

def connect(**kwargs):
    return Connection(**kwargs)

cursors_mod.Cursor = Cursor
cursors_mod.DictCursor = DictCursor
pymysql.cursors = cursors_mod
pymysql.connect = connect
pymysql.Connection = Connection
pymysql.Error = Error
pymysql.MySQLError = MySQLError
pymysql.ProgrammingError = ProgrammingError
pymysql.OperationalError = OperationalError
pymysql.IntegrityError = IntegrityError

sys.modules["pymysql"] = pymysql
sys.modules["pymysql.cursors"] = cursors_mod

# ---- Interactive Shell state ----
_user_ns = {"__name__": "__main__"}
_shell_buf = []

def _reset_namespace():
    global _user_ns, _shell_buf
    _user_ns = {"__name__": "__main__"}
    _shell_buf = []

def _run_module(src):
    _reset_namespace()
    try:
        compiled = compile(src, "main.py", "exec")
        exec(compiled, _user_ns)
    except Exception:
        traceback.print_exc()

def _run_shell_line(line):
    global _shell_buf
    if _shell_buf:
        if line == "":
            src = "\\n".join(_shell_buf)
            _shell_buf = []
            try:
                compiled = code.compile_command(src, "<pyshell>", "single")
                if compiled:
                    exec(compiled, _user_ns)
            except Exception:
                traceback.print_exc()
            return False
        else:
            _shell_buf.append(line)
            return True
    else:
        if not line.strip():
            return False
        try:
            compiled = code.compile_command(line, "<pyshell>", "single")
        except (SyntaxError, OverflowError, ValueError):
            traceback.print_exc()
            return False
        if compiled is None:
            _shell_buf.append(line)
            return True
        try:
            exec(compiled, _user_ns)
        except Exception:
            traceback.print_exc()
        return False
`;

function syncFS(populate) {
  return new Promise((resolve, reject) => {
    pyodide.FS.syncfs(populate, (err) => (err ? reject(err) : resolve()));
  });
}

self.onmessage = async (e) => {
  const msg = e.data;

  if (msg.type === 'init') {
    ctrl = new Int32Array(msg.sab, 0, 2);
    dataBytes = new Uint8Array(msg.sab, 8);
    try {
      const { loadPyodide } = await import(
        /* @vite-ignore */ 'https://cdn.jsdelivr.net/pyodide/v0.27.5/full/pyodide.mjs'
      );
      pyodide = await loadPyodide({
        indexURL: 'https://cdn.jsdelivr.net/pyodide/v0.27.5/full/',
      });

      // Mount persistent IndexedDB folder for .txt, .csv, .dat files
      pyodide.FS.mkdirTree('/workspace');
      pyodide.FS.mount(pyodide.FS.filesystems.IDBFS, {}, '/workspace');
      await syncFS(true);
      pyodide.FS.chdir('/workspace');

      await pyodide.runPythonAsync(BOOTSTRAP_PY);
      self.postMessage({ type: 'ready' });
    } catch (err) {
      self.postMessage({ type: 'stderr', text: `Failed to load Python: ${err.message}\n` });
    }
    return;
  }

  if (msg.type === 'runModule') {
    pyodide.globals.set('_tmp_src', msg.code);
    pyodide.runPython('_run_module(_tmp_src)');
    await syncFS(false);
    self.postMessage({ type: 'done', more: false });
    return;
  }

  if (msg.type === 'shellLine') {
    pyodide.globals.set('_tmp_line', msg.line);
    const more = pyodide.runPython('_run_shell_line(_tmp_line)');
    await syncFS(false);
    self.postMessage({ type: 'done', more: Boolean(more) });
    return;
  }

  if (msg.type === 'restart') {
    pyodide.runPython('_reset_namespace()');
    self.postMessage({ type: 'done', more: false });
  }
};