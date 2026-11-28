#!/usr/bin/env sh
#
# Runs the Postgres store test against a throwaway Postgres in a container.
# Needs docker (or podman as docker). Usage: scripts/test-postgres.sh

set -eu

name="burying-beetle-pg-$$"
docker run -d --rm --name "$name" -e POSTGRES_PASSWORD=pg -p 127.0.0.1::5432 postgres:17-alpine >/dev/null
trap 'docker stop "$name" >/dev/null' EXIT

port="$(docker port "$name" 5432/tcp | head -n 1 | sed 's/.*://')"
until docker exec "$name" pg_isready -U postgres >/dev/null 2>&1; do sleep 0.2; done

DATABASE_URL="postgres://postgres:pg@127.0.0.1:$port/postgres" node --import tsx --test tests/postgres/store.test.ts
