import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { config, validateProductionConfig } from './config.js';
import { ensureDbReady, closeDb } from './db/index.js';
import { Router } from './router.js';
import { registerBotRoutes } from './routes/botRoutes.js';
import { registerPublicRoutes } from './routes/publicRoutes.js';
import { registerFishFightRoutes } from './routes/fishFightRoutes.js';
import { registerFishFightAuthRoutes } from './routes/fishFightAuthRoutes.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Validate environment on startup
validateProductionConfig();

export const router = new Router();

// 1. Global Middleware: CORS & Security Headers
router.use((req, res, next) => {
  const reqHost = req.headers?.['x-forwarded-host'] || req.headers?.host || '';
  const origin = req.headers?.origin;
  const allowWildcard = Array.isArray(config.corsOrigins) && config.corsOrigins.includes('*');

  let isSameOrigin = false;
  if (origin && reqHost) {
    try {
      isSameOrigin = new URL(origin).host === reqHost;
    } catch (_) {}
  }
  const isExplicitAllowed = Boolean(origin && Array.isArray(config.corsOrigins) && config.corsOrigins.includes(origin));

  if (isSameOrigin || isExplicitAllowed) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
  } else if (allowWildcard) {
    res.setHeader('Access-Control-Allow-Origin', '*');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, X-Bot-Timestamp, X-Bot-Nonce, X-Bot-Signature, Idempotency-Key, X-Admin-Secret, X-FishFight-Session'
  );

  // Security Headers
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');

  // SEO Indexing toggle
  if (config.allowIndexing) {
    res.setHeader('X-Robots-Tag', 'index, follow');
  } else {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  }

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }
  next();
});

// 2. Global Middleware: Cookie Parser & Helpers
router.use((req, res, next) => {
  req.cookies = {};
  const cookieHeader = req.headers?.cookie;
  if (cookieHeader) {
    const pairs = cookieHeader.split(';');
    for (const pair of pairs) {
      const idx = pair.indexOf('=');
      if (idx > 0) {
        const key = pair.substring(0, idx).trim();
        const val = pair.substring(idx + 1).trim();
        try {
          req.cookies[key] = decodeURIComponent(val);
        } catch (_) {
          req.cookies[key] = val;
        }
      }
    }
  }

  const isHttps = req.headers?.['x-forwarded-proto'] === 'https' || Boolean(req.socket?.encrypted) || config.isProduction || config.isVercel;

  res.setCookie = (name, val, options = {}) => {
    const parts = [`${name}=${encodeURIComponent(val)}`];
    parts.push(`Path=${options.path || '/'}`);
    if (options.maxAge !== undefined) parts.push(`Max-Age=${options.maxAge}`);
    if (options.httpOnly !== false) parts.push('HttpOnly');
    parts.push(`SameSite=${options.sameSite || 'Lax'}`);
    if (options.secure ?? isHttps) parts.push('Secure');
    res.setHeader('Set-Cookie', parts.join('; '));
  };

  res.clearCookie = (name, options = {}) => {
    const parts = [`${name}=`];
    parts.push(`Path=${options.path || '/'}`);
    parts.push('Max-Age=0');
    if (options.httpOnly !== false) parts.push('HttpOnly');
    parts.push(`SameSite=${options.sameSite || 'Lax'}`);
    if (options.secure ?? isHttps) parts.push('Secure');
    res.setHeader('Set-Cookie', parts.join('; '));
  };

  next();
});

// Buffer raw request body helper so cold-start DB checks never lose incoming POST streams
function bufferIncomingBody(req) {
  const method = (req.method || 'GET').toUpperCase();
  if (method !== 'POST' && method !== 'PUT' && method !== 'PATCH') {
    return Promise.resolve();
  }
  if (req.body !== undefined || req.readableEnded || typeof req.on !== 'function') {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    let bodyData = '';
    let finished = false;
    const done = () => {
      if (finished) return;
      finished = true;
      req.rawBody = bodyData;
      if (bodyData) {
        try {
          req.body = JSON.parse(bodyData);
        } catch (_) {
          req.body = {};
        }
      } else {
        req.body = {};
      }
      resolve();
    };
    req.on('data', (chunk) => {
      bodyData += chunk;
      if (bodyData.length > 1e6) {
        req._payloadTooLarge = true;
        finished = true;
        resolve();
      }
    });
    req.on('end', done);
    req.on('error', done);
  });
}

