import test from 'node:test';
import assert from 'node:assert/strict';
import { createTestRouter, dispatch } from './testHelper.js';
import { ensureDbReady, execute, queryOne } from '../server/db/index.js';
import { config } from '../server/config.js';
import { PlayerService } from '../server/services/playerService.js';
import {
  FishFightAuthService,
  encryptPayload,
  decryptPayload
} from '../server/services/fishFightAuthService.js';

test.before(async () => {
  await ensureDbReady();
});

test('Fish Fight Auth - OAuth URL Generation, Missing Config & State Security', async () => {
  const router = createTestRouter();
  const origClientId = config.googleClientId;
  const origClientSecret = config.googleClientSecret;

  try {
    // 0. Unconfigured OAuth returns clear 503 error instead of broken URL
    config.googleClientId = '';
    config.googleClientSecret = '';
    const unconfRes = await dispatch(router, {
      method: 'GET',
      url: '/api/v1/auth/google/url'
    });
    assert.equal(unconfRes.status, 503);
    assert.equal(unconfRes.json.error, 'OAUTH_NOT_CONFIGURED');

    // 1. Configured OAuth generates valid Google URL on both endpoints
    config.googleClientId = 'test_client_id.apps.googleusercontent.com';
    config.googleClientSecret = 'GOCSPX-test_secret';

    const res = await dispatch(router, {
      method: 'GET',
      url: '/api/v1/auth/google/url?return_url=/fishfight/c/tok_123',
      headers: { host: 'goti.example.com', 'x-forwarded-proto': 'https' }
    });
    assert.equal(res.status, 200);
    assert.ok(res.json.url.startsWith('https://accounts.google.com/o/oauth2/v2/auth'));
    assert.ok(res.json.url.includes('client_id=test_client_id'));
    assert.ok(res.json.url.includes('scope=openid'));
    assert.ok(res.json.url.includes('youtube.readonly'));
    assert.ok(res.json.url.includes('state='));

    const legacyRes = await dispatch(router, {
      method: 'GET',
      url: '/api/v1/fishfight/auth/google/url'
    });
    assert.equal(legacyRes.status, 200);

    // 2. State verification & embedded redirectUri/returnUrl
    const state = FishFightAuthService.generateOAuthState({
      returnUrl: '/fishfight/match/123',
      redirectUri: 'https://goti.example.com/fishfight/auth/callback'
    });
    const verified = FishFightAuthService.verifyOAuthState(state);
    assert.equal(verified.returnUrl, '/fishfight/match/123');
    assert.equal(verified.redirectUri, 'https://goti.example.com/fishfight/auth/callback');
    assert.ok(verified.timestamp > 0);
    assert.ok(verified.nonce);

    // 3. Rejects tampered state
    assert.throws(
      () => FishFightAuthService.verifyOAuthState(state + 'forged'),
      /Invalid OAuth state signature/
    );

    // 4. Rejects expired state
    assert.throws(
      () => FishFightAuthService.verifyOAuthState(state, -1000), // maxAgeMs negative forces expiry
      /OAuth state has expired/
    );
  } finally {
    config.googleClientId = origClientId;
    config.googleClientSecret = origClientSecret;
  }
});

test('Fish Fight Auth - Token Encryption & Decryption at Rest (AES-256-GCM)', () => {
  const sampleTokens = JSON.stringify({
    access_token: 'ya29.sample_google_access_token_12345',
    refresh_token: '1//04_sample_refresh_token_67890',
    expires_in: 3600
  });

  const encrypted = encryptPayload(sampleTokens);
  assert.ok(encrypted);
  assert.ok(encrypted.includes(':'), 'AES-GCM format must be iv:authTag:ciphertext');

  const decrypted = decryptPayload(encrypted);
  assert.equal(decrypted, sampleTokens);

  // Decryption fails safely on invalid input
  assert.equal(decryptPayload('invalid:token:format'), null);
});

