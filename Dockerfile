# Dockerfile for Bloqz MCP Server on Fly.io
# Assumes you've built locally with: npm run build
# This makes Docker builds much faster - no build step needed!

FROM node:20-alpine

WORKDIR /app

# Copy package files
COPY package*.json ./

# Install ONLY production dependencies (much faster, smaller)
RUN npm ci --only=production --prefer-offline --no-audit && \
    npm cache clean --force

# Copy pre-built artifacts (built locally with npm run build)
COPY dist/ ./dist/
COPY assets/ ./assets/

# Expose port
EXPOSE 8080

# Set environment variables
ENV NODE_ENV=production
ENV PORT=8080

# Start the server
CMD ["node", "dist/server/index.js"]

