# Common tasks. `make help` lists them.
API := apps/api
PY  := $(API)/.venv/bin/python
PNPM ?= npx -y pnpm@9

.PHONY: help setup db db-down api api-docker web test typecheck check migrate

help: ## List targets
	@grep -E "^[a-z-]+:.*## " $(MAKEFILE_LIST) | awk -F ":.*## " '{printf "  %-12s %s\n", $$1, $$2}'

setup: ## Install API venv and JS workspace
	python3 -m venv $(API)/.venv && $(PY) -m pip install -q -e "$(API)[dev]"
	$(PNPM) install && $(PNPM) --filter @lekt/shared build

db: ## Start local Postgres + pgvector on :55432
	docker compose up -d postgres

db-down: ## Stop local services
	docker compose --profile api --profile extras down

migrate: ## Apply Alembic migrations to the local DB
	cd $(API) && .venv/bin/alembic upgrade head

api: ## Run the API on :8001 with reload
	cd $(API) && .venv/bin/uvicorn app.main:app --port 8001 --reload

api-docker: ## Run the API container (same image as production) on :8001
	docker compose --profile api up --build api

web: ## Run the web app on :3000 against the local API
	NEXT_PUBLIC_API_URL=http://127.0.0.1:8001 $(PNPM) --filter @lekt/web dev

test: ## API + web + mobile tests
	cd $(API) && .venv/bin/python -m pytest -q
	$(PNPM) --filter @lekt/web test
	$(PNPM) --filter @lekt/mobile test

typecheck: ## Typecheck shared, web and mobile
	$(PNPM) --filter @lekt/shared build
	$(PNPM) --filter @lekt/web typecheck
	$(PNPM) --filter @lekt/mobile typecheck

check: test typecheck ## Everything CI checks locally (minus the build)
