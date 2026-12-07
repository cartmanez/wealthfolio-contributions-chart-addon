docker run --rm   --user "$(id -u):$(id -g)"   -e HOME=/tmp   -v "$PWD":/app   -w /app   node:22-alpine sh -c "
    npm install --no-audit --no-fund && \
    npm run build && \
    npx --yes bestzip contributions-chart-addon.zip manifest.json dist/addon.js
  "