// 3. Global Middleware: Body Parser for POST/PUT requests
router.use((req, res, next) => {
  if (req.method !== 'POST' && req.method !== 'PUT' && req.method !== 'PATCH') {
    return next();
  }

  if (req._payloadTooLarge) {
    res.writeHead(413, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'PAYLOAD_TOO_LARGE', message: 'Payload exceeded 1MB limit' }));
    return;
  }

  // If already parsed by host environment or early cold-start buffer
  if (req.body !== undefined || req.readableEnded || typeof req.on !== 'function') {
    if (typeof req.body === 'string') {
      req.rawBody = req.body;
      try {
        req.body = req.body ? JSON.parse(req.body) : {};
      } catch (_) {
        req.body = {};
      }
    } else if (req.body === undefined || req.body === null) {
      req.body = {};
      req.rawBody = req.rawBody || '';
    } else if (!req.rawBody) {
      req.rawBody = Object.keys(req.body).length > 0 ? JSON.stringify(req.body) : '';
    }
    return next();
  }

  let bodyData = '';
  req.on('data', (chunk) => {
    bodyData += chunk;
    // 1MB request size limit protection
    if (bodyData.length > 1e6) {
      res.writeHead(413, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'PAYLOAD_TOO_LARGE', message: 'Payload exceeded 1MB limit' }));
      req.destroy();
    }
  });

  req.on('end', () => {
    req.rawBody = bodyData;
    if (bodyData) {
      try {
        req.body = JSON.parse(bodyData);
      } catch (err) {
        req.body = {};
      }
    } else {
      req.body = {};
    }
    next();
  });
});

// Register all API routes
registerBotRoutes(router);
registerPublicRoutes(router);
registerFishFightRoutes(router);
registerFishFightAuthRoutes(router);

// MIME type map for static assets
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.webp': 'image/webp',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json'
};

function sendStatic(req, res, filePath, contentType, cacheControl = 'public, max-age=86400') {
  if (res.headersSent || res.writableEnded) return;

  const acceptEncoding = (req.headers && req.headers['accept-encoding']) || '';
  const isCompressible = /^(text\/|application\/javascript|application\/json|image\/svg\+xml)/.test(contentType);
  const useGzip = isCompressible && /\bgzip\b/.test(acceptEncoding);

  const headers = {
    'Content-Type': contentType,
    'Cache-Control': cacheControl
  };

  if (useGzip) {
    headers['Content-Encoding'] = 'gzip';
    res.writeHead(200, headers);
    const stream = fs.createReadStream(filePath);
    const zip = zlib.createGzip({ level: 6 });
    stream.on('error', () => { if (!res.writableEnded) res.end(); });
    zip.on('error', () => { if (!res.writableEnded) res.end(); });
    stream.pipe(zip).pipe(res);
  } else {
    res.writeHead(200, headers);
    const stream = fs.createReadStream(filePath);
    stream.on('error', () => { if (!res.writableEnded) res.end(); });
    stream.pipe(res);
  }
}

/**
 * Universal request handler function.
 * Used both in standalone Node.js server and Vercel Serverless Function entrypoint.
 */
