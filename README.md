# CodeMorph AI

A web app that converts code from one programming language to another and shows both versions side by side.

![React](https://img.shields.io/badge/React-20232A?style=flat&logo=react&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=flat&logo=typescript&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind%20CSS-06B6D4?style=flat&logo=tailwindcss&logoColor=white)
![Python](https://img.shields.io/badge/Python-3776AB?style=flat&logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-009688?style=flat&logo=fastapi&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-4169E1?style=flat&logo=postgresql&logoColor=white)
![OpenAI](https://img.shields.io/badge/OpenAI-412991?style=flat&logoColor=white)

**Live demo:** not hosted yet. Follow the steps below to run it.

## How it works

```mermaid
flowchart LR
    UI["React editor"] -- "code + languages" --> API["FastAPI"]
    API -- "convert" --> AI["OpenAI"]
    AI -- "converted code" --> API
    API <--> DB[("PostgreSQL<br/>users, history, usage")]
    API --> V["Side-by-side<br/>view"]
```

## Features

- 16 languages to choose from, including Python, TypeScript, Java, C++, Go and Rust
- Code editor and a difference view
- User accounts, saved conversion history and a free conversion limit
- Admin dashboard with usage figures

## Run it locally

You need Python (tested with 3.10), [Node.js](https://nodejs.org/) 22 and [PostgreSQL](https://www.postgresql.org/) with an empty database named `codemorph`.

**1. Start the API** at http://localhost:8000

```bash
git clone https://github.com/Vaishnavikillamsetty/CodeMorph-Ai.git
cd CodeMorph-Ai/backend
python -m venv venv
```

Activate the environment with `venv\Scripts\activate` on Windows, or `source venv/bin/activate` on macOS and Linux. Then:

```bash
pip install -r requirements.txt
cp .env.example .env
```

In `.env`, check `DATABASE_URL` and add `OPENAI_API_KEY`. To get an admin account, also set `ADMIN_EMAIL` and `ADMIN_PASSWORD`. Then start the server, which creates the tables:

```bash
uvicorn app.main:app --reload
```

**2. Start the website** in a second terminal, from the project folder. It opens at http://localhost:5173

```bash
npm install
npm run dev
```

More about the API is in the [backend README](backend/README.md).

## Current limits

- Every model in the list currently uses OpenAI. The Claude, Gemini and DeepSeek options do not call those services yet.
- Without an OpenAI key, conversion falls back to simple text rules and the result will not be usable code.
- The explanation and analysis panels show placeholder text.
- Payments are not connected.

## Author

Built by [Vaishnavi Killamsetty](https://github.com/Vaishnavikillamsetty).
