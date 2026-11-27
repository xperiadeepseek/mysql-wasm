# Browser MySQL Client and IDLE (PyMySQL) Practice Lab

A distraction-free, zero-backend MySQL monitor and Python IDLE environment that runs entirely inside your browser. Every user's databases and Python files are stored locally on their own device using IndexedDB, so you can share a single GitHub Pages link without sharing data.

Built for practicing SQL, Python file handling, and Python-MySQL connectivity (such as CBSE Class XII Computer Science) without installing local servers.

---

## Features

**MySQL Monitor**
- Runs real MySQL Community Server directly in the browser via WebAssembly (`mysql-wasm`).
- Classic black monospace `mysql>` prompt with multi-line input (`->`) and ASCII table output.
- Supports `;`, `\g` (execute), `\G` (vertical row output), `\c` (clear current buffer), `help;` / `\h`, `clear`, and `\reset`.
- Persistent command history using `Up` and `Down` arrow keys.

**IDLE Mode (Python + PyMySQL)**
- One-click **Switch to PyMySQL** / **Switch to MySQL Client** button in the top-right corner.
- Styled after the official **IDLE Dark** theme with bold monospace text and line numbers.
- Minimal CodeMirror 6 editor with autocomplete and auto-closing brackets disabled to match lab IDLE behavior.
- Built-in interactive Python Shell (`>>>`) with working `input()` prompts and `F5` to run modules.
- Exam-ready `pymysql` module (`connect`, `cursor`, `execute`, `executemany`, `fetchone`, `fetchmany`, `fetchall`, `commit`, `rollback`, `close`, `DictCursor`) connected directly to your local MySQL database.
- Supports `.txt`, `.csv`, and `.dat` (binary `pickle`) file handling with persistent local storage.

**Private Local Storage**
- No backend server, no login, and no shared database.
- Each browser stores its own MySQL tables and Python files locally in IndexedDB.

---

## How to Use

### 1. MySQL Client (Default View)
1. Open the live GitHub Pages link. On the very first visit, the page reloads once automatically to enable browser isolation headers, then boots MySQL (takes a few seconds).
2. Type standard MySQL commands ending with `;` or `\g`:
   ```sql
   CREATE DATABASE school;
   USE school;
   CREATE TABLE student (roll INT PRIMARY KEY, name VARCHAR(50), marks INT);
   INSERT INTO student VALUES (1, 'Aarav', 92), (2, 'Diya', 95);
   SELECT * FROM student;
   ```
3. Useful built-in commands:
   - `\c` — cancel the current multi-line statement.
   - `\G` — display query results vertically instead of in a table.
   - `clear` — clear the terminal screen.
   - `\reset` — delete your local MySQL database and start fresh.

### 2. IDLE (Python + PyMySQL + File Handling)
1. Click **Switch to PyMySQL** in the top-right corner. Python (Pyodide) loads on first click.
2. Write Python code in the left editor pane. Your script auto-saves in browser `localStorage`.
3. Press **F5** (or click **Run Module (F5)**) to run your script in the right-side IDLE Shell.
4. Example `pymysql` script querying the table created above:
   ```python
   import pymysql

   conn = pymysql.connect(host="localhost", user="root", password="password", database="school")
   cur = conn.cursor()

   cur.execute("SELECT * FROM student WHERE marks > %s", (90,))
   for row in cur.fetchall():
       print(row)

   cur.close()
   conn.close()
   ```
5. Use **New**, **Open .py**, **Save .py**, and **Restart Shell** from the top menu bar, or run interactive commands directly at the `>>>` prompt.
6. Any `.txt`, `.csv`, or `.dat` files created via `open()` are stored in `/workspace` and persist across page refreshes. Check existing files anytime in the shell with:
   ```python
   import os
   print(os.listdir())
   ```
7. Click **Switch to MySQL Client** in the top-right corner to return to the `mysql>` monitor.

---

## How It Works

1. **MySQL in the Browser (`mysql-wasm`):** Runs a WebAssembly build of MySQL Community Server inside a Web Worker. Passing `dataDir: 'idb://mysql-practice'` persists all databases and tables to IndexedDB on the user's machine.
2. **Cross-Origin Isolation on GitHub Pages (`coi-serviceworker`):** WebAssembly threads and `SharedArrayBuffer` require `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` headers. Because GitHub Pages does not allow custom HTTP headers, `public/coi-serviceworker.min.js` registers a Service Worker that injects them automatically.
3. **Python Runtime (`Pyodide` Web Worker):** Loads Python 3.12 in a separate Web Worker only when you switch to IDLE mode. It mounts IndexedDB (`IDBFS`) at `/workspace` and syncs files after every run.
4. **Synchronous `pymysql` and `input()` Bridge:** Standard browser calls to `mysql-wasm` and DOM inputs are asynchronous, while exam Python code is synchronous. The worker pauses execution with `Atomics.wait()` on a `SharedArrayBuffer`, sends the SQL query or `input()` request to the main thread, and resumes as soon as the result is written back.
5. **IDLE Editor (`CodeMirror 6`):** Uses only core editing, Python syntax parsing, history, line numbers, and custom IDLE Dark highlight rules, keeping the editor free of modern IDE distractions.

