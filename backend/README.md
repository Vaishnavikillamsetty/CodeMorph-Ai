# CodeMorph API

FastAPI, SQLAlchemy and PostgreSQL. Setup steps are in the [main README](../README.md). With the server running, all routes are listed at http://localhost:8000/docs.

Tables are created on first start. Alembic is set up in `alembic/` for later changes.
To use Docker instead, set `SECRET_KEY` in `backend/.env` and run `docker compose up` in this folder.
