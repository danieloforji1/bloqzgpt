# Bloqz ChatGPT App

This is the ChatGPT app integration for Bloqz, built using the OpenAI Apps SDK and Model Context Protocol (MCP).

## Overview

The Bloqz ChatGPT app allows users to interact with their Bloqz wallet and perform blockchain transactions through natural language conversations in ChatGPT. It connects to the existing Bloqz backend API to provide:

- **Chat Interface**: Send messages and get AI-powered responses
- **Transaction Management**: Transfer, swap, stake, bridge, and more
- **Wallet Management**: View balances, connect wallets, manage contacts
- **Portfolio Tracking**: View portfolio summaries and history
- **Market Data**: Get trending coins, top gainers/losers
- **Strategy Management**: Create and manage automated trading strategies

## Architecture

- **MCP Server** (`src/server/`): Handles tool definitions and connects to the Bloqz backend
- **Widgets** (`src/widgets/`): React components rendered in ChatGPT's iframe
- **Assets** (`assets/`): Built widget bundles served by the MCP server

## Setup

1. **Install dependencies** (required before building):
```bash
cd bloqzgpt
npm install
```

2. Set environment variables:
```bash
cp .env.example .env
# Edit .env with your backend URL and other config
```

3. Build:
```bash
npm run build
```

4. Start the server:
```bash
npm start
```

**Note**: Make sure to run `npm install` first, as the build process requires all dependencies (including `@privy-io/react-auth`, `react`, `react-dom`, `viem`, etc.) to be installed.

For development:
```bash
npm run dev
```

## Development

- **Server**: `npm run dev:server` - Runs MCP server with hot reload
- **Widgets**: `npm run dev:widgets` - Runs Vite dev server for widgets
- **Both**: `npm run dev` - Runs both concurrently

## Testing

See [TESTING.md](./TESTING.md) for detailed testing instructions.

Quick start:
1. Install dependencies: `npm install`
2. Set environment variables in `.env`
3. Build: `npm run build`
4. Start server: `npm start`
5. Expose with ngrok: `ngrok http 8787`
6. Add connector in ChatGPT Settings → Connectors
7. Test in ChatGPT!

For local testing without ChatGPT:
```bash
npx @modelcontextprotocol/inspector@latest --server-url http://localhost:8787/mcp --transport http
```

## Deployment

1. Build the project: `npm run build`
2. Deploy the server to a hosting platform (Fly.io, Railway, etc.)
3. Serve static assets from `assets/` directory
4. Expose via HTTPS (use ngrok for local testing)
5. Add connector in ChatGPT Settings → Connectors

## Environment Variables

- `BLOQZ_API_URL`: Backend API URL (default: http://localhost:5001)
- `PORT`: MCP server port (default: 8787)
- `BASE_URL`: Public URL for serving assets (required for production)
- `PRIVY_APP_ID`: Your Privy App ID (required for wallet connection)

## Authentication

**OAuth Configuration**: OAuth fields in ChatGPT connector settings can be left **empty**. Authentication is handled via Privy in the widgets themselves. Users will connect their wallets through the `auth-widget` when needed.

