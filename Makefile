.PHONY: setup check test demo data eval evidence

SUITE ?= all
LIVE ?= 0

setup:
	pnpm install --frozen-lockfile || pnpm install
	uv sync --python 3.13 --extra dev

check:
	node scripts/task.mjs check

test:
	node scripts/task.mjs test

demo:
	node scripts/task.mjs demo

data:
	node scripts/task.mjs data

eval:
	node scripts/task.mjs eval --suite=$(SUITE) --live=$(LIVE)

evidence:
	node scripts/task.mjs evidence
