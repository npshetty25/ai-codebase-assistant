#!/usr/bin/env sh
# Backs up the database and uploaded projects into ./backups, keeping the last 7.
# Run from cron, e.g. every night at 3:00:
#   0 3 * * * /home/ubuntu/ai-codebase-assistant/deploy/backup.sh >> /home/ubuntu/backup.log 2>&1
# FAISS indexes aren't backed up: re-indexing a project rebuilds them.
set -eu
cd "$(dirname "$0")/.."
compose="docker compose -f docker-compose.yml -f docker-compose.prod.yml"
stamp=$(date +%Y%m%d-%H%M%S)
mkdir -p backups

$compose exec -T mongo mongodump --archive --gzip --db ai-codebase-assistant > "backups/mongo-$stamp.archive.gz"
$compose exec -T server tar czf - -C /data uploads > "backups/uploads-$stamp.tar.gz"

# Keep the newest 7 of each
for kind in mongo uploads; do
  ls -1t backups/$kind-* 2>/dev/null | tail -n +8 | xargs -r rm --
done
echo "Backup $stamp done"
