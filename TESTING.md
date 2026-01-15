# Testing Bloqz ChatGPT App

## Prerequisites

1. **Node.js 18+** installed
2. **Privy App ID** - Get from [Privy Dashboard](https://dashboard.privy.io/)
3. **Backend running** - Your Bloqz backend should be running at `http://localhost:5001` (or update `BLOQZ_API_URL`)
4. **ngrok** (or similar) - For exposing local server to ChatGPT

## Step 1: Install Dependencies

```bash
cd bloqzgpt
npm install
```

## Step 2: Configure Environment

Create a `.env` file in the `bloqzgpt` directory:

```bash
# Backend API URL
BLOQZ_API_URL=http://localhost:5001

# MCP Server Port
PORT=8787

# Public Base URL (will be set after ngrok)
BASE_URL=http://localhost:8787

# Privy App ID (REQUIRED)
PRIVY_APP_ID=your_privy_app_id_here
```

## Step 3: Build the Project

```bash
npm run build
```

This will:
- Build the MCP server TypeScript code
- Bundle all widget React components
- Output to `dist/server/` and `assets/`

## Step 4: Start the MCP Server

```bash
npm start
```

You should see:
```
Bloqz MCP server listening on http://localhost:8787/mcp
Backend API: http://localhost:5001
Base URL: http://localhost:8787
```

## Step 5: Expose Server to Internet (ngrok)

In a **new terminal**, run:

```bash
ngrok http 8787
```

You'll get output like:
```
Forwarding: https://abc123.ngrok-free.app -> http://localhost:8787
```

**Copy the HTTPS URL** (e.g., `https://abc123.ngrok-free.app`)

## Step 6: Update BASE_URL

Update your `.env` file with the ngrok URL:

```bash
BASE_URL=https://abc123.ngrok-free.app
```

Then **restart the server**:

```bash
# Stop the server (Ctrl+C) and restart
npm start
```

## Step 7: Enable ChatGPT Developer Mode

1. Go to [ChatGPT](https://chatgpt.com)
2. Click your profile → **Settings**
3. Go to **Apps & Connectors** → **Advanced settings** (bottom of page)
4. Toggle **Developer mode** ON

## Step 8: Add Your Connector

1. In ChatGPT Settings → **Apps & Connectors**
2. Click **Create** button
3. Fill in the form:
   - **Connector name**: `Bloqz`
   - **Description**: `AI-powered blockchain wallet for transactions, portfolio tracking, and DeFi strategies`
   - **Connector URL**: `https://abc123.ngrok-free.app/mcp` (your ngrok URL + `/mcp`)
4. Click **Create**

If successful, you'll see a list of your tools (20 tools).

## Step 9: Test in ChatGPT

1. **Open a new ChatGPT conversation**
2. Click the **+** button near the message composer
3. Click **More**
4. Select **Bloqz** from the list
5. Start testing!

### Test Commands

**Connect Wallet:**
```
Connect my wallet
```

**Check Balance:**
```
What's my wallet balance on Ethereum?
```

**Send Transaction:**
```
Send 0.1 ETH to 0x742d35Cc6634C0532925a3b8D4C9db96C4b4d8b6
```

**Get Market Data:**
```
What's trending in crypto today?
```

**Portfolio:**
```
Show me my portfolio summary
```

**Strategies:**
```
Show me my trading strategies
```

## Troubleshooting

### Server won't start
- Check if port 8787 is already in use
- Verify Node.js version: `node --version` (should be 18+)
- Check for TypeScript errors: `npm run build:server`

### Widgets not loading
- Verify `npm run build:widgets` completed successfully
- Check `assets/` directory has `.js` files
- Check browser console for errors
- Verify CSP settings in server allow Privy domains

### Authentication not working
- Verify `PRIVY_APP_ID` is set correctly
- Check backend is running and accessible
- Check ngrok URL is correct in `BASE_URL`
- Look for errors in server logs

### Tools not appearing
- Refresh the connector in ChatGPT Settings
- Check MCP server logs for errors
- Verify ngrok tunnel is active
- Test with MCP Inspector first (see below)

## Testing with MCP Inspector (Before ChatGPT)

Test your server locally first:

```bash
npx @modelcontextprotocol/inspector@latest --server-url http://localhost:8787/mcp --transport http
```

This opens a browser interface where you can:
- List all tools
- Call tools manually
- See responses
- Test widgets

## Development Mode

For faster iteration during development:

```bash
# Terminal 1: Run server with hot reload
npm run dev:server

# Terminal 2: Run widget builder with hot reload
npm run dev:widgets

# Terminal 3: Run ngrok
ngrok http 8787
```

After making changes:
1. Widgets: Rebuild with `npm run build:widgets`
2. Server: Restart with `npm start` (or use `npm run dev:server`)
3. Refresh connector in ChatGPT Settings

## Common Issues

**"Connection refused"**
- Backend not running → Start backend at `http://localhost:5001`
- Wrong `BLOQZ_API_URL` → Check `.env` file

**"Widget not found"**
- Widgets not built → Run `npm run build:widgets`
- Wrong `BASE_URL` → Update with ngrok URL

**"Privy not configured"**
- Missing `PRIVY_APP_ID` → Add to `.env` file

**"401 Unauthorized"**
- User not authenticated → Call `connect_wallet` tool first
- Token expired → Reconnect wallet

## Next Steps

Once everything works:
1. Deploy to production (Fly.io, Railway, etc.)
2. Update `BASE_URL` to production URL
3. Update connector URL in ChatGPT
4. Test all tools end-to-end

