## What & why

<!-- One or two sentences. Link the issue if there is one. -->

## How it was verified

- [ ] Failing test written first, now passing (`cd apps/api && .venv/bin/python -m pytest -q`)
- [ ] Typecheck clean (`make typecheck`)
- [ ] UI change: screenshot attached
- [ ] Migration added (if the schema changed) and it round-trips (`alembic downgrade -1 && alembic upgrade head`)

## Notes for the reviewer

<!-- Anything surprising, trade-offs, follow-ups. -->
