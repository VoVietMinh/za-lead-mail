#\!/bin/bash
# deploy.sh — Pull latest code and redeploy containers with zero manual steps
set -e

echo "==> Pulling latest code..."
git pull origin main

echo "==> Rebuilding images..."
docker compose build --no-cache

echo "==> Restarting containers..."
docker compose up -d --force-recreate

echo "==> Removing dangling images..."
docker image prune -f

echo ""
echo "✅  Deployment complete."
docker compose ps
