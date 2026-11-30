import crypto from 'node:crypto';
import { queryOne, queryAll, execute, withTransaction } from '../db/index.js';
import { config, isGoogleOAuthConfigured } from '../config.js';

const GOOGLE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const GOOGLE_USERINFO_ENDPOINT = 'https://www.googleapis.com/oauth2/v3/userinfo';
const YOUTUBE_CHANNELS_ENDPOINT = 'https://www.googleapis.com/youtube/v3/channels';

// 400 days in seconds (maximum persistent cookie Max-Age supported by modern browsers per RFC 6265bis),
// automatically renewed on authenticated visits so GOTI login remains persistent until manual logout.
export const PERSISTENT_COOKIE_MAX_AGE_SECONDS = 400 * 24 * 3600;

const REQUIRED_SCOPES = [
  'openid',
  'email',
  'profile',
  'https://www.googleapis.com/auth/youtube.readonly'
].join(' ');

/**
 * Encrypts sensitive string payload using AES-256-GCM.
 */
export function encryptPayload(plaintext, secretKey = config.fishFightSessionSecret) {
  if (!plaintext) return null;
  const key = crypto.createHash('sha256').update(secretKey).digest();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  let encrypted = cipher.update(plaintext, 'utf8', 'hex');
  encrypted += cipher.final('hex');
  const authTag = cipher.getAuthTag().toString('hex');
  return `${iv.toString('hex')}:${authTag}:${encrypted}`;
}

/**
 * Decrypts sensitive payload using AES-256-GCM.
 */
export function decryptPayload(cipherString, secretKey = config.fishFightSessionSecret) {
  if (!cipherString) return null;
  try {
    const [ivHex, authTagHex, encryptedHex] = cipherString.split(':');
    const key = crypto.createHash('sha256').update(secretKey).digest();
    const iv = Buffer.from(ivHex, 'hex');
    const authTag = Buffer.from(authTagHex, 'hex');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(authTag);
    let decrypted = decipher.update(encryptedHex, 'hex', 'utf8');
    decrypted += decipher.final('utf8');
    return decrypted;
  } catch (err) {
    return null;
  }
}

export class FishFightAuthService {
  static isConfigured() {
    return isGoogleOAuthConfigured();
  }

  static getSessionSecret() {
    if (!config.fishFightSessionSecret) {
      throw new Error('FISH_FIGHT_SESSION_SECRET is not configured');
    }
    return config.fishFightSessionSecret;
  }

  static sanitizeReturnUrl(rawReturnUrl, req = null) {
    if (!rawReturnUrl || typeof rawReturnUrl !== 'string') return '/';
    const trimmed = rawReturnUrl.trim();
    if (!trimmed) return '/';

    if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
      return trimmed;
    }

    try {
      const parsed = new URL(trimmed);
      const reqHost = req?.headers?.['x-forwarded-host'] || req?.headers?.host || '';
      let siteHost = '';
      try {
        siteHost = new URL(config.siteBaseUrl).host;
      } catch (_) {}

      if (parsed.host && (parsed.host === reqHost || parsed.host === siteHost)) {
        return `${parsed.pathname}${parsed.search}` || '/';
      }
    } catch (_) {}

