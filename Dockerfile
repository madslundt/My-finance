FROM node:24-bookworm-slim AS ui
WORKDIR /ui
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY index.html vite.config.js ./
COPY src ./src
COPY public ./public
RUN npm run build

FROM python:3.12-slim
WORKDIR /app
ENV DATA_DIR=/data PYTHONDONTWRITEBYTECODE=1
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt && install -d -m 700 -o 10001 -g 10001 /data
COPY baseline.py bank.py enable_banking.py ledger.py app.py categories.py merchants.py model_config.py ./
COPY --from=ui /ui/dist ./dist
USER 10001:10001
EXPOSE 8080
CMD ["uvicorn","app:app","--host","0.0.0.0","--port","8080","--no-access-log","--limit-concurrency","24"]
