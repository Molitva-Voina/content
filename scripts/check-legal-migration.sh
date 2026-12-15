#!/usr/bin/env bash
# Read-only preflight for independent Content releases under the shared deploy lock.
set -Eeuo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
file="$root/src/api/models/migrations/0016_current_legal_identity/migration.sql"
test -s "$file"
db=$(docker ps -aq --filter label=com.docker.compose.project=molitva-content --filter label=com.docker.compose.service=content-db)
[[ -n "$db" ]] || exit 0
query() {
  docker exec "$db" sh -ec 'exec psql -XAt -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "$1"' check "$1"
}
exists=$(query "SELECT to_regclass('content._prisma_migrations') IS NOT NULL")
if [[ "$exists" == t ]]; then
  checksum=$(query "SELECT checksum FROM content._prisma_migrations WHERE migration_name='0016_current_legal_identity' AND finished_at IS NOT NULL AND rolled_back_at IS NULL")
  if [[ -n "$checksum" ]]; then
    actual=$(sha256sum "$file")
    [[ "$checksum" == "${actual%% *}" ]] || { echo "Content 0016 checksum differs" >&2; exit 1; }
    exit 0
  fi
fi
exists=$(query "SELECT to_regclass('content.legal_documents') IS NOT NULL")
[[ "$exists" == t ]] || exit 0
unsafe=$(query "$(cat "$root/scripts/check-legal-source.sql")")
[[ "$unsafe" == 0 ]] || { echo "Content 0016 requires review of effective versions or duplicate corrections" >&2; exit 1; }