---

## Limitations

- **`autocommit` behavior:** `mysql-wasm` runs with MySQL's default autocommit enabled, so `INSERT`/`UPDATE`/`DELETE` statements save even if you forget `conn.commit()`. Remember to still write `conn.commit()` for exams.
- **Data types in Python:** `DATE`, `TIME`, and `DECIMAL` columns are returned as strings rather than Python `datetime` or `Decimal` objects.
- **No `Ctrl + C` for infinite loops:** Because Python runs synchronously in a Web Worker, an accidental infinite loop freezes the IDLE Shell until you refresh the page.
- **No multi-statement `DELIMITER` blocks in CLI:** The MySQL terminal splits queries on `;`, so stored procedures or triggers with internal semicolons are not supported in the `mysql>` prompt.
- **Browser storage is fragile:** Clearing site data/cookies deletes all local databases and files. Incognito/Private windows do not save data after closing.
- **Single-tab use:** Do not open the site in two tabs at the same time; concurrent IndexedDB writes can conflict.
- **Initial download and memory:** First load downloads ~20 MB for MySQL and ~30 MB for Pyodide (cached afterward). Works best on desktop browsers and Android Chrome; older iOS Safari devices or restricted networks that block service workers may have issues.
- **Query buffer cap:** Single Python SQL responses are limited to 2 MB by the `SharedArrayBuffer` size.

---

## How to Fork and Modify

### Fork and Deploy Your Own Copy
1. Click **Fork** at the top right of this repository to copy it to your GitHub account.
2. Keep the forked repository **Public** (required for free GitHub Pages).
3. Go to **Settings > Pages** in your fork.
4. Under **Build and deployment > Source**, select **GitHub Actions**.
5. Make any edit and commit to `main` (or trigger a run from the **Actions** tab). GitHub Actions will build `web-mysql/` and publish your live URL at `https://<your-username>.github.io/<repo-name>/`.
6. Every future push to `main` automatically rebuilds and redeploys the site.

### Run Locally (or in GitHub Codespaces)
```bash
cd web-mysql
npm install
npm run dev
```
Open the local URL shown in your terminal (default `http://localhost:5173`). `vite.config.js` already sets the required COOP/COEP headers for local development.

### What to Modify, Why, and How

| File | What It Controls | Why You Would Edit It | How to Modify |
| :--- | :--- | :--- | :--- |
| `web-mysql/src/style.css` | All visual styling for both MySQL CLI and IDLE Dark mode. | Change font size, switch IDLE back to light theme, or remove bold text. | Edit `font-size`, `font-weight: 700`, or colour hex codes under `.mode-mysql` and `.mode-idle`. |
| `web-mysql/src/idle.js` | CodeMirror 6 editor setup, syntax colours, default starter code, and `SharedArrayBuffer` size. | Change starter Python code, adjust IDLE highlight colours, add editor features, or raise the 2 MB SQL buffer limit. | Update `DEFAULT_CODE`, edit hex values in `idleHighlight`, add extensions to `EditorState.create`, or increase `new SharedArrayBuffer(...)`. |
| `web-mysql/src/pyWorker.js` | Pyodide bootstrap, `pymysql` shim, `IDBFS` mount, and shell execution. | Add `mysql.connector` support, enforce strict `autocommit=False`, or pre-install extra Python packages. | Add `def is_connected(self): return self.open` to `Connection` and map `sys.modules["mysql.connector"] = pymysql` inside `BOOTSTRAP_PY`. |
| `web-mysql/src/main.js` | MySQL terminal input loop, ASCII table formatter, CLI shortcuts, and mode toggle button. | Add custom CLI commands (like `\seed` sample tables or `\export`), change the welcome banner, or tweak table formatting. | Add command checks inside `cmdInput.addEventListener('keydown', ...)` or edit `initMySQL()`. |
| `web-mysql/index.html` | Page layout, menu bar buttons, and service worker script tag. | Add new buttons to the IDLE toolbar (such as a Stop/Kill Worker button or file manager). | Add HTML elements inside `#idle-menubar` and wire their click handlers in `src/idle.js`. |
| `web-mysql/vite.config.js` | Vite bundling, Web Worker format, and local dev headers. | Fix asset paths or update Vite build options. | Keep `base: './'`, `worker: { format: 'es' }`, `build: { target: 'esnext' }`, and `optimizeDeps: { exclude: ['mysql-wasm'] }` intact so `mysql-wasm` continues to load properly. |
| `.github/workflows/deploy.yml` | Automatic GitHub Pages deployment pipeline. | Deploy manually instead of on every push, or change folder structure. | Change `on: push:` to `on: workflow_dispatch:` for manual deploys, or update `working-directory` and `path` if you move files out of `web-mysql/`. |