    return '/';
  }

  static resolveRedirectUri(req = null, explicitRedirectUri = null) {
    if (explicitRedirectUri && typeof explicitRedirectUri === 'string') {
      try {
        const parsed = new URL(explicitRedirectUri.trim());
        const reqHost = req?.headers?.['x-forwarded-host'] || req?.headers?.host || '';
        let siteHost = '';
        try { siteHost = new URL(config.siteBaseUrl).host; } catch (_) {}
        if (parsed.host && (parsed.host === reqHost || parsed.host === siteHost)) {
          return parsed.toString();
        }
      } catch (_) {}
    }

    if (config.googleRedirectUriExplicit) {
      return config.googleRedirectUri;
    }

    const reqHost = req?.headers?.['x-forwarded-host'] || req?.headers?.host;
    if (reqHost) {
      const proto = req?.headers?.['x-forwarded-proto'] || (config.isProduction || config.isVercel ? 'https' : 'http');
      return `${proto}://${reqHost}/fishfight/auth/callback`;
    }

    return config.googleRedirectUri;
  }

  /**
   * Generates a tamper-proof signed OAuth state string containing timestamp and nonce.
   */
  static generateOAuthState(customData = {}) {
    const secret = this.getSessionSecret();
    const timestamp = Date.now();
    const nonce = crypto.randomUUID();
    const payload = JSON.stringify({ ...customData, timestamp, nonce });
    const payloadBase64 = Buffer.from(payload, 'utf8').toString('base64url');
    const sig = crypto
      .createHmac('sha256', secret)
      .update(payloadBase64)
      .digest('base64url');
    return `${payloadBase64}.${sig}`;
  }

  /**
   * Verifies and extracts state payload.
   * Rejects if expired (10 minutes drift) or forged.
   */
  static verifyOAuthState(stateString, maxAgeMs = 10 * 60 * 1000) {
    const secret = this.getSessionSecret();
    if (!stateString || typeof stateString !== 'string' || !stateString.includes('.')) {
      throw new Error('Invalid OAuth state format');
    }
    const [payloadBase64, sig] = stateString.split('.');
    const expectedSig = crypto
      .createHmac('sha256', secret)
      .update(payloadBase64)
      .digest('base64url');

    const sigBuf = Buffer.from(sig);
    const expectedSigBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expectedSigBuf.length || !crypto.timingSafeEqual(sigBuf, expectedSigBuf)) {
      throw new Error('Invalid OAuth state signature');
    }

    const payload = JSON.parse(Buffer.from(payloadBase64, 'base64url').toString('utf8'));
    if (Date.now() - payload.timestamp > maxAgeMs) {
      throw new Error('OAuth state has expired');
    }

    return payload;
  }

  /**
   * Generates the Google OAuth authorization URL.
   */
  static getAuthorizationUrl(redirectUri = config.googleRedirectUri, customData = {}) {
    const resolvedRedirectUri = redirectUri || config.googleRedirectUri;
    const state = this.generateOAuthState({
      ...customData,
      redirectUri: resolvedRedirectUri
    });
    const params = new URLSearchParams({
      client_id: config.googleClientId,
      redirect_uri: resolvedRedirectUri,
      response_type: 'code',
      scope: REQUIRED_SCOPES,
      access_type: 'offline',
      prompt: 'consent',
      state
    });
    return `${GOOGLE_AUTH_ENDPOINT}?${params.toString()}`;
  }

  /**
   * Exchanges authorization code for access and refresh tokens.
   */
  static async exchangeCodeForTokens(code, redirectUri = config.googleRedirectUri) {
    const res = await fetch(GOOGLE_TOKEN_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: config.googleClientId,
        client_secret: config.googleClientSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code'
      }).toString()
    });

    if (!res.ok) {
      const errBody = await res.text();
      const err = new Error(`Google token exchange failed: ${res.statusText}`);
      err.code = 'OAUTH_TOKEN_EXCHANGE_FAILED';
      err.details = errBody;
      throw err;
    }

    return await res.json();
  }

  /**
   * Fetches Google profile info (sub, email, name, picture).
   */
  static async fetchGoogleUserInfo(accessToken) {
    const res = await fetch(GOOGLE_USERINFO_ENDPOINT, {
      headers: { Authorization: `Bearer ${accessToken}` }
    });
    if (!res.ok) {
      throw new Error('Failed to fetch Google user profile');
    }
    return await res.json();
  }

  /**
   * Fetches YouTube channels owned by the authenticated Google account.
   */
  static async fetchUserYouTubeChannels(accessToken) {
    const url = `${YOUTUBE_CHANNELS_ENDPOINT}?part=id,snippet&mine=true`;
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` }
    });
    if (!res.ok) {
      throw new Error('Failed to fetch YouTube channels');
    }
    const data = await res.json();
    return (data.items || []).map(item => ({
      channelId: item.id,
      title: item.snippet?.title || '',
      avatar: item.snippet?.thumbnails?.default?.url || ''
    }));
  }

  /**
   * Authoritative linking & verification:
   * 1. Validates YouTube channel matches existing players record.
   * 2. Enforces strict 1-to-1 binding between Google sub and player_id.
   * 3. Stores encrypted tokens server-side.
   */
  static async linkAndVerifyAccount({ googleSub, channelId, email, tokens }) {
    if (!googleSub) throw new Error('googleSub is required');
    if (!channelId) throw new Error('channelId is required');

    const now = Date.now();

    // 1. Check if matching player exists in GOTI database
    const player = await queryOne('SELECT * FROM players WHERE youtube_channel_id = ?', [channelId]);
    if (!player) {
      const err = new Error('No registered GOTI player account found for this YouTube channel. You must chat in stream first to register!');
      err.code = 'CHANNEL_NOT_REGISTERED';
      throw err;
    }

    // 2. Check if this Google sub is already linked to a different player
    const existingGoogleLink = await queryOne(
      'SELECT * FROM fish_fight_google_links WHERE google_sub = ?',
      [googleSub]
    );
    if (existingGoogleLink && existingGoogleLink.player_id !== player.id) {
      const err = new Error('This Google account is already linked to another player');
      err.code = 'GOOGLE_ACCOUNT_ALREADY_LINKED';
      throw err;
    }

    // 3. Check if this player is already linked to a different Google sub
    const existingPlayerLink = await queryOne(
      'SELECT * FROM fish_fight_google_links WHERE player_id = ?',
      [player.id]
    );
    if (existingPlayerLink && existingPlayerLink.google_sub !== googleSub) {
      const err = new Error('This player account is already linked to a different Google account');
      err.code = 'PLAYER_ALREADY_LINKED';
      throw err;
    }

    const encryptedTokens = tokens ? encryptPayload(JSON.stringify(tokens)) : null;

    if (existingGoogleLink) {
      await execute(
        `UPDATE fish_fight_google_links
         SET status = 'active', email = ?, encrypted_tokens = ?, verified_at = ?, updated_at = ?
         WHERE id = ?`,
        [email || existingGoogleLink.email, encryptedTokens, now, now, existingGoogleLink.id]
      );
    } else {
      const linkId = `ffg_${crypto.randomUUID()}`;
      await execute(
        `INSERT INTO fish_fight_google_links (
          id, player_id, google_sub, channel_id, email, encrypted_tokens, verified_at, status, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?)`,
        [linkId, player.id, googleSub, channelId, email || '', encryptedTokens, now, now]
      );
    }

    return {
      player,
      googleSub,
      channelId,
      email: email || '',
      verifiedAt: now
    };
  }

  /**
   * Generates a signed session token for Fish Fight authenticated operations.
   */
  static createSessionToken(player, googleSub, expiresInSeconds = 7 * 24 * 3600) {
    const secret = this.getSessionSecret();
    const payload = {
      sub: googleSub,
      playerId: player.id,
      publicPlayerId: player.public_player_id || player.publicPlayerId,
      displayName: player.display_name || player.displayName,
      avatarUrl: player.avatar_url || player.avatarUrl,
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + expiresInSeconds
    };

    const header = { alg: 'HS256', typ: 'JWT' };
    const encodedHeader = Buffer.from(JSON.stringify(header)).toString('base64url');
    const encodedPayload = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const signature = crypto
      .createHmac('sha256', secret)
      .update(`${encodedHeader}.${encodedPayload}`)
      .digest('base64url');

    return `${encodedHeader}.${encodedPayload}.${signature}`;
  }

  /**
   * Verifies a session token.
   */
  static verifySessionToken(tokenString) {
    if (!config.fishFightSessionSecret) {
      return null;
    }
    if (!tokenString || typeof tokenString !== 'string' || !tokenString.includes('.')) {
      return null;
    }
    const parts = tokenString.split('.');
    if (parts.length !== 3) return null;

    const [encodedHeader, encodedPayload, signature] = parts;
    const expectedSig = crypto
      .createHmac('sha256', config.fishFightSessionSecret)
      .update(`${encodedHeader}.${encodedPayload}`)
      .digest('base64url');

    const sigBuf = Buffer.from(signature);
    const expectedSigBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expectedSigBuf.length || !crypto.timingSafeEqual(sigBuf, expectedSigBuf)) {
      return null;
    }

    try {
      const payload = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8'));
      const now = Math.floor(Date.now() / 1000);
      if (payload.exp && payload.exp < now) {
        return null;
      }
      return payload;
    } catch {
      return null;
    }
  }

  /**
   * Hashes a raw opaque session token with SHA-256 for safe database storage.
   */
  static hashSessionToken(rawToken) {
    return crypto.createHash('sha256').update(String(rawToken)).digest('hex');
  }

  /**
   * Creates a persistent server-side GOTI login session stored in Turso / SQLite.
   * Sessions have no inactivity or time-based expiry and stay valid until explicit logout or revocation.
   */
  static async createPersistentSession({ playerId, googleSub, userAgent = '', metadata = {} }) {
    if (!playerId) throw new Error('playerId is required for persistent session');
    if (!googleSub) throw new Error('googleSub is required for persistent session');

    const now = Date.now();
    const sessionId = `gs_${crypto.randomUUID()}`;
    const rawToken = `goti_${crypto.randomBytes(32).toString('base64url')}`;
    const tokenHash = this.hashSessionToken(rawToken);
    const userAgentHash = userAgent
      ? crypto.createHash('sha256').update(String(userAgent).slice(0, 256)).digest('hex').slice(0, 32)
      : '';

    await execute(
      `INSERT INTO goti_sessions (
        id, token_hash, player_id, google_sub, created_at, last_activity_at, revoked_at, user_agent_hash, metadata_json
      ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
      [sessionId, tokenHash, playerId, googleSub, now, now, userAgentHash, JSON.stringify(metadata || {})]
    );

    return {
      sessionId,
      token: rawToken,
      createdAt: now
    };
  }

  /**
   * Resolves a persistent server-side session from Turso / SQLite.
   * Never expires due to inactivity, browser restarts, serverless cold starts, or Google token expiry.
   */
  static async resolvePersistentSession(rawToken) {
    if (!rawToken || typeof rawToken !== 'string') return null;
    const tokenHash = this.hashSessionToken(rawToken);
    const session = await queryOne(
      'SELECT * FROM goti_sessions WHERE token_hash = ? AND revoked_at IS NULL',
      [tokenHash]
    );
    if (!session) return null;

    const link = await queryOne(
      "SELECT * FROM fish_fight_google_links WHERE player_id = ? AND google_sub = ? AND status = 'active'",
      [session.player_id, session.google_sub]
    );
    if (!link) {
      return { linkInactive: true, playerId: session.player_id, sub: session.google_sub };
    }

    const now = Date.now();
    // Throttled last_activity_at heartbeat (at most once per 60s)
    if (now - Number(session.last_activity_at || 0) > 60000) {
      execute('UPDATE goti_sessions SET last_activity_at = ? WHERE id = ?', [now, session.id]).catch(() => {});
    }

    return {
      sessionId: session.id,
      playerId: session.player_id,
      sub: session.google_sub,
      createdAt: session.created_at,
      lastActivityAt: now,
      isPersistent: true,
      link
    };
  }

  /**
   * Revokes a single persistent session on explicit user logout.
   */
  static async revokePersistentSession(rawToken) {
    if (!rawToken || typeof rawToken !== 'string') return { revoked: false };
    const tokenHash = this.hashSessionToken(rawToken);
    const now = Date.now();
    const res = await execute(
      'UPDATE goti_sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL',
      [now, tokenHash]
    );
    return { revoked: Boolean(res?.rowsAffected > 0) };
  }

  /**
   * Revokes all active persistent sessions for a player (e.g., on full account disconnect).
   */
  static async revokeAllPlayerSessions(playerId) {
    if (!playerId) return { revoked: 0 };
    const now = Date.now();
    const res = await execute(
      'UPDATE goti_sessions SET revoked_at = ? WHERE player_id = ? AND revoked_at IS NULL',
      [now, playerId]
    );
    return { revoked: Number(res?.rowsAffected || 0) };
  }

  /**
   * Disconnects / unlinks Google link for a player and revokes all active sessions.
   */
  static async disconnectAccount(playerId) {
    const now = Date.now();
    await execute(
      "UPDATE fish_fight_google_links SET status = 'disconnected', updated_at = ? WHERE player_id = ?",
      [now, playerId]
    );
    await this.revokeAllPlayerSessions(playerId);
    return { success: true };
  }
}
