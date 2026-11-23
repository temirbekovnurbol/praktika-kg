FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends python3 python3-venv fonts-dejavu-core ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json ./
COPY prisma ./prisma
# First install creates package-lock.json: dependency lock must be reviewed before production.
RUN DATABASE_URL=postgresql://unused:unused@localhost/unused npm install
COPY requirements-render.txt ./
RUN python3 -m venv /opt/venv && /opt/venv/bin/pip install --no-cache-dir -r requirements-render.txt
COPY . .
RUN npm run build
ENV PYTHON_BIN=/opt/venv/bin/python
ENV NODE_ENV=production
RUN chown -R node:node /app
USER node
EXPOSE 3000
CMD ["npm", "start"]
