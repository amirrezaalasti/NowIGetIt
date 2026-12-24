# Railway app: Next.js (pages + MCP servers), FastAPI, and the Studio video engine.
# Studio videos are drawn here by headless Chromium and joined by ffmpeg.
# Only videos from the first generator use the Manim worker (RENDER_WORKER_URL).
FROM python:3.12-slim-bookworm

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    NEXT_TELEMETRY_DISABLED=1 \
    ENABLE_MANIM_RENDER=false \
    PORT=8080

RUN apt-get update && apt-get install -y --no-install-recommends \
    curl \
    ca-certificates \
    gnupg \
    ffmpeg \
    fonts-noto-core \
    fonts-noto-cjk \
    && curl -fsSL https://deb.nodesource.com/setup_20.x | bash - \
    && apt-get install -y --no-install-recommends nodejs \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY package.json package-lock.json ./
RUN npm ci \
    && npx playwright-core install --with-deps chromium-headless-shell \
    && rm -rf /var/lib/apt/lists/*

COPY tsconfig.json next.config.ts postcss.config.mjs ./
COPY src ./src
COPY public ./public
COPY api ./api
COPY backend ./backend
COPY scripts ./scripts
RUN chmod +x ./scripts/start-app.sh \
    && NEXT_PUBLIC_API_BASE_URL= npm run build \
    && npm prune --omit=dev

ENV NODE_ENV=production

EXPOSE 8080
CMD ["./scripts/start-app.sh"]
