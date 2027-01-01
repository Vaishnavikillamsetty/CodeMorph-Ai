# CodeMorph

Converts JavaScript into Python and Python into JavaScript, then runs both programs to check that they print the same thing.

**Live:** https://vaishnavikillamsetty.github.io/CodeMorph-Ai/

## How it works

```mermaid
flowchart LR
    A["Your code"] --> B["Read into a syntax tree<br/>acorn or Python's own ast"]
    B --> C["Written in the<br/>other language"]
    C --> D["Both programs run<br/>in the browser"]
    D --> E{"Same output?"}
```

- The JavaScript and Python converter runs entirely in the browser. No account, no server, no AI.
- Python is the real interpreter, compiled for the browser by [Pyodide](https://pyodide.org/). It loads the first time it is needed.
- Programs run in a web worker and are stopped after 6 seconds, so an endless loop cannot freeze the page.
- Code that the converter does not cover is refused with its line number. It never guesses.
- An optional FastAPI server adds accounts, saved history, 14 more languages through OpenAI, and a page where an admin manages people.

**Covered:** functions, closures, classes, loops, lists, dictionaries, sets, text methods, destructuring, comprehensions, f-strings, sorting, errors and `switch`.
**Not covered:** async code, generators, regular expressions, `with`, and imports other than a few standard ones.

## Run it

You need Node.js 22.18 or newer.

```bash
git clone https://github.com/Vaishnavikillamsetty/CodeMorph-Ai.git
cd CodeMorph-Ai
npm install
npm run dev
```

### With the server

You need Python 3.10 or newer and an empty PostgreSQL database named `codemorph`.

```bash
cd backend
python -m venv venv
venv\Scripts\activate        # macOS and Linux: source venv/bin/activate
pip install -r requirements.txt
copy .env.example .env       # macOS and Linux: cp .env.example .env
uvicorn app.main:app --reload
```

Fill in `backend/.env` first. Then create `.env.local` in the main folder with `VITE_API_URL=/api/v1` and run `npm run dev` again.

## Test it

```bash
npm test                                   # needs Python on your PATH
cd backend && pip install pytest && python -m pytest tests
```

`npm test` converts more than 50 small programs, runs the original and the result, and compares their output.

## Folders

| Path | What it holds |
|---|---|
| `src/convert` | The two converters |
| `src/lib/runner.ts` | Runs JavaScript and Python safely in the browser |
| `src/parts` | Editor, animation and workbench |
| `backend/app` | The optional API |
| `render.yaml` | Hosting setup for the API |

## Safety

- Passwords are stored as bcrypt hashes, and repeated wrong passwords are blocked for 15 minutes.
- Every admin request is checked on the server.
- A failed AI request is reported and does not use up a free conversion. A daily limit caps the AI cost.

Built by Vaishnavi Killamsetty.
