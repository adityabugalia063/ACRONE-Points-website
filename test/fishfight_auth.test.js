import test from 'node:test';
import assert from 'node:assert/strict';
import { createTestRouter, dispatch } from './testHelper.js';
import { ensureDbReady, execute, queryOne } from '../server/db/index.js';
import { PlayerService } from '../server/services/playerService.js';
import {
  FishFightAuthService,
  encryptPayload,
  decryptPayload
} from '../server/services/fishFightAuthService.js';

test.before(async () => {
  await ensureDbReady();
});

test('Fish Fight Auth - OAuth URL Generation & State Security', async () => {
  const router = createTestRouter();

  // 1. GET /api/v1/fishfight/auth/google/url
  const res = await dispatch(router, {
    method: 'GET',
    url: '/api/v1/fishfight/auth/google/url'
  });
  assert.equal(res.status, 200);
  assert.ok(res.json.url.startsWith('https://accounts.google.com/o/oauth2/v2/auth'));
  assert.ok(res.json.url.includes('scope=openid'));
  assert.ok(res.json.url.includes('youtube.readonly'));
  assert.ok(res.json.url.includes('state='));

  // 2. State verification
  const state = FishFightAuthService.generateOAuthState({ returnUrl: '/fishfight/match/123' });
  const verified = FishFightAuthService.verifyOAuthState(state);
  assert.equal(verified.returnUrl, '/fishfight/match/123');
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
});
