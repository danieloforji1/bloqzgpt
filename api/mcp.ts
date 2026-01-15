import type { VercelRequest, VercelResponse } from '@vercel/node';
import { readFileSync, existsSync } from 'fs';
import { resolve, extname } from 'path';

export default async function handler(req: VercelRequest, res: VercelResponse) {
  try {
    // Handle CORS
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS, DELETE');
    res.setHeader('Access-Control-Allow-Headers', 'content-type, mcp-session-id, authorization');
    res.setHeader('Access-Control-Expose-Headers', 'Mcp-Session-Id');

    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }

    const url = new URL(req.url || '/', `https://${req.headers.host || 'localhost'}`);

    // Health check
    if (req.method === 'GET' && url.pathname === '/') {
      res.status(200).send('Bloqz MCP server');
      return;
    }

    // Serve static assets under /assets/* and /chunks/*
    const WIDGET_ASSETS_DIR = resolve(process.cwd(), 'assets');

    function tryServeWidgetAsset(pathname: string, res: VercelResponse): boolean {
      const assetsDir = resolve(WIDGET_ASSETS_DIR);

      let rel = pathname;

      if (rel.startsWith('/assets/')) {
        rel = pathname.slice('/assets/'.length);
      } else if (rel.startsWith('/chunks/')) {
        rel = pathname.slice(1); // "chunks/..."
      } else {
        return false;
      }

      const filePath = resolve(assetsDir, rel);

      if (!filePath.startsWith(assetsDir)) {
        res.status(403).end('Forbidden');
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
      
      console.log(`[Server] Serving asset: ${pathname} -> ${filePath} (${buf.length} bytes, ${contentType})`);

      res.setHeader('content-type', contentType);
      res.setHeader('access-control-allow-origin', '*');
      res.setHeader('cache-control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.status(200).send(buf);
      return true;
    }

    if (req.method === 'GET') {
      const p = url.pathname;

      if (p.startsWith('/assets/') || p.startsWith('/chunks/')) {
        const served = tryServeWidgetAsset(p, res);
        if (served) return;

        res.status(404).end('Not Found');
        return;
      }
    }

    // MCP endpoint
    if (url.pathname === '/mcp' || url.pathname === '/') {
      try {
        console.log('[Vercel] Loading MCP modules...');
        
        // Dynamic import to ensure modules load correctly
        const { createBloqzServer } = await import('../dist/server/index.js');
        const { StreamableHTTPServerTransport } = await import('@modelcontextprotocol/sdk/server/streamableHttp.js');
        
        console.log('[Vercel] Creating MCP server...');
        // Create a new server instance for this request (stateless mode)
        // Pass the HTTP request so we can extract auth token from headers
        const server = createBloqzServer(req);
        
        console.log('[Vercel] Creating transport...');
        // Create transport for this request (stateless mode)
        const transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: undefined, // stateless mode
          enableJsonResponse: false, // Use SSE (text/event-stream) for ChatGPT
        });

        console.log('[Vercel] Converting request/response...');
        // Convert Vercel request/response to a format the transport can handle
        // StreamableHTTPServerTransport expects Node.js IncomingMessage and ServerResponse
        // We need to properly simulate a readable stream for the request
        const requestBody = req.body ? (typeof req.body === 'string' ? req.body : JSON.stringify(req.body)) : '';
        const bodyBuffer = Buffer.from(requestBody);
        
        // Create a proper mock request that behaves like a stream
        const eventHandlers: Record<string, Function[]> = {};
        const mockReq = {
          method: req.method,
          url: req.url,
          headers: req.headers,
          on: (event: string, callback: Function) => {
            if (!eventHandlers[event]) {
              eventHandlers[event] = [];
            }
            eventHandlers[event].push(callback);
            
            // Immediately emit data and end for already-parsed body
            if (event === 'data' && bodyBuffer.length > 0) {
              setImmediate(() => callback(bodyBuffer));
            }
            if (event === 'end') {
              setImmediate(() => callback());
            }
          },
          once: (event: string, callback: Function) => {
            mockReq.on(event, callback);
          },
          removeListener: () => {},
          readable: true,
          readableEnded: false,
        } as any;

        // Track if response has been finalized
        let responseFinalized = false;
        const finalizeResponse = () => {
          if (!responseFinalized && !res.headersSent) {
            responseFinalized = true;
          }
        };

        const mockRes = {
          writeHead: (status: number, headers?: any) => {
            if (res.headersSent) return;
            if (headers) {
              Object.keys(headers).forEach(key => {
                res.setHeader(key, headers[key]);
              });
            }
            res.status(status);
            finalizeResponse();
          },
          setHeader: (name: string, value: string | string[]) => {
            if (!res.headersSent) {
              res.setHeader(name, value);
            }
          },
          getHeader: (name: string) => res.getHeader(name),
          removeHeader: (name: string) => res.removeHeader(name),
          write: (chunk: any, encoding?: any, callback?: Function) => {
            if (!res.headersSent) {
              res.writeHead(200);
            }
            const result = res.write(chunk, encoding, callback);
            return result;
          },
          end: (chunk?: any, encoding?: any, callback?: Function) => {
            if (chunk) {
              if (!res.headersSent) {
                res.writeHead(200);
              }
              res.write(chunk, encoding);
            }
            res.end(callback);
            finalizeResponse();
          },
          on: (event: string, callback: Function) => {
            // Handle response events if needed
            if (event === 'close') {
              // Vercel response doesn't emit 'close', but we can track it
            }
          },
          once: (event: string, callback: Function) => {
            mockRes.on(event, callback);
          },
          removeListener: () => {},
          get headersSent() {
            return res.headersSent;
          },
          statusCode: 200,
        } as any;

        console.log('[Vercel] Connecting server to transport...');
        // Connect server to transport
        await server.connect(transport);
        
        console.log('[Vercel] Handling request...');
        
        // Handle the request - for SSE, this should establish the connection
        // and keep it open for streaming
        await transport.handleRequest(mockReq, mockRes);
        console.log('[Vercel] Request handling completed');
        
        // Note: For SSE connections, the transport manages the connection lifecycle
        // The connection will stay open until the client closes it or times out
      } catch (error: any) {
        console.error('[Vercel] Error handling MCP request:', error);
        console.error('[Vercel] Error message:', error?.message);
        console.error('[Vercel] Error stack:', error?.stack);
        if (!res.headersSent) {
          res.status(500).json({ 
            error: 'Internal server error',
            message: error?.message || 'Unknown error',
            details: process.env.NODE_ENV === 'development' ? error?.stack : undefined
          });
        }
      }
      return;
    }

    res.status(404).end('Not Found');
  } catch (error: any) {
    console.error('[Vercel] Top-level error:', error);
    console.error('[Vercel] Error message:', error?.message);
    console.error('[Vercel] Error stack:', error?.stack);
    if (!res.headersSent) {
      res.status(500).json({ 
        error: 'Internal server error',
        message: error?.message || 'Unknown error'
      });
    }
  }
}
