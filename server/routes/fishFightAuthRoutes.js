import { FishFightAuthService } from '../services/fishFightAuthService.js';
import { queryOne } from '../db/index.js';
import { publicRateLimiter } from '../middleware/rateLimiter.js';

/**
 * Middleware: Requires a valid Fish Fight session token.
 * Attaches req.fishFightUser = { playerId, publicPlayerId, googleSub, displayName }
 */
export async function requireFishFightAuth(req, res, next) {
  const authHeader = req.headers.authorization || req.headers['x-fishfight-session'] || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : authHeader.trim();

  if (!token) {
    return res.status(401).json({
      error: 'AUTH_REQUIRED',
      message: 'Fish Fight authentication session token required'
    });
  }

  const payload = FishFightAuthService.verifySessionToken(token);
  if (!payload) {
    return res.status(401).json({
      error: 'INVALID_SESSION',
      message: 'Invalid or expired Fish Fight session token'
    });
  }

  // Ensure link is still active in database
  const link = await queryOne(
    "SELECT * FROM fish_fight_google_links WHERE player_id = ? AND google_sub = ? AND status = 'active'",
    [payload.playerId, payload.sub]
  );

  if (!link) {
    return res.status(403).json({
      error: 'LINK_INACTIVE',
      message: 'Player Google link is inactive or has been disconnected'
    });
  }

  req.fishFightUser = payload;
  next();
}

