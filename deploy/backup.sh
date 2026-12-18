#!/usr/bin/env sh
# Backs up the database (users, projects, files, chats and search indexes)
# into ./backups, keeping the last 7.
# Run from cron, e.g. every night at 3:00:
#   0 3 * * * /home/ubuntu/ai-codebase-assistant/deploy/backup.sh >> /home/ubuntu/backup.log 2>&1
set -eu
cd "$(dirname "$0")/.."
compose="docker compose -f docker-compose.yml -f docker-compose.prod.yml"
stamp=$(date +%Y%m%d-%H%M%S)
mkdir -p backups

$compose exec -T mongo mongodump --archive --gzip --db ai-codebase-assistant > "backups/mongo-$stamp.archive.gz"

# Keep the newest 7
ls -1t backups/mongo-* 2>/dev/null | tail -n +8 | xargs -r rm --
echo "Backup $stamp done"
