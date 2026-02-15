# Use Node.js 18 LTS
FROM node:18-slim

WORKDIR /app

# Copy package files
COPY package.json package-lock.json* ./

# Install dependencies
RUN npm install --production

# Copy public assets
COPY public/ ./public/

# Copy server
COPY serve-local-v7.js ./

EXPOSE 5016

CMD ["node", "serve-local-v7.js"]