test('Fish Fight Auth - Strict YouTube Channel Linking & 1-to-1 Binding', async () => {
  const ts = Date.now();
  const validChannelId = `UC_LINK_TEST_${ts}`;
  const unlinkedChannelId = `UC_UNREGISTERED_${ts}`;

  // Create an existing GOTI player
  const player = await PlayerService.upsertPlayer({
    youtubeChannelId: validChannelId,
    displayName: 'LinkTester',
    avatarUrl: 'https://example.com/avatar.png'
  });

  // 1. Unregistered channel must be strictly rejected (Rule 6)
  await assert.rejects(
    async () => {
      await FishFightAuthService.linkAndVerifyAccount({
        googleSub: `sub_unregistered_${ts}`,
        channelId: unlinkedChannelId,
        email: 'unregistered@example.com',
        tokens: null
      });
    },
    (err) => {
      assert.equal(err.code, 'CHANNEL_NOT_REGISTERED');
      return true;
    }
  );

  // 2. Registered channel succeeds and creates link row
  const googleSub1 = `sub_alice_${ts}`;
  const linkResult = await FishFightAuthService.linkAndVerifyAccount({
    googleSub: googleSub1,
    channelId: validChannelId,
    email: 'alice@example.com',
    tokens: { access_token: 'mock_token' }
  });

  assert.equal(linkResult.player.id, player.id);
  assert.equal(linkResult.googleSub, googleSub1);

  const dbLink = await queryOne('SELECT * FROM fish_fight_google_links WHERE player_id = ?', [player.id]);
  assert.ok(dbLink);
  assert.equal(dbLink.status, 'active');
  assert.equal(dbLink.google_sub, googleSub1);
  assert.ok(dbLink.encrypted_tokens);

  // 3. Attempting to link this same google_sub to a DIFFERENT player must be rejected (Rule 7)
  const otherChannelId = `UC_OTHER_${ts}`;
  const player2 = await PlayerService.upsertPlayer({
    youtubeChannelId: otherChannelId,
    displayName: 'OtherPlayer',
    avatarUrl: ''
  });

  await assert.rejects(
    async () => {
      await FishFightAuthService.linkAndVerifyAccount({
        googleSub: googleSub1, // Same Google sub
        channelId: otherChannelId,
        email: 'alice@example.com'
      });
    },
    (err) => {
      assert.equal(err.code, 'GOOGLE_ACCOUNT_ALREADY_LINKED');
      return true;
    }
  );

  // 4. Attempting to link the original player to a DIFFERENT Google sub must be rejected
  await assert.rejects(
    async () => {
      await FishFightAuthService.linkAndVerifyAccount({
        googleSub: `sub_different_${ts}`,
        channelId: validChannelId,
        email: 'attacker@example.com'
      });
    },
    (err) => {
      assert.equal(err.code, 'PLAYER_ALREADY_LINKED');
      return true;
    }
  );
});

test('Fish Fight Auth - Session Token, /auth/me & Disconnect Protocol', async () => {
  const router = createTestRouter();
  const ts = Date.now();
  const channelId = `UC_SESS_${ts}`;
  const googleSub = `sub_sess_${ts}`;

  const player = await PlayerService.upsertPlayer({
    youtubeChannelId: channelId,
    displayName: 'SessionHero',
    avatarUrl: 'https://example.com/hero.png'
  });

  await FishFightAuthService.linkAndVerifyAccount({
    googleSub,
    channelId,
    email: 'hero@example.com'
  });

  // 1. Create and verify session token
  const token = FishFightAuthService.createSessionToken(player, googleSub);
  assert.ok(token);

  const verified = FishFightAuthService.verifySessionToken(token);
  assert.equal(verified.playerId, player.id);
  assert.equal(verified.sub, googleSub);
  assert.equal(verified.displayName, 'SessionHero');

  // 2. GET /api/v1/fishfight/auth/me without token -> 401
  const unauthRes = await dispatch(router, {
    method: 'GET',
    url: '/api/v1/fishfight/auth/me'
  });
  assert.equal(unauthRes.status, 401);

  // 3. GET /api/v1/fishfight/auth/me with valid Bearer token -> 200
  const authRes = await dispatch(router, {
    method: 'GET',
    url: '/api/v1/fishfight/auth/me',
    headers: {
      authorization: `Bearer ${token}`
    }
  });
  assert.equal(authRes.status, 200);
  assert.equal(authRes.json.authenticated, true);
  assert.equal(authRes.json.publicPlayerId, player.publicPlayerId);
  assert.equal(authRes.json.displayName, 'SessionHero');
  assert.equal(authRes.json.status, 'active');

  // 4. POST /api/v1/fishfight/auth/disconnect -> 200
  const discRes = await dispatch(router, {
    method: 'POST',
    url: '/api/v1/fishfight/auth/disconnect',
    headers: {
      authorization: `Bearer ${token}`
    }
  });
  assert.equal(discRes.status, 200);
  assert.equal(discRes.json.success, true);

  // 5. After disconnect, /auth/me returns 403 LINK_INACTIVE
  const postDiscRes = await dispatch(router, {
    method: 'GET',
    url: '/api/v1/fishfight/auth/me',
    headers: {
      authorization: `Bearer ${token}`
    }
  });
  assert.equal(postDiscRes.status, 403);
  assert.equal(postDiscRes.json.error, 'LINK_INACTIVE');

  // 6. Expired session token is rejected
  const expiredToken = FishFightAuthService.createSessionToken(player, googleSub, -60);
  assert.equal(FishFightAuthService.verifySessionToken(expiredToken), null);
  const expMeRes = await dispatch(router, {
    method: 'GET',
    url: '/api/v1/auth/me',
    headers: { cookie: `goti_session=${encodeURIComponent(expiredToken)}` }
  });
  assert.equal(expMeRes.status, 200);
  assert.equal(expMeRes.json.authenticated, false);
});

