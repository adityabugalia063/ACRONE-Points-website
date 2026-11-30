import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Simple native .env loader without external dependencies
function loadEnv() {
  const envPath = path.resolve(__dirname, '../.env');
  if (fs.existsSync(envPath)) {
    try {
      const content = fs.readFileSync(envPath, 'utf8');
      for (const line of content.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const eqIdx = trimmed.indexOf('=');
        if (eqIdx > 0) {
          const key = trimmed.slice(0, eqIdx).trim();
          let val = trimmed.slice(eqIdx + 1).trim();
          if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
            val = val.slice(1, -1);
          }
          if (process.env[key] === undefined) {
            process.env[key] = val;
          }
        }
      }
    } catch (e) {
      console.warn('Could not read .env file:', e.message);
    }
  }
}

loadEnv();

const isProduction = process.env.NODE_ENV === 'production';
const isVercel = Boolean(process.env.VERCEL || process.env.VERCEL_ENV);
const DEFAULT_BOT_SECRET = 'acrone_dev_secret_change_in_production_998877';
const DEFAULT_FF_SESSION_SECRET = 'ff_session_secret_change_in_prod_88223311';
const rawSiteBaseUrl = (process.env.SITE_BASE_URL || 'http://localhost:3000').trim().replace(/\/+$/, '');

function cleanCredential(val) {
  const s = (val || '').trim();
  if (!s) return '';
  if (/^(your_|PASTE_YOUR|GOCSPX-your_)/i.test(s)) return '';
  return s;
}

export const config = {
  port: parseInt(process.env.PORT || '3000', 10),
  nodeEnv: process.env.NODE_ENV || 'development',
  isProduction,
  isVercel,
  botApiSecret: process.env.BOT_API_SECRET || (isProduction ? '' : DEFAULT_BOT_SECRET),
  adminApiSecret: process.env.ADMIN_API_SECRET || '',
  tursoDatabaseUrl: process.env.TURSO_DATABASE_URL || '',
  tursoAuthToken: process.env.TURSO_AUTH_TOKEN || '',
  dbPath: process.env.DB_PATH || path.resolve(__dirname, '../data/acrone_collection.db'),
  siteBaseUrl: rawSiteBaseUrl,
  allowIndexing: process.env.ALLOW_SEARCH_INDEXING === 'true',
  corsOrigins: process.env.CORS_ORIGINS ? process.env.CORS_ORIGINS.split(',') : ['*'],
  publicStaticDir: path.resolve(__dirname, '../public'),
  googleClientId: cleanCredential(process.env.GOOGLE_CLIENT_ID),
  googleClientSecret: cleanCredential(process.env.GOOGLE_CLIENT_SECRET),
  googleRedirectUri: (process.env.GOOGLE_REDIRECT_URI || '').trim() || `${rawSiteBaseUrl}/fishfight/auth/callback`,
  googleRedirectUriExplicit: Boolean((process.env.GOOGLE_REDIRECT_URI || '').trim()),
  fishFightSessionSecret: (process.env.FISH_FIGHT_SESSION_SECRET || '').trim() || (isProduction ? '' : DEFAULT_FF_SESSION_SECRET)
};

export function isGoogleOAuthConfigured() {
  return Boolean(config.googleClientId && config.googleClientSecret && config.googleRedirectUri);
}

/**
 * Validates configuration for production deployment.
 * Fails fast if critical secrets or database credentials are missing.
 */
export function validateProductionConfig() {
  if (config.isProduction) {
    if (!config.botApiSecret || config.botApiSecret === DEFAULT_BOT_SECRET) {
      throw new Error(
        'FATAL: BOT_API_SECRET is missing, empty, or using the insecure default value. Production deployment aborted.'
      );
    }

    if (!config.fishFightSessionSecret || config.fishFightSessionSecret === DEFAULT_FF_SESSION_SECRET) {
      throw new Error(
        'FATAL: FISH_FIGHT_SESSION_SECRET is missing, empty, or using the insecure default value. Production deployment aborted.'
      );
    }

    if (!config.tursoDatabaseUrl) {
      throw new Error(
        'FATAL: TURSO_DATABASE_URL is missing. Production deployment must use Turso Cloud / libSQL and cannot fall back to a local database.'
      );
    }

    if (!config.tursoDatabaseUrl.startsWith('libsql://') && !config.tursoDatabaseUrl.startsWith('https://')) {
      throw new Error(
        `FATAL: Invalid TURSO_DATABASE_URL '${config.tursoDatabaseUrl}'. Must start with libsql:// or https:// in production.`
      );
    }

    if (!config.tursoAuthToken) {
      throw new Error(
        'FATAL: TURSO_AUTH_TOKEN is missing. Provide a valid Turso authentication token in production.'
      );
    }
  }
}
