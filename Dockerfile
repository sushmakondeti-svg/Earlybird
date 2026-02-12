# Use Node.js 18 LTS
FROM node:18-slim

WORKDIR /app

# Copy function dependencies
COPY functions/package.json functions/package-lock.json* ./functions/
RUN cd functions && npm install --production

# Copy function code
COPY functions/ ./functions/

# Copy server
COPY server.js .
COPY package.json .

# Install server dependencies
RUN npm install --production

EXPOSE 8080

CMD ["node", "server.js"]
