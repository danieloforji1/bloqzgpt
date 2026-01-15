import 'dotenv/config';
import { createServer } from 'http';
import { readFileSync, existsSync } from 'fs';
import { resolve, extname } from 'path';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { createClient } from 'redis';
import {
  ListResourcesRequestSchema,
  ReadResourceRequestSchema,
  ListToolsRequestSchema,
  CallToolRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { BloqzApiClient } from './api-client.js';

const port = Number(process.env.PORT ?? 8080);
const MCP_PATH = '/mcp';
const BASE_URL = process.env.BASE_URL || `http://localhost:${port}`;
const BLOQZ_API_URL = process.env.BLOQZ_API_URL || 'http://localhost:5001';
const REDIS_URL = process.env.REDIS_URL || '';
const REDIS_ONLY = process.env.REDIS_ONLY !== 'false' && !!REDIS_URL;
const PRIVY_APP_ID = process.env.PRIVY_APP_ID || '';
const TRANSAK_API_KEY = process.env.TRANSAK_API_KEY || 'b9704b22-eb27-4c3c-a209-19fc71470cb0';
const TRANSAK_ENVIRONMENT = process.env.TRANSAK_ENVIRONMENT || 'STAGING';

// In-memory token cache: maps ChatGPT session ID to auth token
// In production, consider using Redis or another persistent store
const authTokenCache = new Map<string, { token: string; timestamp: number }>();
const TOKEN_CACHE_TTL = 24 * 60 * 60 * 1000; // 24 hours

type AuthTokenCacheEntry = { token: string; timestamp: number; userId?: string; chatGptSessionId?: string };
type RedisClient = ReturnType<typeof createClient>;
let redisClientPromise: Promise<RedisClient | null> | null = null;

async function getRedisClient(): Promise<RedisClient | null> {
  if (!REDIS_URL) return null;
  if (!redisClientPromise) {
    const client = createClient({ url: REDIS_URL });
    client.on('error', (error) => {
      console.error('[Redis] Client error:', error);
    });
    redisClientPromise = client.connect()
      .then(() => {
        console.log('[Redis] Connected');
        return client;
      })
      .catch((error) => {
        console.error('[Redis] Connection failed:', error);
        redisClientPromise = null;
        return null;
      });
  }
  return redisClientPromise;
}

async function getCachedToken(key: string): Promise<AuthTokenCacheEntry | null> {
  if (!REDIS_ONLY) {
    const inMemory = authTokenCache.get(key);
    if (inMemory) return inMemory as AuthTokenCacheEntry;
  }
  const client = await getRedisClient();
  if (!client) return null;
  const raw = await client.get(key);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as AuthTokenCacheEntry;
    if (!REDIS_ONLY) {
      authTokenCache.set(key, parsed);
    }
    return parsed;
  } catch (error) {
    console.warn('[Redis] Failed to parse cached token:', error);
    return null;
  }
}

async function setCachedToken(key: string, value: AuthTokenCacheEntry): Promise<void> {
  if (!REDIS_ONLY) {
    authTokenCache.set(key, value);
  }
  const client = await getRedisClient();
  if (!client) return;
  try {
    await client.set(key, JSON.stringify(value), { PX: TOKEN_CACHE_TTL });
    if (key.startsWith('user:') && value.userId) {
      const latestKey = 'latest_user';
      await client.set(
        latestKey,
        JSON.stringify({ userId: value.userId, timestamp: value.timestamp }),
        { PX: TOKEN_CACHE_TTL }
      );
    }
  } catch (error) {
    console.warn('[Redis] Failed to set cached token:', error);
  }
}

async function deleteCachedToken(key: string): Promise<void> {
  if (!REDIS_ONLY) {
    authTokenCache.delete(key);
  }
  const client = await getRedisClient();
  if (!client) return;
  try {
    await client.del(key);
  } catch (error) {
    console.warn('[Redis] Failed to delete cached token:', error);
  }
}

// In-memory log buffer for viewing logs in browser (last 1000 lines)
const logBuffer: string[] = [];
const MAX_LOG_LINES = 1000;

// Override console.log to also store in buffer
const originalConsoleLog = console.log;
const originalConsoleError = console.error;
const originalConsoleWarn = console.warn;

function addToLogBuffer(level: string, ...args: any[]) {
  const timestamp = new Date().toISOString();
  const message = args.map(arg => 
    typeof arg === 'object' ? JSON.stringify(arg, null, 2) : String(arg)
  ).join(' ');
  const logLine = `[${timestamp}] [${level}] ${message}`;
  
  logBuffer.push(logLine);
  if (logBuffer.length > MAX_LOG_LINES) {
    logBuffer.shift(); // Remove oldest log
  }
}

console.log = (...args: any[]) => {
  addToLogBuffer('LOG', ...args);
  originalConsoleLog.apply(console, args);
};

console.error = (...args: any[]) => {
  addToLogBuffer('ERROR', ...args);
  originalConsoleError.apply(console, args);
};

console.warn = (...args: any[]) => {
  addToLogBuffer('WARN', ...args);
  originalConsoleWarn.apply(console, args);
};

// Initialize API client
const apiClient = new BloqzApiClient(BLOQZ_API_URL);