export function registerFishFightAuthRoutes(router) {
  // 1. Get Google OAuth Authorization URL
  router.get('/api/v1/fishfight/auth/google/url', publicRateLimiter, async (req, res) => {
    try {
      const redirectUri = req.query.redirect_uri || undefined;
      const returnUrl = req.query.return_url || '/fishfight';
      const url = FishFightAuthService.getAuthorizationUrl(redirectUri, { returnUrl });
      return res.status(200).json({
        url,
        scope: 'openid email profile https://www.googleapis.com/auth/youtube.readonly'
      });
    } catch (err) {
      return res.status(500).json({ error: 'AUTH_URL_ERROR', message: err.message });
    }
  });

  // 2. Google OAuth Callback & Verification
  router.post('/api/v1/fishfight/auth/google/callback', publicRateLimiter, async (req, res) => {
    try {
      const { code, state, redirectUri } = req.body || {};

      if (!code) {
        return res.status(400).json({ error: 'MISSING_CODE', message: 'Authorization code is required' });
      }
      if (!state) {
        return res.status(400).json({ error: 'MISSING_STATE', message: 'OAuth state is required' });
      }

      // 1. Verify state signature and freshness
      FishFightAuthService.verifyOAuthState(state);

      // 2. Exchange code for Google tokens
      const tokenResponse = await FishFightAuthService.exchangeCodeForTokens(code, redirectUri);
      const accessToken = tokenResponse.access_token;

      // 3. Fetch Google User Profile
      const googleProfile = await FishFightAuthService.fetchGoogleUserInfo(accessToken);
      const googleSub = googleProfile.sub;
      const email = googleProfile.email;

      // 4. Fetch YouTube Channels owned by this Google account
      const channels = await FishFightAuthService.fetchUserYouTubeChannels(accessToken);
      if (!channels || channels.length === 0) {
        return res.status(403).json({
          error: 'NO_YOUTUBE_CHANNEL',
          message: 'This Google account does not own any YouTube channels. A YouTube channel is required to play Fish Fight.'
        });
      }

      // 5. Match against existing GOTI players
      let matchedPlayer = null;
      let matchedChannelId = null;

      for (const ch of channels) {
        const found = await queryOne('SELECT * FROM players WHERE youtube_channel_id = ?', [ch.channelId]);
        if (found) {
          matchedPlayer = found;
          matchedChannelId = ch.channelId;
          break;
        }
      }

      if (!matchedPlayer) {
        return res.status(403).json({
          error: 'CHANNEL_NOT_REGISTERED',
          message: `None of your YouTube channels (${channels.map(c => c.channelId).join(', ')}) are registered in GOTI. Chat in the live stream first to register!`
        });
      }

      // 6. Link and verify account
      await FishFightAuthService.linkAndVerifyAccount({
        googleSub,
        channelId: matchedChannelId,
        email,
        tokens: tokenResponse
      });

      // 7. Create Session Token
      const sessionToken = FishFightAuthService.createSessionToken(matchedPlayer, googleSub);

      return res.status(200).json({
        success: true,
        sessionToken,
        player: {
          publicPlayerId: matchedPlayer.public_player_id,
          displayName: matchedPlayer.display_name,
          avatarUrl: matchedPlayer.avatar_url
        }
      });
    } catch (err) {
      const statusMap = {
        CHANNEL_NOT_REGISTERED: 403,
        GOOGLE_ACCOUNT_ALREADY_LINKED: 409,
        PLAYER_ALREADY_LINKED: 409,
        OAUTH_TOKEN_EXCHANGE_FAILED: 400
      };
      return res.status(statusMap[err.code] || 400).json({
        error: err.code || 'AUTH_CALLBACK_FAILED',
        message: err.message
      });
    }
  });

  // 3. Get Current Authenticated Session Profile
  router.get('/api/v1/fishfight/auth/me', publicRateLimiter, requireFishFightAuth, async (req, res) => {
    try {
      const user = req.fishFightUser;
      const player = await queryOne('SELECT * FROM players WHERE id = ?', [user.playerId]);
      const link = await queryOne('SELECT * FROM fish_fight_google_links WHERE player_id = ?', [user.playerId]);

      return res.status(200).json({
        authenticated: true,
        publicPlayerId: player.public_player_id,
        displayName: player.display_name,
        avatarUrl: player.avatar_url,
        verifiedAt: link ? link.verified_at : null,
        status: link ? link.status : 'inactive'
      });
    } catch (err) {
      return res.status(500).json({ error: 'SERVER_ERROR', message: err.message });
    }
  });

  // 4. Disconnect / Unlink Google Account
  router.post('/api/v1/fishfight/auth/disconnect', publicRateLimiter, requireFishFightAuth, async (req, res) => {
    try {
      await FishFightAuthService.disconnectAccount(req.fishFightUser.playerId);
      return res.status(200).json({
        success: true,
        message: 'Google account disconnected successfully from Fish Fight'
      });
    } catch (err) {
      return res.status(500).json({ error: 'SERVER_ERROR', message: err.message });
    }
  });

  // 5. Development Test Login (Creates session token for testing profiles like "lala")
  router.get('/api/v1/fishfight/auth/dev-login/:username', publicRateLimiter, async (req, res) => {
    try {
      const { username } = req.params;
      const player = await queryOne(
        'SELECT * FROM players WHERE display_name = ? OR public_player_id = ?',
        [username, username]
      );
      if (!player) {
        return res.status(404).json({ error: 'PLAYER_NOT_FOUND', message: `Player "${username}" not found` });
      }

      const link = await queryOne("SELECT * FROM fish_fight_google_links WHERE player_id = ? AND status = 'active'", [player.id]);
      const sub = link?.google_sub || `dev_sub_${player.id}`;
      const sessionToken = FishFightAuthService.createSessionToken(player, sub);

      if (req.query.redirect === 'true' || req.query.redirect === '1') {
        return res.redirect(`/fishfight?session=${encodeURIComponent(sessionToken)}`);
      }

      return res.status(200).json({
        success: true,
        sessionToken,
        loginUrl: `/fishfight?session=${encodeURIComponent(sessionToken)}`,
        player: {
          publicPlayerId: player.public_player_id,
          displayName: player.display_name,
          avatarUrl: player.avatar_url
        }
      });
    } catch (err) {
      return res.status(500).json({ error: 'DEV_LOGIN_ERROR', message: err.message });
    }
  });
}
