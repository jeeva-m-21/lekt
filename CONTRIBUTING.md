# Contributing

[`AGENTS.md`](AGENTS.md) is the full guide (repo map, data pipeline, pitfalls). The short version:

1. `make setup` once, then `make db` and `make api` / `make web`.
2. Write the failing test first, then the smallest change that passes it.
3. `make check` (tests + typechecks) must pass — CI runs the same checks plus a production web
   build, a migration round-trip and a container build.
4. Commit as `feat(api): …`, `fix(web): …`, `chore(mobile): …`. Open a PR; the template asks how you
   verified the change.

Never commit secrets or `apps/mobile/android/` (local prebuild output).