// Helper function to escape HTML
function escapeHtml(text: string): string {
  const map: Record<string, string> = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#039;',
  };
  return text.replace(/[&<>"']/g, (m) => map[m]);
}

// Load widget HTML templates
function loadWidgetTemplate(name: string, meta?: Record<string, any>): string {
  const openaiSubject = meta?.['openai/subject'] || '';
  const openaiSession = meta?.['openai/session'] || '';
  const envScript = `
<script>
  window.PRIVY_APP_ID = ${JSON.stringify(PRIVY_APP_ID)};
  window.BLOQZ_API_URL = ${JSON.stringify(BLOQZ_API_URL)};
  window.BASE_URL = ${JSON.stringify(BASE_URL)};
  window.CHATGPT_SUBJECT = ${JSON.stringify(openaiSubject)};
  window.CHATGPT_SESSION = ${JSON.stringify(openaiSession)};
  ${name === 'transak-widget' || name === 'transaction-widget' ? `
  window.TRANSAK_API_KEY = ${JSON.stringify(TRANSAK_API_KEY)};
  window.TRANSAK_ENVIRONMENT = ${JSON.stringify(TRANSAK_ENVIRONMENT)};
  ` : ''}
</script>
  `.trim();

  // Polyfill for Node.js 'process' object (needed for dependencies like viem)
  const processPolyfill = `
<script>
  // Create global process object for browser compatibility
  if (typeof process === 'undefined') {
    window.process = {
      env: {},
      platform: 'browser',
      version: '',
      browser: true,
      nextTick: function(fn) { setTimeout(fn, 0); },
      cwd: function() { return ''; },
      exit: function() {},
      argv: [],
      pid: 1,
    };
    // Also set on globalThis for ES modules
    if (typeof globalThis !== 'undefined') {
      globalThis.process = window.process;
    }
  }
</script>
  `.trim();

  const widgetJsUrl = `${BASE_URL}/assets/${name}.js`;

  return `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Bloqz Widget</title>
  ${envScript}
  ${processPolyfill}
  <style>
    html, body {
      height: 100%;
      margin: 0;
      padding: 0;
      background: #0b0f19;
      font-family: system-ui, -apple-system, sans-serif;
      overflow: hidden;
    }
    #root {
      min-height: 100%;
      width: 100%;
      overflow: hidden;
    }
    /* Optimize Privy modal for widget container */
    [data-privy-modal] {
      max-height: 100vh !important;
      max-width: 100vw !important;
    }
    /* Ensure Privy modal fits within widget */
    body > div[role="dialog"] {
      max-height: 100% !important;
      overflow-y: auto !important;
    }
  </style>
</head>
<body>
  <div id="root"></div>

  <script>
    console.log('[Widget HTML] Loading ${name}');
    console.log('[Widget HTML] widgetJsUrl:', ${JSON.stringify(widgetJsUrl)});
    console.log('[Widget HTML] PRIVY_APP_ID:', window.PRIVY_APP_ID ? 'SET' : 'MISSING');
    console.log('[Widget HTML] BLOQZ_API_URL:', window.BLOQZ_API_URL);
    console.log('[Widget HTML] process polyfill:', typeof process !== 'undefined' ? 'LOADED' : 'MISSING');
  </script>

  <script type="module" src="${widgetJsUrl}"></script>
</body>
</html>
  `.trim();
}

export function createBloqzServer(httpRequest?: any) {
  const server = new Server(
    {
      name: 'bloqz-app',
      version: '1.0.1',
    },
    {
      capabilities: {
        resources: {},
        tools: {},
      },
    }
  );

  // Initialize API client - create new instance per request to avoid token conflicts
  const apiClient = new BloqzApiClient(BLOQZ_API_URL);
  
  // Try to extract auth token from HTTP request headers or cookies
  // This allows the MCP server (running server-side) to access the token
  if (httpRequest) {
    // Check Authorization header (Bearer token)
    const authHeader = httpRequest.headers?.['authorization'] || 
                       httpRequest.headers?.['Authorization'] ||
                       httpRequest.headers?.['x-bloqz-token'] ||
                       httpRequest.headers?.['X-Bloqz-Token'];
    
    if (authHeader) {
      // Extract token from "Bearer <token>" format or use as-is
      const token = authHeader.startsWith('Bearer ') 
        ? authHeader.substring(7) 
        : authHeader;
      apiClient.setAuthToken(token);
      console.log('[MCP Server] ✅ Auth token extracted from HTTP headers');
      } else {
        // Try to get from cookies (set by auth widget)
        const cookies = httpRequest.headers?.['cookie'] || httpRequest.headers?.['Cookie'] || '';
        console.log('[MCP Server] 🔍 Checking cookies:', cookies.substring(0, 200));
        const tokenMatch = cookies.match(/bloqz_auth_token=([^;]+)/);
        if (tokenMatch && tokenMatch[1]) {
          apiClient.setAuthToken(tokenMatch[1]);
          console.log('[MCP Server] ✅ Auth token extracted from cookies');
        } else {
          // Log all cookie names for debugging
          const cookieNames = cookies.split(';').map((c: string) => c.trim().split('=')[0]).filter(Boolean);
          console.log('[MCP Server] 🔍 Available cookies:', cookieNames);
          console.warn('[MCP Server] ⚠️ No auth token found in HTTP headers or cookies. Backend calls may fail with 401/403.');
          console.warn('[MCP Server] ⚠️ This is expected if the cookie was set in a widget iframe (cross-origin issue).');
        }
      }
  }

  // Register widget resources
  server.setRequestHandler(
    ListResourcesRequestSchema,
    async () => ({
      resources: [
        {
          uri: 'ui://widget/transaction.html',
          name: 'Transaction Widget',
          description: 'Displays transaction previews and details',
          mimeType: 'text/html+skybridge',
        },
        {
          uri: 'ui://widget/balance.html',
          name: 'Balance Widget',
          description: 'Displays wallet balances',
          mimeType: 'text/html+skybridge',
        },
        {
          uri: 'ui://widget/market-movers.html',
          name: 'Market Movers Widget',
          description: 'Displays trending coins and market movers',
          mimeType: 'text/html+skybridge',
        },
        {
          uri: 'ui://widget/portfolio.html',
          name: 'Portfolio Widget',
          description: 'Displays portfolio summary',
          mimeType: 'text/html+skybridge',
        },
        {
          uri: 'ui://widget/chat.html',
          name: 'Chat Widget',
          description: 'Chat interface for Bloqz',
          mimeType: 'text/html+skybridge',
        },
        {
          uri: 'ui://widget/auth.html',
          name: 'Auth Widget',
          description: 'Wallet connection and authentication',
          mimeType: 'text/html+skybridge',
        },
        {
          uri: 'ui://widget/transak.html',
          name: 'Transak Widget',
          description: 'Fiat on-ramp/off-ramp via Transak',
          mimeType: 'text/html+skybridge',
        },
      ],
    })
  );

  server.setRequestHandler(
    ReadResourceRequestSchema,
    async (request) => {
      const uri = request.params.uri;
      const requestMeta = (request.params as any)?._meta || {};
      
      // Extract base domain from BASE_URL for CSP
      const baseDomain = BASE_URL.replace(/^https?:\/\//, '').split('/')[0];
      const baseDomainUrl = `https://${baseDomain}`;
      
      if (uri === 'ui://widget/transaction.html') {
        const baseDomain = BASE_URL.replace(/^https?:\/\//, '').split('/')[0];
        const baseDomainUrl = `https://${baseDomain}`;
        
        return {
          contents: [
            {
              uri,
              mimeType: 'text/html+skybridge',
              text: loadWidgetTemplate('transaction-widget', requestMeta),
              _meta: {
                'openai/widgetPrefersBorder': true,
                'openai/widgetDomain': 'https://chatgpt.com',
                'openai/widgetCSP': {
                  connect_domains: [
                    BLOQZ_API_URL,
                    baseDomainUrl,
                    'https://auth.privy.io',
                    'https://privy.io',
                    'https://api.privy.io',
                    'https://cdn.privy.io',
                    'https://explorer-api.walletconnect.com',
                    'https://relay.walletconnect.com',
                    'wss://relay.walletconnect.com',
                    'https://relay.walletconnect.org',
                    'wss://relay.walletconnect.org',
                    'https://registry.walletconnect.com',
                    'https://walletconnect.com',
                    'https://www.walletconnect.com',
                    'https://verify.walletconnect.com',
                    'https://verify.walletconnect.org',
                    'wss://www.walletlink.org',
                    'https://bridge.walletconnect.org',
                    'https://registry.walletconnect.org',
                    'https://global.transak.com',
                    'https://global-stg.transak.com',
                  ],
                  resource_domains: [
                    baseDomainUrl,
                    `${BASE_URL}`,
                    `${BASE_URL}/*`,
                    'https://auth.privy.io',
                    'https://privy.io',
                    'https://cdn.privy.io',
                    'https://api.privy.io',
                    'https://explorer-api.walletconnect.com',
                    'https://relay.walletconnect.com',
                    'https://relay.walletconnect.org',
                    'https://registry.walletconnect.com',
                    'https://walletconnect.com',
                    'https://www.walletconnect.com',
                    'https://verify.walletconnect.com',
                    'https://verify.walletconnect.org',
                    'https://bloqz.io',
                    'https://www.bloqz.io',
                    'https://global.transak.com',
                    'https://global-stg.transak.com',
                  ],
                  frame_domains: [
                    'https://auth.privy.io',
                    'https://privy.io',
                    'https://walletconnect.com',
                    'https://www.walletconnect.com',
                    'https://verify.walletconnect.com',
                    'https://verify.walletconnect.org',
                    'https://chatgpt-com.web-sandbox.oaiusercontent.com',
                    'https://chatgpt.com',
                    'https://*.oaiusercontent.com',
                    'https://global.transak.com',
                    'https://global-stg.transak.com',
                  ],
                },
              },
            },
          ],
        };
      }
      
      if (uri === 'ui://widget/balance.html') {
        return {
          contents: [
            {
              uri,
              mimeType: 'text/html+skybridge',
              text: loadWidgetTemplate('balance-widget', requestMeta),
              _meta: {
                'openai/widgetPrefersBorder': true,
                'openai/widgetDomain': 'https://chatgpt.com',
                'openai/widgetCSP': {
                  connect_domains: [BLOQZ_API_URL, baseDomainUrl],
                  resource_domains: [baseDomainUrl, `${BASE_URL}`, `${BASE_URL}/*`],
                },
              },
            },
          ],
        };
      }
      
      if (uri === 'ui://widget/market-movers.html') {
        return {
          contents: [
            {
              uri,
              mimeType: 'text/html+skybridge',
              text: loadWidgetTemplate('market-movers-widget', requestMeta),
              _meta: {
                'openai/widgetPrefersBorder': true,
                'openai/widgetDomain': 'https://chatgpt.com',
                'openai/widgetCSP': {
                  connect_domains: [BLOQZ_API_URL, baseDomainUrl, 'https://api.coingecko.com'],
                  resource_domains: [baseDomainUrl, `${BASE_URL}`, `${BASE_URL}/*`],
                },
              },
            },
          ],
        };
      }
      
      if (uri === 'ui://widget/portfolio.html') {
        return {
          contents: [
            {
              uri,
              mimeType: 'text/html+skybridge',
              text: loadWidgetTemplate('portfolio-widget', requestMeta),
              _meta: {
                'openai/widgetPrefersBorder': true,
                'openai/widgetDomain': 'https://chatgpt.com',
                'openai/widgetCSP': {
                  connect_domains: [BLOQZ_API_URL, baseDomainUrl],
                  resource_domains: [baseDomainUrl, `${BASE_URL}`, `${BASE_URL}/*`],
                },
              },
            },
          ],
        };
      }
      
      if (uri === 'ui://widget/chat.html') {
        return {
          contents: [
            {
              uri,
              mimeType: 'text/html+skybridge',
              text: loadWidgetTemplate('chat-widget', requestMeta),
              _meta: {
                'openai/widgetPrefersBorder': true,
                'openai/widgetDomain': 'https://chatgpt.com',
                'openai/widgetCSP': {
                  connect_domains: [BLOQZ_API_URL, baseDomainUrl],
                  resource_domains: [baseDomainUrl, `${BASE_URL}`, `${BASE_URL}/*`],
                },
              },
            },
          ],
        };
      }
      
      if (uri === 'ui://widget/auth.html') {
        // Extract base domain from BASE_URL (remove protocol and path)
        const baseDomain = BASE_URL.replace(/^https?:\/\//, '').split('/')[0];
        const baseDomainUrl = `https://${baseDomain}`;
        
        return {
          contents: [
            {
              uri,
              mimeType: 'text/html+skybridge',
              text: loadWidgetTemplate('auth-widget', requestMeta),
              _meta: {
                'openai/widgetPrefersBorder': true,
                'openai/widgetDomain': 'https://chatgpt.com',
                'openai/widgetCSP': {
                  connect_domains: [
                    BLOQZ_API_URL,
                    baseDomainUrl,
                    // Privy authentication domains (explicit, no wildcards)
                    'https://auth.privy.io',
                    'https://privy.io',
                    'https://api.privy.io',
                    'https://cdn.privy.io',
                    // WalletConnect domains (required by Privy for wallet connections)
                    'https://explorer-api.walletconnect.com',
                    'https://relay.walletconnect.com',
                    'wss://relay.walletconnect.com', // WebSocket for WalletConnect
                    'https://relay.walletconnect.org',
                    'wss://relay.walletconnect.org', // WebSocket for WalletConnect
                    'https://registry.walletconnect.com',
                    'https://walletconnect.com',
                    'https://www.walletconnect.com',
                    'https://verify.walletconnect.com', // Wallet verification
                    'https://verify.walletconnect.org', // Wallet verification
                    'wss://www.walletlink.org', // Coinbase Wallet WebSocket
                    // Additional WalletConnect endpoints
                    'https://bridge.walletconnect.org',
                    'https://registry.walletconnect.org',
                  ],
                  resource_domains: [
                    baseDomainUrl,
                    `${BASE_URL}`,
                    `${BASE_URL}/*`,
                    // Privy resources
                    'https://auth.privy.io',
                    'https://privy.io',
                    'https://cdn.privy.io',
                    'https://api.privy.io',
                    // WalletConnect resources
                    'https://explorer-api.walletconnect.com',
                    'https://relay.walletconnect.com',
                    'https://relay.walletconnect.org',
                    'https://registry.walletconnect.com',
                    'https://walletconnect.com',
                    'https://www.walletconnect.com',
                    'https://verify.walletconnect.com',
                    'https://verify.walletconnect.org',
                    // Bloqz website for logo
                    'https://bloqz.io',
                    'https://www.bloqz.io',
                  ],
                  frame_domains: [
                    // Privy iframes
                    'https://auth.privy.io',
                    'https://privy.io',
                    // WalletConnect iframes (for wallet verification modals)
                    'https://walletconnect.com',
                    'https://www.walletconnect.com',
                    'https://verify.walletconnect.com',
                    'https://verify.walletconnect.org',
                    // ChatGPT sandbox domains (where widgets actually run)
                    'https://chatgpt-com.web-sandbox.oaiusercontent.com',
                    'https://chatgpt.com',
                    'https://*.oaiusercontent.com',
                  ],
                },
              },
            },
          ],
        };
      }

      if (uri === 'ui://widget/transak.html') {
        // Extract base domain from BASE_URL
        const baseDomain = BASE_URL.replace(/^https?:\/\//, '').split('/')[0];
        const baseDomainUrl = `https://${baseDomain}`;
        const transakBaseUrl = TRANSAK_ENVIRONMENT === 'PRODUCTION' 
          ? 'https://global.transak.com' 
          : 'https://global-stg.transak.com';
        
        return {
          contents: [
            {
              uri,
              mimeType: 'text/html+skybridge',
              text: loadWidgetTemplate('transak-widget', requestMeta),
              _meta: {
                'openai/widgetPrefersBorder': true,
                'openai/widgetDomain': 'https://chatgpt.com',
                'openai/widgetCSP': {
                  connect_domains: [
                    BLOQZ_API_URL,
                    baseDomainUrl,
                    transakBaseUrl,
                    'https://*.transak.com',
                    'https://api.transak.com',
                    'https://api-stg.transak.com',
                  ],
                  resource_domains: [
                    baseDomainUrl,
                    `${BASE_URL}`,
                    `${BASE_URL}/*`,
                    transakBaseUrl,
                    'https://*.transak.com',
                    'https://bloqz.io',
                    'https://*.bloqz.io',
                  ],
                  frame_domains: [
                    transakBaseUrl,
                    'https://*.transak.com',
                    'https://chatgpt-com.web-sandbox.oaiusercontent.com',
                    'https://*.oaiusercontent.com',
                  ],
                },
              },
            },
          ],
        };
      }
      
      throw new Error(`Unknown resource: ${uri}`);
    }
  );

  // Register tools
  server.setRequestHandler(
    ListToolsRequestSchema,
    async () => ({
      tools: [
        {
          name: 'connect_wallet',
          description: 'Connect wallet and authenticate with Bloqz. Use this when the user needs to connect their wallet or authenticate. This is required before performing transactions.',
          inputSchema: {
            type: 'object',
            properties: {},
          },
          _meta: {
            'openai/outputTemplate': 'ui://widget/auth.html',
            'openai/toolInvocation/invoking': 'Opening wallet connection...',
            'openai/toolInvocation/invoked': 'Wallet connected',
          },
        },
        {
          name: 'send_chat_message',
          description: 'Send a message to Bloqz AI assistant. Use this when the user wants to chat, ask questions, or get help with their wallet.',
          inputSchema: {
            type: 'object',
            properties: {
              message: {
                type: 'string',
                description: 'The message to send to the AI assistant',
              },
              sessionId: {
                type: 'string',
                description: 'Optional: Chat session ID to continue a conversation',
              },
            },
            required: ['message'],
          },
          _meta: {
            'openai/outputTemplate': 'ui://widget/chat.html',
            'openai/toolInvocation/invoking': 'Sending message to Bloqz...',
            'openai/toolInvocation/invoked': 'Message sent',
          },
        },
        {
          name: 'get_wallet_balance',
          description: 'Get the balance of tokens in a wallet. Use this when the user asks about their balance, wants to check their wallet, or needs to know how much of a token they have.',
          inputSchema: {
            type: 'object',
            properties: {
              network: {
                type: 'string',
                description: 'Blockchain network (ethereum, polygon, arbitrum, base, optimism, solana)',
                enum: ['ethereum', 'polygon', 'arbitrum', 'base', 'optimism', 'solana'],
              },
              walletAddress: {
                type: 'string',
                description: 'Wallet address to check balance for',
              },
              tokenAddress: {
                type: 'string',
                description: 'Optional: Specific token address. If not provided, returns all token balances.',
              },
            },
            required: ['network', 'walletAddress'],
          },
          _meta: {
            'openai/outputTemplate': 'ui://widget/balance.html',
            'openai/toolInvocation/invoking': 'Fetching wallet balance...',
            'openai/toolInvocation/invoked': 'Balance retrieved',
          },
        },
        {
          name: 'process_transaction',
          description: 'Process a blockchain transaction request. Use this when the user wants to transfer tokens, swap, stake, bridge, or perform any blockchain transaction. The user can describe the transaction in natural language.',
          inputSchema: {
            type: 'object',
            properties: {
              prompt: {
                type: 'string',
                description: 'Natural language description of the transaction (e.g., "Send 100 USDC to 0x123..." or "Swap 1 ETH for USDC")',
              },
              network: {
                type: 'string',
                description: 'Blockchain network (ethereum, polygon, arbitrum, base, optimism, solana)',
                enum: ['ethereum', 'polygon', 'arbitrum', 'base', 'optimism', 'solana'],
              },
              sessionId: {
                type: 'string',
                description: 'Optional: Chat session ID',
              },
            },
            required: ['prompt'],
          },
          _meta: {
            'openai/outputTemplate': 'ui://widget/transaction.html',
            'openai/toolInvocation/invoking': 'Processing transaction...',
            'openai/toolInvocation/invoked': 'Transaction ready',
            'openai/widgetAccessible': true,
          },
        },
        {
          name: 'get_market_data',
          description: 'Get market data including trending coins, top gainers, or top losers. Use this when the user asks about trending cryptocurrencies, market movers, or wants to see what\'s hot in the market.',
          inputSchema: {
            type: 'object',
            properties: {
              type: {
                type: 'string',
                description: 'Type of market data to fetch',
                enum: ['trending', 'gainers', 'losers'],
              },
            },
            required: ['type'],
          },
          _meta: {
            'openai/outputTemplate': 'ui://widget/market-movers.html',
            'openai/toolInvocation/invoking': 'Fetching market data...',
            'openai/toolInvocation/invoked': 'Market data retrieved',
          },
        },
        {
          name: 'get_portfolio_summary',
          description: 'Get a summary of the user\'s portfolio across all networks. Use this when the user asks about their portfolio, total value, or wants to see their holdings.',
          inputSchema: {
            type: 'object',
            properties: {
              walletAddress: {
                type: 'string',
                description: 'Wallet address to get portfolio for',
              },
            },
            required: ['walletAddress'],
          },
          _meta: {
            'openai/outputTemplate': 'ui://widget/portfolio.html',
            'openai/toolInvocation/invoking': 'Calculating portfolio...',
            'openai/toolInvocation/invoked': 'Portfolio summary ready',
          },
        },
        {
          name: 'get_portfolio_overview',
          description: 'Get a comprehensive portfolio overview including total value across all networks. Use this when the user asks about their overall portfolio balance or total value. This fetches balances from all supported networks (Ethereum, Polygon, Arbitrum, Optimism, Base, Solana).',
          inputSchema: {
            type: 'object',
            properties: {
              evmWalletAddress: {
                type: 'string',
                description: 'Optional: EVM wallet address (0x...). If not provided, will try to get from authenticated user.',
              },
              solanaWalletAddress: {
                type: 'string',
                description: 'Optional: Solana wallet address. If not provided, will try to get from authenticated user.',
              },
            },
          },
          _meta: {
            'openai/outputTemplate': 'ui://widget/portfolio.html',
            'openai/toolInvocation/invoking': 'Fetching portfolio overview...',
            'openai/toolInvocation/invoked': 'Portfolio overview ready',
          },
        },
        {
          name: 'get_strategies',
          description: 'Get list of automated trading strategies. Use this when the user asks about their strategies, wants to see active strategies, or manage automated trading.',
          inputSchema: {
            type: 'object',
            properties: {
              status: {
                type: 'string',
                description: 'Filter by strategy status',
                enum: ['active', 'paused', 'completed', 'failed'],
              },
            },
          },
          _meta: {
            'openai/toolInvocation/invoking': 'Fetching strategies...',
            'openai/toolInvocation/invoked': 'Strategies retrieved',
          },
        },
        {
          name: 'create_strategy',
          description: 'Create a new automated trading strategy. Use this when the user wants to set up automated trading, staking, or DeFi strategies.',
          inputSchema: {
            type: 'object',
            properties: {
              name: { type: 'string', description: 'Strategy name' },
              description: { type: 'string', description: 'Strategy description' },
              steps: {
                type: 'array',
                description: 'Strategy steps (swap, stake, bridge, etc.)',
                items: { type: 'object' },
              },
            },
            required: ['name', 'steps'],
          },
          _meta: {
            'openai/toolInvocation/invoking': 'Creating strategy...',
            'openai/toolInvocation/invoked': 'Strategy created',
          },
        },
        {
          name: 'start_strategy',
          description: 'Start an automated trading strategy. Use this when the user wants to activate a strategy.',
          inputSchema: {
            type: 'object',
            properties: {
              strategyId: { type: 'string', description: 'Strategy ID' },
            },
            required: ['strategyId'],
          },
          _meta: {
            'openai/toolInvocation/invoking': 'Starting strategy...',
            'openai/toolInvocation/invoked': 'Strategy started',
          },
        },
        {
          name: 'stop_strategy',
          description: 'Stop an automated trading strategy. Use this when the user wants to pause or deactivate a strategy.',
          inputSchema: {
            type: 'object',
            properties: {
              strategyId: { type: 'string', description: 'Strategy ID' },
            },
            required: ['strategyId'],
          },
          _meta: {
            'openai/toolInvocation/invoking': 'Stopping strategy...',
            'openai/toolInvocation/invoked': 'Strategy stopped',
          },
        },
        {
          name: 'get_strategy_templates',
          description: 'Get available strategy templates. Use this when the user wants to see example strategies or create a strategy from a template.',
          inputSchema: {
            type: 'object',
            properties: {},
          },
          _meta: {
            'openai/toolInvocation/invoking': 'Fetching templates...',
            'openai/toolInvocation/invoked': 'Templates retrieved',
          },
        },
        {
          name: 'get_notifications',
          description: 'Get user notifications. Use this when the user asks about notifications, alerts, or wants to see their notification history.',
          inputSchema: {
            type: 'object',
            properties: {
              page: { type: 'number', description: 'Page number' },
              limit: { type: 'number', description: 'Items per page' },
              status: { type: 'string', description: 'Filter by status (sent, opened)' },
            },
          },
          _meta: {
            'openai/toolInvocation/invoking': 'Fetching notifications...',
            'openai/toolInvocation/invoked': 'Notifications retrieved',
          },
        },
        {
          name: 'add_price_alert',
          description: 'Add a price alert for a cryptocurrency. Use this when the user wants to be notified when a token reaches a certain price.',
          inputSchema: {
            type: 'object',
            properties: {
              symbol: { type: 'string', description: 'Token symbol (e.g., BTC, ETH)' },
              targetPrice: { type: 'number', description: 'Target price to alert at' },
              type: { type: 'string', description: 'Alert type (above, below)', enum: ['above', 'below'] },
              message: { type: 'string', description: 'Optional custom message' },
            },
            required: ['symbol', 'targetPrice', 'type'],
          },
          _meta: {
            'openai/toolInvocation/invoking': 'Adding price alert...',
            'openai/toolInvocation/invoked': 'Price alert added',
          },
        },
        {
          name: 'get_contacts',
          description: 'Get wallet contacts. Use this when the user wants to see their saved wallet contacts or addresses.',
          inputSchema: {
            type: 'object',
            properties: {},
          },
          _meta: {
            'openai/toolInvocation/invoking': 'Fetching contacts...',
            'openai/toolInvocation/invoked': 'Contacts retrieved',
          },
        },
        {
          name: 'add_contact',
          description: 'Add a wallet contact. Use this when the user wants to save a wallet address as a contact.',
          inputSchema: {
            type: 'object',
            properties: {
              name: { type: 'string', description: 'Contact name' },
              address: { type: 'string', description: 'Wallet address' },
              network: { type: 'string', description: 'Network (ethereum, polygon, etc.)' },
            },
            required: ['name', 'address', 'network'],
          },
          _meta: {
            'openai/toolInvocation/invoking': 'Adding contact...',
            'openai/toolInvocation/invoked': 'Contact added',
          },
        },
        {
          name: 'resolve_ens',
          description: 'Resolve an ENS domain to an Ethereum address. Use this when the user provides an ENS name and you need the address.',
          inputSchema: {
            type: 'object',
            properties: {
              domain: { type: 'string', description: 'ENS domain (e.g., vitalik.eth)' },
            },
            required: ['domain'],
          },
          _meta: {
            'openai/toolInvocation/invoking': 'Resolving ENS...',
            'openai/toolInvocation/invoked': 'ENS resolved',
          },
        },
        {
          name: 'reverse_resolve_ens',
          description: 'Reverse resolve an Ethereum address to an ENS name. Use this when the user provides an address and you want to find its ENS name.',
          inputSchema: {
            type: 'object',
            properties: {
              address: { type: 'string', description: 'Ethereum address' },
            },
            required: ['address'],
          },
          _meta: {
            'openai/toolInvocation/invoking': 'Reverse resolving ENS...',
            'openai/toolInvocation/invoked': 'ENS name found',
          },
        },
        {
          name: 'get_requests',
          description: 'Get token requests (sent or received). Use this when the user asks about payment requests or wants to see pending requests.',
          inputSchema: {
            type: 'object',
            properties: {
              type: { type: 'string', description: 'Request type', enum: ['sent', 'received', 'all'] },
            },
          },
          _meta: {
            'openai/toolInvocation/invoking': 'Fetching requests...',
            'openai/toolInvocation/invoked': 'Requests retrieved',
          },
        },
        {
          name: 'get_wallets',
          description: 'Get user\'s connected wallets. Use this when the user wants to see their wallets or manage wallet connections.',
          inputSchema: {
            type: 'object',
            properties: {},
          },
          _meta: {
            'openai/toolInvocation/invoking': 'Fetching wallets...',
            'openai/toolInvocation/invoked': 'Wallets retrieved',
          },
        },
      ],
    })
  );

  server.setRequestHandler(
    CallToolRequestSchema,
    async (request) => {
      const { name, arguments: args } = request.params;

      // Log all tool calls from ChatGPT
      console.log('\n' + '='.repeat(80));
      console.log('[MCP Server] 🔧 Tool called:', name);
      console.log('[MCP Server] 📥 Arguments:', JSON.stringify(args, null, 2));
      console.log('[MCP Server] 📥 Full request params:', JSON.stringify(request.params, null, 2));
      console.log('='.repeat(80) + '\n');

      try {
        // Try to get auth token from multiple sources
        // 1. Check if token was passed in tool arguments (for tools that accept it)
        // 2. Check if token was set on API client from HTTP headers
        // 3. Check token cache using ChatGPT session ID (from request metadata)
        // 4. For browser/widget context, window.__BLOQZ_AUTH_TOKEN__ will be used by API client interceptor
        
        // If tool accepts authToken parameter, use it
        if (args && typeof args === 'object' && 'authToken' in args) {
          const token = (args as any).authToken;
          if (token) {
            apiClient.setAuthToken(token);
            console.log('[MCP Server] Auth token set from tool arguments');
          }
        }
        
        // Try to get token from cache using multiple lookup strategies
        // 1. Check toolInput for authToken (if widget passed it)
        // 2. Check ChatGPT session ID from request metadata
        // 3. Try to extract user ID from toolInput or widgetState (if available)
        const chatGptSubject = (request.params as any)?._meta?.['openai/subject'];
        const chatGptSession = (request.params as any)?._meta?.['openai/session'];
        const toolInput = (request.params as any)?._meta?.['openai/toolInput'];
        const widgetState = (request.params as any)?._meta?.['openai/widgetState'];
        
        console.log(`[MCP Server] 🔍 Token cache lookup:`, {
          chatGptSubject: chatGptSubject ? chatGptSubject.substring(0, 20) + '...' : 'NOT FOUND',
          chatGptSession: chatGptSession ? chatGptSession.substring(0, 20) + '...' : 'NOT FOUND',
          hasToolInput: !!toolInput,
          hasWidgetState: !!widgetState,
          hasToken: !!(apiClient as any).authToken,
          cacheSize: REDIS_ONLY ? 0 : authTokenCache.size,
          redisEnabled: !!REDIS_URL,
          redisOnly: REDIS_ONLY,
        });
        
        if (!(apiClient as any).authToken) {
          let cached: { token: string; timestamp: number } | undefined;
          let cacheKey: string | undefined;
          
          // Strategy 1: Try ChatGPT session ID
          if (chatGptSubject) {
            cached = await getCachedToken(`session:${chatGptSubject}`) || undefined;
            if (cached) {
              cacheKey = `session:${chatGptSubject}`;
              console.log(`[MCP Server] 🔍 Found token via ChatGPT subject`);
            }
          }
          
          // Strategy 1b: Try ChatGPT session ID (if provided)
          if (!cached && chatGptSession) {
            cached = await getCachedToken(`session:${chatGptSession}`) || undefined;
            if (cached) {
              cacheKey = `session:${chatGptSession}`;
              console.log(`[MCP Server] 🔍 Found token via ChatGPT session`);
            }
          }
          
          // Strategy 2: Try to get user ID from widgetState or toolInput
          if (!cached && widgetState) {
            const userId = (widgetState as any)?.userId;
            if (userId) {
              cached = await getCachedToken(`user:${userId}`) || undefined;
              if (cached) {
                cacheKey = `user:${userId}`;
                console.log(`[MCP Server] 🔍 Found token via user ID from widgetState: ${userId.substring(0, 20)}...`);
              }
            }
          }
          
          // Strategy 3: Try to get token directly from widgetState
          if (!cached && widgetState && (widgetState as any)?.authToken) {
            const tokenFromState = (widgetState as any).authToken;
            if (tokenFromState) {
              apiClient.setAuthToken(tokenFromState);
              console.log(`[MCP Server] ✅ Auth token retrieved directly from widgetState`);
              cached = { token: tokenFromState, timestamp: Date.now() }; // Mark as found
            }
          }
          
          // Strategy 4: Try any user:* key if we have multiple (use most recent)
          if (!cached && !REDIS_ONLY) {
            const userKeys = Array.from(authTokenCache.keys()).filter(k => k.startsWith('user:'));
            if (userKeys.length > 0) {
              // Get the most recent token (in-memory)
              let mostRecent: { token: string; timestamp: number } | undefined;
              let mostRecentKey: string | undefined;
              for (const key of userKeys) {
                const entry = authTokenCache.get(key);
                if (entry && (!mostRecent || entry.timestamp > mostRecent.timestamp)) {
                  mostRecent = entry;
                  mostRecentKey = key;
                }
              }
              if (mostRecent) {
                cached = mostRecent;
                cacheKey = mostRecentKey;
                console.log(`[MCP Server] 🔍 Found most recent token via user key (memory): ${mostRecentKey}`);
              }
            }
          }

          // Strategy 5: Try Redis-backed latest user pointer
          if (!cached) {
            const client = await getRedisClient();
            if (client) {
              try {
                const latestRaw = await client.get('latest_user');
                if (latestRaw) {
                  const latest = JSON.parse(latestRaw) as { userId?: string; timestamp?: number };
                  if (latest?.userId) {
                    const latestUserKey = `user:${latest.userId}`;
                    cached = await getCachedToken(latestUserKey) || undefined;
                    if (cached) {
                      cacheKey = latestUserKey;
                      console.log(`[MCP Server] 🔍 Found token via latest_user pointer: ${latestUserKey}`);
                    }
                  }
                }
              } catch (error) {
                console.warn('[Redis] Failed to read latest_user pointer:', error);
              }
            }
          }
          
          // Use the found token if valid
          if (cached) {
            const age = Date.now() - cached.timestamp;
            if (age < TOKEN_CACHE_TTL) {
              apiClient.setAuthToken(cached.token);
              console.log(`[MCP Server] ✅ Auth token retrieved from cache (key: ${cacheKey?.substring(0, 30)}...)`);
            } else {
              // Token expired, remove from cache
              if (cacheKey) await deleteCachedToken(cacheKey);
              console.log(`[MCP Server] ⚠️ Cached token expired (key: ${cacheKey?.substring(0, 30)}...)`);
            }
          } else {
            console.log(`[MCP Server] ⚠️ No token found in cache`);
            console.log(`[MCP Server] 🔍 Available cache keys: ${Array.from(authTokenCache.keys()).slice(0, 5).map(k => k.substring(0, 30) + '...').join(', ') || 'NONE'} (showing first 5)`);
          }
        }
        
        // Clean up expired tokens from cache (run periodically, not on every request)
        if (!REDIS_ONLY && Math.random() < 0.01) { // 1% chance to clean up
          const now = Date.now();
          for (const [key, value] of authTokenCache.entries()) {
            if (now - value.timestamp > TOKEN_CACHE_TTL) {
              await deleteCachedToken(key);
            }
          }
        }
        
        // Helper function to check if user is authenticated
        const isAuthenticated = () => {
          // Check if API client has a token
          const hasToken = !!(apiClient as any).authToken;
          
          // Also check if token would be available from window (browser context)
          // This is a best-effort check - the actual token will be used by API client interceptor
          return hasToken;
        };
        
        // Helper function to return auth required response
        const requireAuth = (toolName: string) => {
          console.log(`[MCP Server] 🔒 Authentication required for ${toolName}`);
          return {
            content: [
              {
                type: 'text',
                text: `To use this feature, please connect your wallet first. The authentication widget will open automatically.`,
              },
            ],
            structuredContent: {
              message: 'Authentication required',
              requiresAuth: true,
              toolName,
            },
            _meta: {
              'openai/outputTemplate': 'ui://widget/auth.html',
              'openai/toolInvocation/invoking': 'Connecting wallet...',
              'openai/toolInvocation/invoked': 'Please connect your wallet',
            },
          };
        };
        
        // Log token status for debugging
        if (!isAuthenticated()) {
          console.warn('[MCP Server] ⚠️ No auth token available for this request.');
        }
        
        switch (name) {
          case 'connect_wallet': {
            // This tool just opens the auth widget - no backend call needed
            return {
              content: [
                {
                  type: 'text',
                  text: 'Please connect your wallet using the widget above.',
                },
              ],
              structuredContent: {
                message: 'Connect your wallet to continue',
                requiresAuth: true,
              },
            };
          }

          case 'send_chat_message': {
            // Chat messages require authentication (need session)
            if (!isAuthenticated()) {
              return requireAuth('send_chat_message');
            }
            
            const { message, sessionId } = args as { message: string; sessionId?: string };
            const result = await apiClient.sendChatMessage(message, sessionId);
            return {
              content: [
                {
                  type: 'text',
                  text: result.reply?.content || result.reply?.explanation || 'Message sent successfully',
                },
              ],
              structuredContent: {
                message: result.reply?.content || result.reply?.explanation,
                sessionId: result.sessionId,
                responseType: result.reply?.responseType || 'TEXT',
                transaction: result.reply?.transaction,
                marketMovers: result.reply?.marketMovers,
              },
              _meta: {
                sessionId: result.sessionId,
                messageId: result.chatMessage?.id,
              },
            };
          }

          case 'get_wallet_balance': {
            // Check authentication - if no wallet address provided and not authenticated, require auth
            const { network, walletAddress, tokenAddress } = args as {
              network: string;
              walletAddress?: string;
              tokenAddress?: string;
            };
            
            // If no wallet address provided, user must be authenticated to get their own balance
            if (!walletAddress && !isAuthenticated()) {
              return requireAuth('get_wallet_balance');
            }
            
            // If wallet address is provided, we can proceed (might be public data)
            // But if backend requires auth, it will fail and we'll handle it
            try {
              const balances = await apiClient.getWalletBalances(network, walletAddress || '', tokenAddress);
              return {
                content: [
                  {
                    type: 'text',
                    text: `Wallet balance retrieved for ${network}`,
                  },
                ],
                structuredContent: {
                  network,
                  walletAddress,
                  balances,
                },
              };
            } catch (error: any) {
              // Handle errors from backend
              console.error('[MCP Server] ❌ Error fetching wallet balance:', error);
              const statusCode = error.response?.status || error.status || 500;
              const errorMessage = error.response?.data?.message || error.response?.data?.error || error.message || 'Unknown error';
              
              // Log detailed error info
              console.log('[MCP Server] Error details:', {
                statusCode,
                errorMessage,
                network,
                walletAddress: walletAddress?.slice(0, 8) + '...' + walletAddress?.slice(-8),
                hasAuthToken: isAuthenticated(),
              });
              
              // Handle 500 errors (backend server errors)
              if (statusCode === 500) {
                const walletDisplay = walletAddress 
                  ? `wallet \`${walletAddress.slice(0, 8)}...${walletAddress.slice(-8)}\``
                  : 'your connected wallet';
                
                const authNote = !isAuthenticated() 
                  ? ' Note: You are not authenticated, which might be contributing to the issue.' 
                  : '';
                
                const errorText = `I'm getting a **500 Internal Server Error** from the ${network} balance endpoint for ${walletDisplay}. The error message is: "${errorMessage}". This is a server-side failure on the backend, not something on your end. The backend may be experiencing issues with ${network} balance lookups right now.${authNote}`;
                
                return {
                  content: [
                    {
                      type: 'text',
                      text: errorText,
                    },
                  ],
                  isError: true,
                };
              }
              
              // Handle 401/403 errors (authentication required)
              if (statusCode === 401 || statusCode === 403) {
                return {
                  content: [
                    {
                      type: 'text',
                      text: `The ${network} balance endpoint requires authentication. Please connect your wallet first.`,
                    },
                  ],
                  structuredContent: {
                    requiresAuth: true,
                    toolName: 'get_wallet_balance',
                  },
                  _meta: {
                    'openai/outputTemplate': 'ui://widget/auth.html',
                  },
                  isError: true,
                };
              }
              
              // Re-throw other errors to be caught by outer handler
              throw error;
            }
          }

          case 'process_transaction': {
            const { prompt, network, sessionId } = args as {
              prompt: string;
              network?: string;
              sessionId?: string;
            };
            
            // ========== LOG PROCESS_TRANSACTION REQUEST ==========
            console.log('\n' + '='.repeat(100));
            console.log('[MCP Server] 💳 PROCESS_TRANSACTION REQUEST');
            console.log('[MCP Server] Prompt:', prompt);
            console.log('[MCP Server] Network:', network || 'not specified');
            console.log('[MCP Server] SessionId:', sessionId || 'will use default');
            console.log('[MCP Server] Is Authenticated:', isAuthenticated());
            console.log('='.repeat(100) + '\n');
            
            console.log('\n' + '='.repeat(80));
            console.log('[MCP Server] 🔍 Processing transaction request:');
            console.log('[MCP Server]   Prompt:', prompt);
            console.log('[MCP Server]   Network:', network || 'not specified');
            console.log('[MCP Server]   SessionId:', sessionId || 'will use default');
            console.log('[MCP Server]   Is Authenticated:', isAuthenticated());
            console.log('='.repeat(80) + '\n');
            
            // Check if this is a buy/sell request (these ALWAYS require authentication)
            const promptLowerForAuth = prompt.toLowerCase();
            const isBuyRequest = promptLowerForAuth.includes('buy') && (promptLowerForAuth.includes('eth') || promptLowerForAuth.includes('crypto') || promptLowerForAuth.includes('$') || promptLowerForAuth.includes('usd'));
            const isSellRequest = promptLowerForAuth.includes('sell') && (promptLowerForAuth.includes('eth') || promptLowerForAuth.includes('crypto'));
            
            console.log('[MCP Server] 🔍 Buy/Sell Detection:');
            console.log('[MCP Server]   Is Buy Request:', isBuyRequest);
            console.log('[MCP Server]   Is Sell Request:', isSellRequest);
            console.log('[MCP Server]   Prompt Lower:', promptLowerForAuth);
            
            // CRITICAL: Always call backend first to extract intent and parameters
            // The backend's extraction is more accurate than prompt-based detection
            // We'll handle authentication after we get the backend response
            console.log('[MCP Server] 📤 Calling backend to extract intent and parameters...');
            console.log('[MCP Server]   Note: Backend will extract values even if user is not authenticated');
            
            let result;
            try {
              result = await apiClient.processTransaction(prompt, network, sessionId);
            } catch (error: any) {
              // If backend call fails, log the error but continue with prompt-based extraction
              console.log('[MCP Server] ⚠️ Backend call failed:', error.message);
              console.log('[MCP Server]   Status:', error.response?.status || 'N/A');
              console.log('[MCP Server]   Will use prompt-based extraction as fallback');
              
              // If backend call fails due to auth AND it's a buy/sell request, show auth widget
              if (error.response?.status === 401 || error.response?.status === 403) {
                console.log('[MCP Server] ⚠️ Backend returned 401/403 - authentication required');
                if (isBuyRequest || isSellRequest) {
                  // Still show auth widget, but we'll extract params from prompt below
                  console.log('[MCP Server]   Will extract params from prompt and show auth widget');
                } else {
                  return requireAuth('process_transaction');
                }
              }
              
              // Create a mock result object so we can continue with prompt-based extraction
              // This allows us to still build transakParams even if backend fails
              result = {
                reply: {
                  content: 'Backend extraction unavailable, using prompt-based extraction',
                  explanation: 'Backend call failed, but we can still extract from your prompt',
                },
                sessionId: sessionId || 'default',
              };
            }
            
            // Log the result from backend
            console.log('\n' + '='.repeat(80));
            console.log('[MCP Server] 📥 Backend response received:');
            console.log('[MCP Server]   Full Result:', JSON.stringify(result, null, 2));
            console.log('[MCP Server]   Reply exists:', !!result.reply);
            if (result.reply) {
              console.log('[MCP Server]   Reply Type:', result.reply.responseType || 'N/A');
              console.log('[MCP Server]   Reply Content:', result.reply.content?.substring(0, 200) || 'N/A');
              console.log('[MCP Server]   Reply Explanation:', result.reply.explanation?.substring(0, 200) || 'N/A');
              console.log('[MCP Server]   Has Transaction:', !!result.reply.transaction);
              console.log('[MCP Server]   Has TransakParams:', !!(result.reply as any)?.transakParams);
              console.log('[MCP Server]   ═══ FULL METADATA ═══');
              console.log('[MCP Server]   Metadata:', JSON.stringify((result.reply as any)?.metadata || {}, null, 2));
              console.log('[MCP Server]   ═══ CHECKING FOR EXTRACTED VALUES ═══');
              const meta = (result.reply as any)?.metadata || {};
              console.log('[MCP Server]     metadata.action:', meta.action);
              console.log('[MCP Server]     metadata.token:', meta.token);
              console.log('[MCP Server]     metadata.amount:', meta.amount);
              console.log('[MCP Server]     metadata.network:', meta.network);
              console.log('[MCP Server]     metadata.fiatCurrency:', meta.fiatCurrency);
              console.log('[MCP Server]     metadata.transactionIntent:', meta.transactionIntent);
              console.log('[MCP Server]     metadata.extractionResult:', meta.extractionResult ? 'EXISTS' : 'NOT FOUND');
              console.log('[MCP Server]     metadata.extracted:', (meta as any).extracted ? 'EXISTS' : 'NOT FOUND');
              if (meta.extractionResult) {
                console.log('[MCP Server]     extractionResult details:', JSON.stringify(meta.extractionResult, null, 2));
              }
            }
            console.log('='.repeat(80) + '\n');
            
            // Check if this is a TRANSAK response (buy/sell)
            // Backend can return TRANSAK in multiple formats:
            // 1. responseType === 'TRANSAK' with transakParams
            // 2. metadata.action === 'open_buy_modal' (for BUY requests)
            // 3. metadata.transactionIntent === 'BUY' or 'SELL'
            const reply = result.reply || {} as any;
            const metadata = (reply as any).metadata || {};
            
            // Check if the prompt itself contains buy/sell keywords (PRIORITY DETECTION)
            // This should take precedence because if user says "buy", they want Transak, not a transaction
            // Make detection more aggressive - if user says "buy" or "sell", assume it's a Transak request
            const promptLower = prompt.toLowerCase();
            
            // More lenient buy detection - if "buy" appears, check for crypto-related context
            // This catches: "buy $30 of eth", "buy crypto", "buy eth", "i wanna buy", etc.
            const hasBuyKeyword = promptLower.includes('buy') || promptLower.includes('purchase') || promptLower.includes('get some');
            const hasBuyContext = 
              promptLower.includes('eth') || 
              promptLower.includes('btc') ||
              promptLower.includes('crypto') || 
              promptLower.includes('token') ||
              promptLower.includes('coin') ||
              promptLower.includes('$') ||
              promptLower.includes('usd') ||
              /\$\d+/.test(promptLower) || // Matches "$40", "$100", etc.
              /\d+\s*(usd|dollar)/i.test(promptLower) || // Matches "30 usd", "100 dollars"
              promptLower.includes('fiat') ||
              promptLower.includes('with card') ||
              promptLower.includes('with credit');
            
            const isBuyPrompt = hasBuyKeyword && (hasBuyContext || promptLower.includes('base') || promptLower.includes('network'));
            
            // More lenient sell detection
            const hasSellKeyword = promptLower.includes('sell') || promptLower.includes('cash out') || promptLower.includes('convert to fiat');
            const hasSellContext = 
              promptLower.includes('eth') || 
              promptLower.includes('btc') ||
              promptLower.includes('crypto') ||
              promptLower.includes('token') ||
              promptLower.includes('coin');
            
            const isSellPrompt = hasSellKeyword && hasSellContext;
            
            // ========== LOG DETAILED RESPONSE ANALYSIS ==========
            console.log('\n' + '='.repeat(100));
            console.log('[MCP Server] 🔍 DETAILED RESPONSE ANALYSIS');
            console.log('[MCP Server] Prompt:', prompt);
            console.log('[MCP Server] Prompt Lower:', promptLower);
            console.log('[MCP Server] Has Reply:', !!reply);
            console.log('[MCP Server] Reply.responseType:', reply.responseType || 'N/A');
            console.log('[MCP Server] Reply.hasTransakParams:', !!(reply as any)?.transakParams);
            console.log('[MCP Server] Metadata.action:', metadata.action || 'N/A');
            console.log('[MCP Server] Metadata.transactionIntent:', metadata.transactionIntent || 'N/A');
            console.log('[MCP Server] Metadata.hasTransactionData:', !!metadata.transactionData);
            console.log('[MCP Server] Reply.hasTransaction:', !!reply.transaction);
            console.log('[MCP Server] ═══ PROMPT DETECTION BREAKDOWN ═══');
            console.log('[MCP Server]   Has Buy Keyword:', hasBuyKeyword);
            console.log('[MCP Server]   Has Buy Context:', hasBuyContext);
            console.log('[MCP Server]   Is Buy Prompt:', isBuyPrompt);
            console.log('[MCP Server]   Has Sell Keyword:', hasSellKeyword);
            console.log('[MCP Server]   Has Sell Context:', hasSellContext);
            console.log('[MCP Server]   Is Sell Prompt:', isSellPrompt);
            console.log('[MCP Server] Full Reply Object:', JSON.stringify(reply, null, 2));
            console.log('[MCP Server] Full Metadata Object:', JSON.stringify(metadata, null, 2));
            console.log('='.repeat(100) + '\n');
            
            // PRIORITY: If prompt clearly indicates buy/sell, use Transak widget regardless of backend response
            // This ensures user intent is respected even if backend returns unexpected format
            const isTransakResponse = 
              // Priority 1: Prompt-based detection (user intent is clear)
              isBuyPrompt ||
              isSellPrompt ||
              // Priority 2: Backend response indicators
              reply.responseType === 'TRANSAK' || 
              (reply as any)?.transakParams !== undefined ||
              metadata.action === 'open_buy_modal' ||
              metadata.transactionIntent === 'BUY' ||
              metadata.transactionIntent === 'SELL';
            
            // ========== LOG WIDGET DECISION ==========
            console.log('\n' + '='.repeat(100));
            console.log('[MCP Server] 🎯 WIDGET TYPE DECISION');
            console.log('[MCP Server] Is Transak Response:', isTransakResponse);
            console.log('[MCP Server] ═══ DECISION BREAKDOWN ═══');
            console.log('[MCP Server]   Priority 1 - Prompt Detection:');
            console.log('[MCP Server]     - isBuyPrompt:', isBuyPrompt, isBuyPrompt ? '✅' : '❌');
            console.log('[MCP Server]     - isSellPrompt:', isSellPrompt, isSellPrompt ? '✅' : '❌');
            console.log('[MCP Server]   Priority 2 - Backend Response:');
            console.log('[MCP Server]     - reply.responseType === TRANSAK:', reply.responseType === 'TRANSAK', reply.responseType === 'TRANSAK' ? '✅' : '❌');
            console.log('[MCP Server]     - has transakParams:', !!(reply as any)?.transakParams, !!(reply as any)?.transakParams ? '✅' : '❌');
            console.log('[MCP Server]     - metadata.action === open_buy_modal:', metadata.action === 'open_buy_modal', metadata.action === 'open_buy_modal' ? '✅' : '❌');
            console.log('[MCP Server]     - metadata.transactionIntent === BUY:', metadata.transactionIntent === 'BUY', metadata.transactionIntent === 'BUY' ? '✅' : '❌');
            console.log('[MCP Server]     - metadata.transactionIntent === SELL:', metadata.transactionIntent === 'SELL', metadata.transactionIntent === 'SELL' ? '✅' : '❌');
            console.log('[MCP Server] Decision Reason:', 
              isBuyPrompt ? '✅ BUY PROMPT DETECTED (priority - user said "buy")' :
              isSellPrompt ? '✅ SELL PROMPT DETECTED (priority - user said "sell")' :
              reply.responseType === 'TRANSAK' ? 'responseType === TRANSAK' :
              (reply as any)?.transakParams ? 'has transakParams' :
              metadata.action === 'open_buy_modal' ? 'metadata.action === open_buy_modal' :
              metadata.transactionIntent === 'BUY' ? 'metadata.transactionIntent === BUY' :
              metadata.transactionIntent === 'SELL' ? 'metadata.transactionIntent === SELL' :
              '❌ NOT TRANSAK - using transaction widget'
            );
            console.log('[MCP Server] Selected Widget:', isTransakResponse ? 'ui://widget/transak.html' : 'ui://widget/transaction.html');
            console.log('[MCP Server] ⚠️  If wrong widget selected, check prompt detection and backend response format above');
            console.log('='.repeat(100) + '\n');
            
            if (isTransakResponse) {
              // Build transakParams from various possible formats
              // PRIORITY: Always use backend-extracted values when available
              let transakParams: any = {};
              
              // Format 1: Direct transakParams from backend (highest priority - backend already formatted it)
              if ((reply as any)?.transakParams) {
                console.log('[MCP Server] ✅ Using direct transakParams from backend');
                transakParams = (reply as any).transakParams;
              }
              // Format 2: From metadata.open_buy_modal (BUY requests) - Backend extracted values
              else if (metadata.action === 'open_buy_modal') {
                console.log('[MCP Server] 🔍 Building transakParams from metadata.open_buy_modal');
                console.log('[MCP Server]   Full metadata object:', JSON.stringify(metadata, null, 2));
                console.log('[MCP Server]   Metadata values:', {
                  token: metadata.token,
                  amount: metadata.amount,
                  network: metadata.network,
                  fiatCurrency: metadata.fiatCurrency,
                });
                
                // CRITICAL: Use backend-extracted values, not defaults
                // The backend has already extracted these from the prompt, so trust them
                transakParams = {
                  walletAddress: null, // Will be resolved in widget
                  defaultCryptoCurrency: metadata.token || 'ETH',
                  defaultFiatAmount: metadata.amount || '100', // Backend extracted: "40" not "100"
                  defaultFiatCurrency: metadata.fiatCurrency || 'USD',
                  isBuy: true,
                  network: metadata.network?.toLowerCase() || 'ethereum', // Backend extracted: "base" not "ethereum"
                };
                
                console.log('[MCP Server] ✅ Built transakParams from metadata (using backend-extracted values):', transakParams);
              }
              // Format 2b: Check if extraction result is in metadata.extractionResult or metadata.extracted
              else if (metadata.extractionResult || (metadata as any).extracted) {
                const extraction = metadata.extractionResult || (metadata as any).extracted;
                console.log('[MCP Server] 🔍 Found extraction result in metadata:', JSON.stringify(extraction, null, 2));
                
                transakParams = {
                  walletAddress: null,
                  defaultCryptoCurrency: extraction.token || 'ETH',
                  defaultFiatAmount: extraction.amount || extraction.fiatAmount || '100',
                  defaultFiatCurrency: extraction.fiatCurrency || 'USD',
                  isBuy: extraction.intent === 'buy' || extraction.intent === 'BUY',
                  network: extraction.network?.toLowerCase() || 'ethereum',
                };
                
                console.log('[MCP Server] ✅ Built transakParams from extraction result:', transakParams);
              }
              // Format 3: From transactionData (if backend wraps it - used for SELL)
              else if (metadata.transactionData) {
                const txData = metadata.transactionData;
                if (txData.transakParams) {
                  // Direct transakParams from transactionData (SELL format)
                  transakParams = txData.transakParams;
                } else if (txData.responseType === 'TRANSAK') {
                  // Build from transactionData structure (SELL format)
                  transakParams = {
                    walletAddress: txData.params?.from || null,
                    defaultCryptoCurrency: txData.params?.token || 'ETH',
                    defaultFiatAmount: txData.params?.amount || '100',
                    defaultFiatCurrency: txData.params?.data?.fiatCurrency || 'USD',
                    isBuy: metadata.transactionIntent === 'BUY' || txData.params?.intent === 'BUY',
                    network: txData.params?.network?.toLowerCase() || 'ethereum',
                  };
                }
              }
              // Format 4: Fallback - Extract from prompt when backend doesn't provide params
              // This happens when backend returns a generic response but user clearly wants buy/sell
              else if (isBuyPrompt || isSellPrompt) {
                console.log('[MCP Server] 🔍 Building transakParams from prompt (backend did not provide)');
                console.log('[MCP Server]   Original prompt:', prompt);
                
                // Extract amount from prompt (look for $40, $100, etc. or just numbers)
                const amountMatch = prompt.match(/\$?(\d+(?:\.\d+)?)/);
                const amount = amountMatch ? amountMatch[1] : '100';
                console.log('[MCP Server]   Amount extraction:', {
                  regex: '/\\$?(\\d+(?:\\.\\d+)?)/',
                  match: amountMatch,
                  extracted: amount,
                });
                
                // Extract token from prompt (ETH, BTC, SOL, etc.)
                const tokenMatch = prompt.match(/\b(eth|btc|sol|usdc|usdt|matic|arb|op|base)\b/i);
                const token = tokenMatch ? tokenMatch[1].toUpperCase() : 'ETH';
                console.log('[MCP Server]   Token extraction:', {
                  regex: '/\\b(eth|btc|sol|usdc|usdt|matic|arb|op|base)\\b/i',
                  match: tokenMatch,
                  extracted: token,
                });
                
                // Extract network from prompt or use provided network
                // Note: "base" can be both a token and a network, so check context
                const networkMatch = prompt.match(/\b(ethereum|polygon|arbitrum|optimism|base|solana)\b/i);
                let detectedNetwork = networkMatch ? networkMatch[1].toLowerCase() : (network?.toLowerCase() || 'ethereum');
                
                // Special handling: if prompt says "on base" or "base network", it's the Base network
                if (prompt.toLowerCase().includes('on base') || prompt.toLowerCase().includes('base network')) {
                  detectedNetwork = 'base';
                } else if (networkMatch && networkMatch[1].toLowerCase() === 'base') {
                  // If "base" appears and context suggests network (e.g., "on base", "base chain")
                  detectedNetwork = 'base';
                }
                
                console.log('[MCP Server]   Network extraction:', {
                  regex: '/\\b(ethereum|polygon|arbitrum|optimism|base|solana)\\b/i',
                  match: networkMatch,
                  providedNetwork: network?.toLowerCase(),
                  detected: detectedNetwork,
                });
                
                transakParams = {
                  walletAddress: null, // Will be resolved in widget
                  defaultCryptoCurrency: token,
                  defaultFiatAmount: amount,
                  defaultFiatCurrency: 'USD',
                  isBuy: isBuyPrompt, // Use prompt-based detection (true for buy, false for sell)
                  network: detectedNetwork,
                };
                
                console.log('[MCP Server] 📝 Extracted from prompt:', {
                  amount,
                  token,
                  network: detectedNetwork,
                  isBuy: isBuyPrompt,
                  fullParams: transakParams,
                });
              }
              
              // Ensure we have at least basic params
              if (!transakParams.defaultCryptoCurrency) {
                transakParams.defaultCryptoCurrency = 'ETH';
              }
              
              // Set isBuy flag correctly - check multiple sources (PRIORITY: prompt detection)
              if (transakParams.isBuy === undefined) {
                // Priority 1: Prompt-based detection (most reliable for user intent)
                if (isBuyPrompt) {
                  transakParams.isBuy = true;
                } else if (isSellPrompt) {
                  transakParams.isBuy = false;
                }
                // Priority 2: Check metadata (from backend)
                else if (metadata.transactionIntent === 'BUY') {
                  transakParams.isBuy = true;
                } else if (metadata.transactionIntent === 'SELL') {
                  transakParams.isBuy = false;
                } else if (metadata.action === 'open_buy_modal') {
                  transakParams.isBuy = true;
                } else {
                  // Default to BUY if we can't determine (safer default for user experience)
                  console.warn('[MCP Server] ⚠️ Could not determine isBuy, defaulting to true (BUY)');
                  transakParams.isBuy = true;
                }
              }
              
              // Log for debugging
              console.log('[MCP Server] Transak params built:', {
                isBuy: transakParams.isBuy,
                transactionIntent: metadata.transactionIntent,
                hasTransakParams: !!(reply as any)?.transakParams,
                hasTransactionData: !!metadata.transactionData,
              });
              
              // ========== DETAILED TRANSAK PARAMS LOGGING ==========
              console.log('\n' + '='.repeat(100));
              console.log('[MCP Server] 📋 COMPLETE TRANSAK PARAMS OBJECT:');
              console.log(JSON.stringify(transakParams, null, 2));
              console.log('[MCP Server] ═══ PARAM BREAKDOWN ═══');
              console.log('[MCP Server]   walletAddress:', transakParams.walletAddress || 'null (will be resolved in widget)');
              console.log('[MCP Server]   defaultCryptoCurrency:', transakParams.defaultCryptoCurrency || 'N/A');
              console.log('[MCP Server]   defaultFiatAmount:', transakParams.defaultFiatAmount || 'N/A');
              console.log('[MCP Server]   defaultFiatCurrency:', transakParams.defaultFiatCurrency || 'N/A');
              console.log('[MCP Server]   defaultCryptoAmount:', transakParams.defaultCryptoAmount || 'N/A');
              console.log('[MCP Server]   isBuy:', transakParams.isBuy);
              console.log('[MCP Server]   network:', transakParams.network || 'N/A');
              console.log('[MCP Server] ═══ SOURCE TRACING ═══');
              console.log('[MCP Server]   Prompt:', prompt);
              console.log('[MCP Server]   Extracted from prompt:', {
                amount: prompt.match(/\$?(\d+(?:\.\d+)?)/)?.[1] || 'not found',
                token: prompt.match(/\b(eth|btc|sol|usdc|usdt|matic|arb|op|base)\b/i)?.[1]?.toUpperCase() || 'not found',
                network: prompt.match(/\b(ethereum|polygon|arbitrum|optimism|base|solana)\b/i)?.[1]?.toLowerCase() || 'not found',
              });
              console.log('[MCP Server]   Backend provided transakParams:', !!(reply as any)?.transakParams);
              console.log('[MCP Server]   Built from metadata:', metadata.action === 'open_buy_modal' || !!metadata.transactionData);
              console.log('[MCP Server]   Built from prompt fallback:', isBuyPrompt || isSellPrompt);
              console.log('='.repeat(100) + '\n');
              
              console.log('[MCP Server] ✅ Detected TRANSAK response, opening Transak widget with params:', transakParams);
              console.log('[MCP Server] 🎯 FORCING TRANSAK WIDGET: ui://widget/transak.html');
              
              // Return response with explicit Transak widget selection
              // The _meta.outputTemplate is the key that tells ChatGPT which widget to load
              const response = {
                content: [
                  {
                    type: 'text',
                    text: reply.explanation || reply.content || 
                          `Opening ${transakParams.isBuy ? 'buy' : 'sell'} interface...`,
                  },
                ],
                structuredContent: {
                  transakParams: {
                    ...transakParams,
                    // Ensure walletAddress is set (will be resolved in widget)
                  },
                  responseType: 'TRANSAK',
                  explanation: reply.explanation || reply.content,
                },
                toolOutput: {
                  transakParams: {
                    ...transakParams,
                  },
                  responseType: 'TRANSAK',
                  explanation: reply.explanation || reply.content,
                },
                _meta: {
                  // CRITICAL: This tells ChatGPT to load the Transak widget, not the transaction widget
                  'openai/outputTemplate': 'ui://widget/transak.html',
                  sessionId: result.sessionId,
                  messageId: result.chatMessage?.id,
                },
              };
              
              // Log the complete response being returned
              console.log('\n' + '='.repeat(100));
              console.log('[MCP Server] 📤 RETURNING RESPONSE TO CHATGPT:');
              console.log('[MCP Server]   outputTemplate:', response._meta['openai/outputTemplate']);
              console.log('[MCP Server]   structuredContent.transakParams:', JSON.stringify(response.structuredContent.transakParams, null, 2));
              console.log('[MCP Server]   toolOutput.transakParams:', JSON.stringify(response.toolOutput.transakParams, null, 2));
              console.log('[MCP Server]   Full Response (truncated):', JSON.stringify({
                ...response,
                content: response.content.map(c => ({ ...c, text: c.text?.substring(0, 100) + '...' })),
              }, null, 2));
              console.log('='.repeat(100) + '\n');
              
              return response;
            }
            
            // Regular transaction response (NOT a buy/sell - use transaction widget)
            console.log('[MCP Server] ⚠️ Not a TRANSAK response, using transaction widget');
            return {
              content: [
                {
                  type: 'text',
                  text: result.reply?.explanation || result.reply?.content || 'Transaction processed',
                },
              ],
              structuredContent: {
                transaction: result.reply?.transaction,
                responseType: result.reply?.responseType || 'TRANSACTION',
                explanation: result.reply?.explanation || result.reply?.content,
                receiveData: result.reply?.receiveData,
              },
              toolOutput: {
                transaction: result.reply?.transaction,
                responseType: result.reply?.responseType || 'TRANSACTION',
                explanation: result.reply?.explanation || result.reply?.content,
                receiveData: result.reply?.receiveData,
              },
              _meta: {
                'openai/outputTemplate': 'ui://widget/transaction.html',
                sessionId: result.sessionId,
                messageId: result.chatMessage?.id,
              },
            };
          }

          case 'get_market_data': {
            const { type } = args as { type: 'trending' | 'gainers' | 'losers' };
            const marketData = await apiClient.getMarketData(type);
            return {
              content: [
                {
                  type: 'text',
                  text: `Market data retrieved: ${type}`,
                },
              ],
              structuredContent: {
                type,
                marketMovers: marketData,
              },
            };
          }

          case 'get_portfolio_summary': {
            const { walletAddress } = args as { walletAddress: string };
            const portfolio = await apiClient.getPortfolioSummary(walletAddress);
            return {
              content: [
                {
                  type: 'text',
                  text: 'Portfolio summary retrieved',
                },
              ],
              structuredContent: {
                portfolio,
                walletAddress,
              },
            };
          }

          case 'get_portfolio_overview': {
            // Portfolio requires authentication (to get user's wallets)
            if (!isAuthenticated()) {
              return requireAuth('get_portfolio_overview');
            }
            
            try {
              const { evmWalletAddress, solanaWalletAddress } = args as {
                evmWalletAddress?: string;
                solanaWalletAddress?: string;
              };
              
              // Build wallet addresses object
              const walletAddresses: { evm?: string; solana?: string } = {};
              if (evmWalletAddress) walletAddresses.evm = evmWalletAddress;
              if (solanaWalletAddress) walletAddresses.solana = solanaWalletAddress;
              
              // If no addresses provided, try to get from user's connected wallets
              // ChatGPT should be able to extract these from the user's wallet connection
              if (!walletAddresses.evm && !walletAddresses.solana) {
                // Log that we need wallet addresses
                console.log('[MCP] get_portfolio_overview called without wallet addresses');
              }
              
              const overview = await apiClient.getPortfolioOverview(
                Object.keys(walletAddresses).length > 0 ? walletAddresses : undefined
              );
              
              const totalValue = typeof overview.totalValue === 'number' 
                ? overview.totalValue 
                : parseFloat(overview.totalValue || '0');
              
              return {
                content: [
                  {
                    type: 'text',
                    text: totalValue > 0 
                      ? `Portfolio overview: Total value $${totalValue.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} across ${overview.networks?.length || 0} network(s) with ${overview.tokens?.length || 0} token(s)`
                      : `Portfolio overview: No balances found across ${overview.networks?.length || 0} network(s). Your wallets may be empty or the addresses may not have any tokens on the checked networks.`,
                  },
                ],
                structuredContent: {
                  overview,
                  portfolio: overview, // For widget compatibility - ensure this matches widget expectations
                },
              };
            } catch (error: any) {
              return {
                content: [
                  {
                    type: 'text',
                    text: `Error: ${error.message || 'Failed to fetch portfolio overview. Please ensure your wallet is connected. You can also use the get_wallet_balance tool for a specific network.'}`,
                  },
                ],
                isError: true,
              };
            }
          }

          case 'get_strategies': {
            const { status } = args as { status?: string };
            const strategies = await apiClient.getStrategies(status);
            return {
              content: [
                {
                  type: 'text',
                  text: `Found ${strategies.length} strategies`,
                },
              ],
              structuredContent: {
                strategies,
              },
            };
          }

          case 'create_strategy': {
            const strategyData = args as { name: string; description?: string; steps: any[] };
            const strategy = await apiClient.createStrategy(strategyData);
            return {
              content: [
                {
                  type: 'text',
                  text: `Strategy "${strategy.name}" created successfully`,
                },
              ],
              structuredContent: {
                strategy,
              },
            };
          }

          case 'start_strategy': {
            const { strategyId } = args as { strategyId: string };
            const result = await apiClient.startStrategy(strategyId);
            return {
              content: [
                {
                  type: 'text',
                  text: 'Strategy started successfully',
                },
              ],
              structuredContent: {
                result,
              },
            };
          }

          case 'stop_strategy': {
            const { strategyId } = args as { strategyId: string };
            const result = await apiClient.stopStrategy(strategyId);
            return {
              content: [
                {
                  type: 'text',
                  text: 'Strategy stopped successfully',
                },
              ],
              structuredContent: {
                result,
              },
            };
          }

          case 'get_strategy_templates': {
            const templates = await apiClient.getStrategyTemplates();
            return {
              content: [
                {
                  type: 'text',
                  text: `Found ${templates.length} strategy templates`,
                },
              ],
              structuredContent: {
                templates,
              },
            };
          }

          case 'get_notifications': {
            const { page, limit, status } = args as { page?: number; limit?: number; status?: string };
            const notifications = await apiClient.getNotifications(page, limit, status);
            return {
              content: [
                {
                  type: 'text',
                  text: `Found ${notifications.notifications?.length || 0} notifications`,
                },
              ],
              structuredContent: {
                notifications,
              },
            };
          }

          case 'add_price_alert': {
            const alertData = args as { symbol: string; targetPrice: number; type: string; message?: string };
            await apiClient.addPriceAlert(alertData);
            return {
              content: [
                {
                  type: 'text',
                  text: `Price alert added for ${alertData.symbol} at $${alertData.targetPrice}`,
                },
              ],
              structuredContent: {
                success: true,
                alert: alertData,
              },
            };
          }

          case 'get_contacts': {
            const contacts = await apiClient.getContacts();
            return {
              content: [
                {
                  type: 'text',
                  text: `Found ${contacts.length} contacts`,
                },
              ],
              structuredContent: {
                contacts,
              },
            };
          }

          case 'add_contact': {
            const contactData = args as { name: string; address: string; network: string };
            const contact = await apiClient.addContact(contactData);
            return {
              content: [
                {
                  type: 'text',
                  text: `Contact "${contactData.name}" added successfully`,
                },
              ],
              structuredContent: {
                contact,
              },
            };
          }

          case 'resolve_ens': {
            const { domain } = args as { domain: string };
            const address = await apiClient.resolveENS(domain);
            return {
              content: [
                {
                  type: 'text',
                  text: address ? `${domain} resolves to ${address}` : `Could not resolve ${domain}`,
                },
              ],
              structuredContent: {
                domain,
                address,
              },
            };
          }

          case 'reverse_resolve_ens': {
            const { address } = args as { address: string };
            const name = await apiClient.reverseResolveENS(address);
            return {
              content: [
                {
                  type: 'text',
                  text: name ? `${address} is ${name}` : `No ENS name found for ${address}`,
                },
              ],
              structuredContent: {
                address,
                name,
              },
            };
          }

          case 'get_requests': {
            const { type } = args as { type?: 'sent' | 'received' | 'all' };
            const requests = await apiClient.getRequests(type);
            return {
              content: [
                {
                  type: 'text',
                  text: `Found ${requests.length} requests`,
                },
              ],
              structuredContent: {
                requests,
              },
            };
          }

          case 'get_wallets': {
            const wallets = await apiClient.getWallets();
            return {
              content: [
                {
                  type: 'text',
                  text: `Found ${wallets.length} wallets`,
                },
              ],
              structuredContent: {
                wallets,
              },
            };
          }

          default:
            throw new Error(`Unknown tool: ${name}`);
        }
      } catch (error: any) {
        console.error(`Error calling tool ${name}:`, error);
        return {
          content: [
            {
              type: 'text',
              text: `Error: ${error.message || 'Unknown error'}`,
            },
          ],
          isError: true,
        };
      }
    }
  );

  return server;
}

// Note: We'll create a new server instance for each request in stateless mode

// HTTP server setup
const httpServer = createServer(async (req, res) => {
  if (!req.url) {
    res.writeHead(400).end('Missing URL');
    return;
  }

  const url = new URL(req.url, `http://${req.headers.host ?? 'localhost'}`);

  // Skip ngrok browser warning (add to all responses)
  // Also check if request has the header (browsers can't add this automatically)
  const skipWarning = req.headers['ngrok-skip-browser-warning'] || 'true';
  res.setHeader('ngrok-skip-browser-warning', skipWarning);

  // CORS preflight
  if (req.method === 'OPTIONS' && url.pathname === MCP_PATH) {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
      'Access-Control-Allow-Headers': 'content-type, mcp-session-id, authorization',
      'Access-Control-Expose-Headers': 'Mcp-Session-Id',
      'ngrok-skip-browser-warning': 'true',
    });
    res.end();
    return;
  }

  // Health check
  if (req.method === 'GET' && url.pathname === '/') {
    res.writeHead(200, { 
      'content-type': 'text/plain',
      'ngrok-skip-browser-warning': 'true',
    }).end('Bloqz MCP server');
    return;
  }

  // Handle auth token registration endpoint (for widgets to register their tokens)
  // This MUST be handled BEFORE asset serving and MCP endpoint to avoid conflicts
  if (url.pathname === '/api/auth-token') {
    // Handle CORS preflight (OPTIONS request)
    if (req.method === 'OPTIONS') {
      console.log('[MCP Server] 🔍 CORS preflight for /api/auth-token');
      res.writeHead(200, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        'Access-Control-Max-Age': '86400', // 24 hours
        'content-type': 'text/plain',
        'ngrok-skip-browser-warning': 'true',
      });
      res.end();
      return;
    }
    
    // Handle POST request
    if (req.method === 'POST') {
      console.log('[MCP Server] 📥 POST /api/auth-token - receiving token registration');
      let body = '';
      req.on('data', (chunk) => {
        body += chunk.toString();
      });
      req.on('end', async () => {
        try {
          const data = JSON.parse(body);
          const { token, sessionId, userId, chatGptSessionId } = data;
          
          console.log('[MCP Server] 📥 Token registration data:', {
            hasToken: !!token,
            userId: userId?.substring(0, 20) + '...' || 'N/A',
            chatGptSessionId: chatGptSessionId?.substring(0, 20) + '...' || 'N/A',
            sessionId: sessionId?.substring(0, 20) + '...' || 'N/A',
          });
          
          if (!token) {
            res.writeHead(400, {
              'content-type': 'application/json',
              'Access-Control-Allow-Origin': '*',
              'Access-Control-Allow-Methods': 'POST, OPTIONS',
              'Access-Control-Allow-Headers': 'Content-Type, Authorization',
              'ngrok-skip-browser-warning': 'true',
            }).end(JSON.stringify({ error: 'Token is required' }));
            return;
          }
          
          // Store token with multiple keys for flexible lookup:
          // 1. Primary key: userId (most reliable, from backend)
          // 2. Secondary key: chatGptSessionId (if provided)
          // 3. Fallback: sessionId or generated temp key
          const tokenData: AuthTokenCacheEntry = {
            token,
            timestamp: Date.now(),
            userId,
            chatGptSessionId,
          };
          
          // Store with user ID as primary key
          if (userId) {
            await setCachedToken(`user:${userId}`, tokenData);
            console.log(`[MCP Server] ✅ Auth token registered for user: ${userId.substring(0, 20)}...`);
          }
          
          // Also store with ChatGPT session ID if provided
          if (chatGptSessionId) {
            await setCachedToken(`session:${chatGptSessionId}`, tokenData);
            console.log(`[MCP Server] ✅ Auth token also registered for ChatGPT session: ${chatGptSessionId.substring(0, 20)}...`);
          }
          
          // Fallback: use sessionId or generate temp key
          const fallbackKey = sessionId || `temp_${Date.now()}_${Math.random()}`;
          if (!userId && !chatGptSessionId) {
            await setCachedToken(fallbackKey, tokenData);
            console.log(`[MCP Server] ✅ Auth token registered with fallback key: ${fallbackKey.substring(0, 20)}...`);
          }
          
          res.writeHead(200, {
            'content-type': 'application/json',
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Methods': 'POST, OPTIONS',
            'Access-Control-Allow-Headers': 'Content-Type, Authorization',
            'ngrok-skip-browser-warning': 'true',
          }).end(JSON.stringify({ success: true, sessionId: userId || chatGptSessionId || fallbackKey }));
        } catch (error: any) {
          console.error('[MCP Server] ❌ Error registering auth token:', error);
          res.writeHead(500, {
            'content-type': 'application/json',
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Methods': 'POST, OPTIONS',
            'Access-Control-Allow-Headers': 'Content-Type, Authorization',
            'ngrok-skip-browser-warning': 'true',
          }).end(JSON.stringify({ error: error.message }));
        }
      });
      return;
    }
    
    // Method not allowed
    res.writeHead(405, {
      'content-type': 'application/json',
      'Access-Control-Allow-Origin': '*',
      'Allow': 'POST, OPTIONS',
      'ngrok-skip-browser-warning': 'true',
    }).end(JSON.stringify({ error: 'Method not allowed' }));
    return;
  }

  // Serve static assets under /assets/* and /chunks/*
  const WIDGET_ASSETS_DIR = process.env.WIDGET_ASSETS_DIR || resolve(process.cwd(), 'assets');

  function tryServeWidgetAsset(pathname: string, res: any): boolean {
    const assetsDir = resolve(WIDGET_ASSETS_DIR);

    let rel = pathname;

    if (rel.startsWith('/assets/')) {
      // IMPORTANT: assetsDir already points at ".../assets"
      // so drop the leading "/assets/"
      rel = pathname.slice('/assets/'.length);
    } else if (rel.startsWith('/chunks/')) {
      rel = pathname.slice(1); // "chunks/..."
    } else {
      return false;
    }

    const filePath = resolve(assetsDir, rel);

    if (!filePath.startsWith(assetsDir)) {
      res.writeHead(403).end('Forbidden');
      return true;
    }

    if (!existsSync(filePath)) {
      console.error('[Server] Missing asset:', pathname, '->', filePath);
      return false;
    }

    const buf = readFileSync(filePath);
    const ext = extname(filePath).slice(1).toLowerCase();
    const mimeTypes: Record<string, string> = {
      js: 'application/javascript',
      mjs: 'application/javascript',
      css: 'text/css',
      map: 'application/json',
      json: 'application/json',
      svg: 'image/svg+xml',
      png: 'image/png',
      jpg: 'image/jpeg',
      jpeg: 'image/jpeg',
      webp: 'image/webp',
      gif: 'image/gif',
      woff: 'font/woff',
      woff2: 'font/woff2',
      ttf: 'font/ttf',
    };

    const contentType = mimeTypes[ext] || 'application/octet-stream';
    
    // Log for debugging
    console.log(`[Server] Serving asset: ${pathname} -> ${filePath} (${buf.length} bytes, ${contentType})`);

    res.writeHead(200, {
      'content-type': contentType,
      'access-control-allow-origin': '*',
      'cache-control': 'no-store',
      'ngrok-skip-browser-warning': 'true',
      'X-Content-Type-Options': 'nosniff', // Prevent MIME type sniffing
    });
    res.end(buf);
    return true;
  }

  if (req.method === 'GET') {
    const p = url.pathname;

    // Logs endpoint - view recent server logs in browser
    if (p === '/logs' || p === '/api/logs') {
      const lines = logBuffer.slice(-500); // Last 500 lines
      const html = `
<!DOCTYPE html>
<html>
<head>
  <title>Bloqz MCP Server Logs</title>
  <meta charset="UTF-8">
  <style>
    body {
      font-family: 'Monaco', 'Menlo', 'Courier New', monospace;
      background: #0b0f19;
      color: #e0e0e0;
      padding: 20px;
      margin: 0;
    }
    h1 {
      color: #a259ff;
      margin-bottom: 20px;
    }
    .log-container {
      background: #18122B;
      border: 1px solid #2a1f3d;
      border-radius: 8px;
      padding: 20px;
      max-height: 80vh;
      overflow-y: auto;
      white-space: pre-wrap;
      word-wrap: break-word;
      font-size: 12px;
      line-height: 1.6;
    }
    .log-line {
      margin: 2px 0;
    }
    .log-line[data-level="ERROR"] {
      color: #ff3b30;
    }
    .log-line[data-level="WARN"] {
      color: #ff9500;
    }
    .log-line[data-level="LOG"] {
      color: #e0e0e0;
    }
    .info {
      color: #a0a0a0;
      font-size: 11px;
      margin-bottom: 10px;
    }
    .refresh-btn {
      background: #a259ff;
      color: white;
      border: none;
      padding: 8px 16px;
      border-radius: 4px;
      cursor: pointer;
      margin-bottom: 10px;
    }
    .refresh-btn:hover {
      background: #8a4dd6;
    }
  </style>
</head>
<body>
  <h1>📋 Bloqz MCP Server Logs</h1>
  <div class="info">
    Showing last ${lines.length} of ${logBuffer.length} log lines. 
    Auto-refresh every 5 seconds. 
    <button class="refresh-btn" onclick="location.reload()">🔄 Refresh Now</button>
  </div>
  <div class="log-container">
${lines.map(line => {
  const level = line.includes('[ERROR]') ? 'ERROR' : line.includes('[WARN]') ? 'WARN' : 'LOG';
  return `<div class="log-line" data-level="${level}">${escapeHtml(line)}</div>`;
}).join('\n')}
  </div>
  <script>
    setTimeout(() => location.reload(), 5000);
  </script>
</body>
</html>
      `;
      
      res.writeHead(200, {
        'content-type': 'text/html',
        'access-control-allow-origin': '*',
      }).end(html);
      return;
    }

    if (p.startsWith('/assets/') || p.startsWith('/chunks/')) {
      const served = tryServeWidgetAsset(p, res);
      if (served) return;

      res.writeHead(404, {
        'content-type': 'text/plain',
        'access-control-allow-origin': '*',
      }).end('Not Found');
      return;
    }
  }

  // MCP endpoint

  // MCP endpoint
  const MCP_METHODS = new Set(['POST', 'GET', 'DELETE']);
  if (url.pathname === MCP_PATH && req.method && MCP_METHODS.has(req.method)) {
    // Create a new server instance for this request (stateless mode)
    // Pass the HTTP request so we can extract auth token from headers
    const server = createBloqzServer(req);
    // Create transport for this request (stateless mode)
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined, // stateless mode
      enableJsonResponse: false, // Use SSE (text/event-stream) for ChatGPT
    });

    res.on('close', () => {
      transport.close().catch(console.error);
      server.close().catch(console.error);
    });

    try {
      // Connect server to transport
      // server.connect() will automatically start the transport if needed
      await server.connect(transport);
      // Transport will set Content-Type: text/event-stream and handle the response
      // It handles all headers including CORS automatically
      await transport.handleRequest(req, res);
    } catch (error) {
      console.error('Error handling MCP request:', error);
      console.error('Error details:', error instanceof Error ? error.stack : String(error));
      // Only send error if headers haven't been sent by transport
      if (!res.headersSent) {
        // Use text/event-stream even for errors to match expected format
        res.writeHead(500, { 
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          'Connection': 'keep-alive',
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Expose-Headers': 'Mcp-Session-Id',
        });
        res.write(`data: ${JSON.stringify({ error: 'Internal server error' })}\n\n`);
        res.end();
      }
    }
    return;
  }

  res.writeHead(404).end('Not Found');
});

httpServer.listen(port, () => {
  console.log(`Bloqz MCP server listening on http://localhost:${port}${MCP_PATH}`);
  console.log(`Backend API: ${BLOQZ_API_URL}`);
  console.log(`Base URL: ${BASE_URL}`);
  console.log(`Privy App ID: ${PRIVY_APP_ID ? '✅ Configured' : '❌ Missing (set PRIVY_APP_ID in .env)'}`);
  console.log('\n📝 Next steps:');
  console.log('1. Expose with ngrok: ngrok http', port);
  console.log('2. Update BASE_URL in .env with ngrok URL');
  console.log('3. Restart server');
  console.log('4. Add connector in ChatGPT Settings → Connectors');
});