export async function app(req, res) {
  try {
    // Buffer incoming POST body in parallel with cold-start DB check so streams never drop
    await Promise.all([
      ensureDbReady(),
      bufferIncomingBody(req)
    ]);

    // Vercel rewrite restoration guard: restore original route if received as /api/index.js
    if (req.url && (req.url.startsWith('/api/index.js') || req.url.startsWith('/api/index'))) {
      try {
        const parsed = new URL(req.url, `http://${req.headers?.host || 'localhost'}`);
        const targetPath = parsed.searchParams.get('__path') || req.headers?.['x-matched-path'] || req.headers?.['x-forwarded-uri'] || req.headers?.['x-invoke-path'];
        if (targetPath && typeof targetPath === 'string') {
          parsed.searchParams.delete('__path');
          const cleanTarget = targetPath.startsWith('/') ? targetPath : '/' + targetPath;
          req.url = `${cleanTarget}${parsed.search}`;
        }
      } catch (_) {}
    }

    // 1. Attempt API Router match first
    const handled = await router.handle(req, res);
    if (handled || res.headersSent || res.writableEnded) {
      return;
    }

    const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = parsedUrl.pathname;

    // 2. Static Asset Handling (Local development and standalone server)
    const publicDir = config.publicStaticDir;
    const filePath = path.join(publicDir, pathname);

    // Prevent directory traversal
    if (filePath.startsWith(publicDir) && fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
      const ext = path.extname(filePath).toLowerCase();
      const contentType = MIME_TYPES[ext] || 'application/octet-stream';
      const cacheControl = (ext === '.html' || ext === '.js' || ext === '.css') ? 'no-cache' : 'public, max-age=86400';
      sendStatic(req, res, filePath, contentType, cacheControl);
      return;
    }

    // 3. Fallback for public web client (SPA routing for /u/*, /, and /fishfight/*)
    if (
      pathname === '/' ||
      pathname === '/u' ||
      pathname.startsWith('/u/')
    ) {
      const indexPath = path.join(publicDir, 'index.html');
      if (fs.existsSync(indexPath)) {
        sendStatic(req, res, indexPath, 'text/html; charset=utf-8', 'no-cache');
        return;
      }
    }

    if (
      pathname === '/fishfight' ||
      pathname.startsWith('/fishfight/')
    ) {
      const ffPath = path.join(publicDir, 'fishfight.html');
      if (fs.existsSync(ffPath)) {
        sendStatic(req, res, ffPath, 'text/html; charset=utf-8', 'no-cache');
        return;
      }
    }

    // Redirect legacy standalone /water-castle and /admin to home
    if (pathname === '/admin' || pathname === '/water-castle' || pathname.startsWith('/water-castle/')) {
      res.writeHead(302, { Location: '/' });
      res.end();
      return;
    }

    // 4. 404 Handler
    if (!res.headersSent && !res.writableEnded) {
      if (pathname.startsWith('/api/')) {
        res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'NOT_FOUND', message: `Endpoint ${pathname} does not exist` }));
      } else {
        res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`<!DOCTYPE html><html><body style="background:#09090C;color:#F4F4F6;font-family:sans-serif;text-align:center;padding:50px;">
          <h1 style="color:#D83C53;">404 — Page Not Found</h1>
          <p>The requested page or asset does not exist.</p>
          <a href="/" style="color:#D83C53;text-decoration:none;">Return to Collection</a>
        </body></html>`);
      }
    }
  } catch (err) {
    console.error('Unhandled Server Error:', err);
    if (!res.headersSent && !res.writableEnded) {
      try {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'INTERNAL_SERVER_ERROR', message: err.message }));
      } catch (_) {}
    }
  }
}

export function createServer() {
  return http.createServer(app);
}

// Start server if executed directly
if (process.argv[1] && process.argv[1].endsWith('index.js')) {
  const server = createServer();
  server.listen(config.port, '0.0.0.0', () => {
    console.log(`🚀 Collection Server running at http://localhost:${config.port}`);
    console.log(`📦 Database loaded: ${config.tursoDatabaseUrl ? 'Turso Cloud' : config.dbPath}`);
    console.log(`⚡ Real-time SSE enabled`);
  });

  // Secondary fallback port 3893 listener for seamless compatibility
  let secondaryServer = null;
  if (config.port !== 3893) {
    try {
      secondaryServer = createServer();
      secondaryServer.listen(3893, '0.0.0.0', () => {
        console.log(`🚀 Collection Server compatibility listener active at http://localhost:3893`);
      }).on('error', () => {
        // Port 3893 already bound or restricted, ignored safely
      });
    } catch (_) {}
  }

  const cleanup = () => {
    console.log('\nShutting down server...');
    if (secondaryServer) {
      try { secondaryServer.close(); } catch (_) {}
    }
    server.close(() => {
      closeDb();
      console.log('Database connection closed. Goodbye!');
      process.exit(0);
    });
  };

  process.on('SIGINT', cleanup);
  process.on('SIGTERM', cleanup);
}

export default app;
