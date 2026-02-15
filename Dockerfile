# Use Node.js 24 (compatible with current dependency engines, incl. better-sqlite3@12)
FROM node:24-slim

WORKDIR /app

# Copy package files first for Docker layer caching
COPY package.json package-lock.json ./

# Install production dependencies
RUN npm ci --omit=dev

# Copy runtime source files
COPY backend ./backend
COPY frontend ./frontend
COPY server.js ./server.js

EXPOSE 8080
CMD ["node", "server.js"]
