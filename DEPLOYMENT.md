# Deployment Guide for Bloqz ChatGPT App

## Deploying to Fly.io (Recommended)

Fly.io is **strongly recommended** for MCP servers because:
- ✅ **Long-lived connections**: Supports SSE (Server-Sent Events) without timeouts
- ✅ **Standard Node.js server**: No need for mock request/response objects
- ✅ **Persistent processes**: Better suited for MCP protocol than serverless functions
- ✅ **No function timeouts**: Unlike Vercel's 30s limit, Fly.io runs persistent processes
- ✅ **Simpler code**: Use the exact same code as local development
- ✅ **Free tier available**: Includes 3 shared-cpu VMs with 256MB RAM

## Deploying to Fly.io

### Prerequisites

1. Install Fly.io CLI:
```bash
curl -L https://fly.io/install.sh | sh
```

2. Login to Fly.io:
```bash
fly auth login
```

### Step 1: Build the Project Locally

**Important:** The Dockerfile expects pre-built artifacts. Always build locally before deploying:

```bash
cd bloqzgpt
npm install
npm run build
```

This will:
- Build the TypeScript server code to `dist/server/`
- Build the React widgets to `assets/`

**Note:** The Docker build will copy these pre-built files, making the Docker build much faster (no need to install dev dependencies or run the build process).

### Step 2: Initialize Fly.io App

From the `bloqzgpt` directory:

```bash
fly launch
```

Follow the prompts:
- App name? (or press Enter to auto-generate)
- Region? (choose closest to you, e.g., `iad` for Washington D.C.)
- Would you like to set up a Postgres database? **No**
- Would you like to set up a Redis database? **No**
- Would you like to deploy now? **No** (we'll set env vars first)

### Step 3: Configure Privy Dashboard

**IMPORTANT:** Before deploying, you must configure Privy to allow embedding from ChatGPT:

1. Go to https://dashboard.privy.io
2. Select your Privy app
3. Navigate to **Settings** → **Security**
4. Add to **Allowed Origins** or **Frame Ancestors**:
   - `https://chatgpt.com`
   - `https://*.chatgpt.com` (if wildcard supported)
5. Save changes

**Without this configuration, you'll see "Frame ancestor is not allowed" errors.**

See `PRIVY_SETUP.md` for detailed instructions.

### Step 4: Set Environment Variables

Set your environment variables:

```bash
fly secrets set BLOQZ_API_URL=https://api.bloqz.io
fly secrets set PRIVY_APP_ID=your-privy-app-id
fly secrets set BASE_URL=https://your-app.fly.dev
```

**Note:** Replace `your-app.fly.dev` with your actual Fly.io app URL after first deployment.

### Step 5: Deploy

```bash
fly deploy
```

After deployment, you'll get a URL like `https://bloqzgpt.fly.dev`. Update `BASE_URL`:

```bash
fly secrets set BASE_URL=https://bloqzgpt.fly.dev
fly deploy  # Redeploy to pick up the new BASE_URL
```

### Step 5: Configure ChatGPT Connector

1. Go to ChatGPT Settings → Connectors
2. Add a new connector
3. Use your Fly.io URL: `https://your-app.fly.dev/mcp`
4. The connector should now work perfectly!

### Useful Fly.io Commands

```bash
# View logs
fly logs

# Check app status
fly status

# SSH into the VM
fly ssh console

# Scale the app
fly scale count 1

# View app info
fly info
```

## Alternative: Deploying to Vercel (Not Recommended for MCP)

Vercel serverless functions have limitations for MCP servers:
- ❌ 30s execution time limit (Pro plan) or 10s (Hobby)
- ❌ Not ideal for long-lived SSE connections
- ❌ Requires mock request/response objects
- ❌ More complex code

If you must use Vercel, see the old deployment guide below, but **Fly.io is strongly recommended**.

### Prerequisites

1. Install Vercel CLI:
```bash
npm install -g vercel
```

2. Login to Vercel:
```bash
vercel login
```

### Step 1: Build the Project

```bash
cd bloqzgpt
npm install
npm run build
```

This will:
- Build the TypeScript server code to `dist/server/`
- Build the React widgets to `assets/`

### Step 2: Deploy to Vercel

From the `bloqzgpt` directory:

```bash
vercel
```

Follow the prompts:
- Set up and deploy? **Yes**
- Which scope? (select your account)
- Link to existing project? **No** (for first deployment)
- Project name? **bloqz-chatgpt** (or your preferred name)
- Directory? **./** (current directory)
- Override settings? **No**

### Step 3: Set Environment Variables

After deployment, set your environment variables in Vercel:

1. Go to your project dashboard on vercel.com
2. Navigate to **Settings** → **Environment Variables**
3. Add the following:

```
BLOQZ_API_URL=https://api.bloqz.io
PRIVY_APP_ID=your-privy-app-id
BASE_URL=https://your-vercel-app.vercel.app
```

**Important:** After setting `BASE_URL`, you'll need to redeploy for it to take effect.

### Step 4: Update BASE_URL and Redeploy

Once you have your Vercel URL (e.g., `https://bloqz-chatgpt.vercel.app`):

1. Update the `BASE_URL` environment variable in Vercel dashboard
2. Redeploy:
   ```bash
   vercel --prod
   ```

### Step 5: Configure ChatGPT Connector

1. Go to ChatGPT Settings → Connectors
2. Add a new connector
3. Use your Vercel URL: `https://your-app.vercel.app/mcp`
4. The connector should now work without ngrok warnings!

## Old: Deploying to Vercel (Not Recommended)

Vercel serverless functions are not ideal for MCP servers due to execution time limits and SSE connection handling. See Fly.io deployment above instead.

If you must use Vercel:

1. Install Vercel CLI: `npm install -g vercel`
2. Deploy: `vercel --prod`
3. Set environment variables in Vercel dashboard
4. Use the `/api/mcp.ts` serverless function

**Note:** The Vercel deployment requires mock request/response objects and may have timeout issues with long-lived SSE connections.

## Troubleshooting

### Assets not loading
- Check that `BASE_URL` is set correctly in Vercel
- Verify assets are in the `assets/` directory after build
- Check Vercel deployment logs

### MCP endpoint not working
- Ensure the `/mcp` route is properly configured in `vercel.json`
- Check serverless function logs in Vercel dashboard
- Verify environment variables are set

### Widgets not rendering
- Check browser console for errors
- Verify `PRIVY_APP_ID` is set correctly
- Ensure `BLOQZ_API_URL` is accessible from Vercel