test('Fish Fight Auth - OAuth Callback Success, Failure, Same-Origin Cookie, CSRF & Dev-Login Prod Lock', async () => {
  const router = createTestRouter();
  const ts = Date.now();
  const channelId = `UC_CB_TEST_${ts}`;
  const googleSub = `sub_cb_${ts}`;
  const player = await PlayerService.upsertPlayer({
    youtubeChannelId: channelId,
    displayName: `CallbackHero_${ts}`,
    avatarUrl: 'https://example.com/cb.png'
  });

  const origClientId = config.googleClientId;
  const origClientSecret = config.googleClientSecret;
  const origFetch = globalThis.fetch;
  const origProd = config.isProduction;

  try {
    config.googleClientId = 'cb_client_id.apps.googleusercontent.com';
    config.googleClientSecret = 'GOCSPX-cb_secret';

    // 1. Callback missing state must fail safely
    const missingStateRes = await dispatch(router, {
      method: 'GET',
      url: '/fishfight/auth/callback?code=abc'
    });
    assert.equal(missingStateRes.status, 302);
    assert.ok(missingStateRes.headers.location.includes('auth_error=INVALID_STATE'));

    // 2. Callback with mocked Google APIs: no YouTube channel -> NO_YOUTUBE_CHANNEL
    const authUrlRes = await dispatch(router, {
      method: 'GET',
      url: '/api/v1/auth/google/url?return_url=/fishfight/c/challenge_xyz',
      headers: { host: 'goti.test', 'x-forwarded-proto': 'https' }
    });
    const parsedAuth = new URL(authUrlRes.json.url);
    const validState = parsedAuth.searchParams.get('state');
    const authRedirectUri = parsedAuth.searchParams.get('redirect_uri');

    let capturedTokenRedirectUri = null;
    globalThis.fetch = async (url, opts) => {
      if (String(url).includes('oauth2.googleapis.com/token')) {
        const bodyParams = new URLSearchParams(opts.body);
        capturedTokenRedirectUri = bodyParams.get('redirect_uri');
        return new Response(JSON.stringify({ access_token: 'mock_access_tok', expires_in: 3600 }), { status: 200 });
      }
      if (String(url).includes('userinfo')) {
        return new Response(JSON.stringify({ sub: googleSub, email: 'cb@example.com' }), { status: 200 });
      }
      if (String(url).includes('youtube/v3/channels')) {
        return new Response(JSON.stringify({ items: [] }), { status: 200 });
      }
      throw new Error('Unexpected fetch URL: ' + url);
    };

    const noYtRes = await dispatch(router, {
      method: 'GET',
      url: `/fishfight/auth/callback?code=mock_code&state=${encodeURIComponent(validState)}`,
      headers: { host: 'goti.test', 'x-forwarded-proto': 'https' }
    });
    assert.equal(noYtRes.status, 302);
    assert.ok(noYtRes.headers.location.includes('auth_error=NO_YOUTUBE_CHANNEL'));
    assert.equal(capturedTokenRedirectUri, authRedirectUri, 'Authorization and token exchange redirect_uri must match identically');

    // 3. Callback success: YouTube channel matches existing player, sets HttpOnly cookie, preserves challenge URL without ?session=
    globalThis.fetch = async (url) => {
      if (String(url).includes('oauth2.googleapis.com/token')) {
        return new Response(JSON.stringify({ access_token: 'mock_access_tok', expires_in: 3600 }), { status: 200 });
      }
      if (String(url).includes('userinfo')) {
        return new Response(JSON.stringify({ sub: googleSub, email: 'cb@example.com' }), { status: 200 });
      }
      if (String(url).includes('youtube/v3/channels')) {
        return new Response(JSON.stringify({ items: [{ id: channelId, snippet: { title: 'CB Channel' } }] }), { status: 200 });
      }
      throw new Error('Unexpected fetch URL: ' + url);
    };

    const okCbRes = await dispatch(router, {
      method: 'GET',
      url: `/fishfight/auth/callback?code=mock_code&state=${encodeURIComponent(validState)}`,
      headers: { host: 'goti.test', 'x-forwarded-proto': 'https' }
    });
    assert.equal(okCbRes.status, 302);
    assert.equal(okCbRes.headers.location, '/fishfight/c/challenge_xyz', 'Must redirect to exact preserved returnUrl without session query param');
    assert.ok(!okCbRes.headers.location.includes('session='), 'Session token must never be passed in URL');
    const setCookie = okCbRes.headers['set-cookie'];
    assert.ok(setCookie && setCookie.includes('goti_session='), 'Must set goti_session cookie');
    assert.ok(setCookie.includes('HttpOnly'));
    assert.ok(setCookie.includes('SameSite=Lax'));

    // Extract cookie and restore session via /api/v1/auth/me
    const cookieVal = setCookie.split(';')[0];
    assert.ok(setCookie.includes('Max-Age=34560000'), 'Must set persistent 400-day Max-Age cookie');
    assert.ok(setCookie.includes('Expires='), 'Must include Expires attribute for browser persistence');

    const meRes = await dispatch(router, {
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { cookie: cookieVal }
    });
    assert.equal(meRes.status, 200);
    assert.equal(meRes.json.authenticated, true);
    assert.equal(meRes.json.persistent, true);
    assert.equal(meRes.json.publicPlayerId, player.publicPlayerId);
    assert.ok(meRes.headers['set-cookie']?.includes('Max-Age=34560000'), 'Must renew persistent cookie on active visit');

    // Also works seamlessly on /api/v1/fishfight/auth/me (same session across both apps)
    const ffMeRes = await dispatch(router, {
      method: 'GET',
      url: '/api/v1/fishfight/auth/me',
      headers: { cookie: cookieVal }
    });
    assert.equal(ffMeRes.status, 200);
    assert.equal(ffMeRes.json.authenticated, true);
    assert.equal(ffMeRes.json.persistent, true);
    assert.equal(ffMeRes.json.publicPlayerId, player.publicPlayerId);

    // 3B. Simulate 90 days of inactivity and expired Google access token -> GOTI session MUST stay logged in!
    const ninetyDaysAgo = Date.now() - 90 * 24 * 3600 * 1000;
    await execute(
      'UPDATE goti_sessions SET created_at = ?, last_activity_at = ? WHERE player_id = ?',
      [ninetyDaysAgo, ninetyDaysAgo, player.id]
    );
    const freshRouterAfterRestart = createTestRouter();
    const afterInactivityRes = await dispatch(freshRouterAfterRestart, {
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { cookie: cookieVal }
    });
    assert.equal(afterInactivityRes.status, 200);
    assert.equal(afterInactivityRes.json.authenticated, true, 'Session must survive 90+ days inactivity & router restart');

    // 4. CSRF blocks cross-site state-changing cookie-auth requests
    const csrfRes = await dispatch(router, {
      method: 'POST',
      url: '/api/v1/auth/logout',
      headers: {
        host: 'goti.test',
        origin: 'https://evil.attacker',
        cookie: cookieVal
      }
    });
    assert.equal(csrfRes.status, 403);
    assert.equal(csrfRes.json.error, 'CSRF_FORBIDDEN');

    // 4B. Manual logout revokes server-side session and rejects subsequent requests
    const logoutRes = await dispatch(router, {
      method: 'POST',
      url: '/api/v1/auth/logout',
      headers: {
        host: 'goti.test',
        origin: 'https://goti.test',
        cookie: cookieVal
      }
    });
    assert.equal(logoutRes.status, 200);
    assert.equal(logoutRes.json.success, true);

    const postLogoutMe = await dispatch(router, {
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { cookie: cookieVal }
    });
    assert.equal(postLogoutMe.status, 200);
    assert.equal(postLogoutMe.json.authenticated, false, 'Revoked session must not authenticate');

    const postLogoutFfMe = await dispatch(router, {
      method: 'GET',
      url: '/api/v1/fishfight/auth/me',
      headers: { cookie: cookieVal }
    });
    assert.equal(postLogoutFfMe.status, 401, 'Revoked session must be rejected by Fish Fight API');

    // 5. Dev-login endpoints are disabled in production
    config.isProduction = true;
    const devRes1 = await dispatch(router, {
      method: 'GET',
      url: `/api/v1/auth/dev-login/${player.publicPlayerId}`
    });
    assert.equal(devRes1.status, 404);

    const devRes2 = await dispatch(router, {
      method: 'GET',
      url: `/api/v1/fishfight/auth/dev-login/${player.publicPlayerId}`
    });
    assert.equal(devRes2.status, 404);
  } finally {
    config.googleClientId = origClientId;
    config.googleClientSecret = origClientSecret;
    config.isProduction = origProd;
    globalThis.fetch = origFetch;
  }
});
