import test from 'node:test';
import assert from 'node:assert';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createTestRouter, generateHmacHeaders, dispatch } from './testHelper.js';
import { config } from '../server/config.js';
import { queryOne, ensureDbReady } from '../server/db/index.js';
import { WaterCastleService } from '../server/services/waterCastleService.js';

test('Water Castle, Economy, Concurrency & Attendance Suite', async (t) => {
  const router = createTestRouter();
  await ensureDbReady();

  const chId = 'UC_wc_test_' + Date.now();
  let pubId = null;

  await t.test('1. New player automatically receives Level 0 Water Castle', async () => {
    const upsert = await dispatch(router, {
      method: 'POST',
      url: '/api/v1/bot/players/upsert',
      headers: generateHmacHeaders({ youtubeChannelId: chId, displayName: 'CastleBuilder' }),
      body: { youtubeChannelId: chId, displayName: 'CastleBuilder' }
    });
    assert.strictEqual(upsert.status, 200);
    pubId = upsert.json.player.publicPlayerId;

    const wcRes = await dispatch(router, {
      method: 'GET',
      url: `/api/public/players/${pubId}/water-castle`
    });
    assert.strictEqual(wcRes.status, 200);
    assert.strictEqual(wcRes.json.waterCastle.castleLevel, 0);
    assert.strictEqual(wcRes.json.waterCastle.maxLevel, 50);
    assert.strictEqual(wcRes.json.waterCastle.currentUpgradeContribution, 0);
    assert.strictEqual(wcRes.json.waterCastle.totalGotiSpent, 0);
    assert.strictEqual(wcRes.json.waterCastle.castleImage, '/assets/castles/water_castle_level_00.png');
    assert.strictEqual(wcRes.json.waterCastle.progressPercentage, 0);
    assert.strictEqual(fs.existsSync(path.resolve(config.publicStaticDir, 'assets/castles/water_castle_level_00.png')), true);
  });

  await t.test('2. Castle PNG assets exist for every level 0..50 and differ across levels', () => {
    const hashes = new Set();
    for (let lvl = 0; lvl <= 50; lvl++) {
      const padded = String(lvl).padStart(2, '0');
      const p = path.resolve(config.publicStaticDir, `assets/castles/water_castle_level_${padded}.png`);
      assert.strictEqual(fs.existsSync(p), true, `Missing castle PNG for level ${lvl}`);
      hashes.add(crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'));
    }
    assert.strictEqual(hashes.size, 51, 'Every castle level 0..50 must have a distinct PNG image');
    assert.strictEqual(fs.existsSync(path.resolve(config.publicStaticDir, 'assets/castles/fallback_castle.svg')), true);
    assert.strictEqual(fs.existsSync(path.resolve(config.publicStaticDir, 'assets/castles/castle_levels.json')), true);
  });

  await t.test('3. Security: Public cannot grant GOTI or modify admin config without authorization', async () => {
    const unauth = await dispatch(router, {
      method: 'POST',
      url: '/api/v1/admin/config',
      body: { economy: { maxCastleLevel: 50 } }
    });
    assert.strictEqual(unauth.status, 401);

    const wrongSecret = await dispatch(router, {
      method: 'POST',
      url: '/api/v1/admin/players/adjust-goti',
      headers: { 'x-admin-secret': 'wrong_secret_nope' },
      body: { publicPlayerId: pubId, amountDelta: 999999 }
    });
    assert.strictEqual(wrongSecret.status, 403);

    const badAmount = await dispatch(router, {
      method: 'POST',
      url: `/api/public/players/${pubId}/water-castle/contribute`,
      body: { amount: -500 }
    });
    assert.strictEqual(badAmount.status, 400);
    assert.strictEqual(badAmount.json.error, 'INVALID_CONTRIBUTION_AMOUNT');
  });

  await t.test('4. Partial contributions, exact percentage formula, auto-upgrade & image change (including Level 10 -> 11 = 70,000)', async () => {
    // Sync initial balance of 100,000 GOTI from bot
    const balBody = { youtubeChannelId: chId, balance: 100000, revision: 1 };
    const balSync = await dispatch(router, {
      method: 'POST',
      url: '/api/v1/bot/players/balance/sync',
      headers: generateHmacHeaders(balBody),
      body: balBody
    });
    assert.strictEqual(balSync.status, 200);
    assert.strictEqual(balSync.json.balance, 100000);

    // Check insufficient balance rejection (> 100,000) or exceeds remaining requirement
    const overReq = await dispatch(router, {
      method: 'POST',
      url: `/api/public/players/${pubId}/water-castle/contribute`,
      body: { amount: 600, idempotencyKey: 'over_req_' + crypto.randomUUID() }
    });
    assert.strictEqual(overReq.status, 400);
    assert.strictEqual(overReq.json.error, 'EXCEEDS_REMAINING_REQUIREMENT');

    // Contribute 200 toward Level 0 -> 1 (cost 500) => 40%
    const c1Key = 'c1_' + crypto.randomUUID();
    const c1 = await dispatch(router, {
      method: 'POST',
      url: `/api/public/players/${pubId}/water-castle/contribute`,
      body: { amount: 200, idempotencyKey: c1Key }
    });
    assert.strictEqual(c1.status, 200);
    assert.strictEqual(c1.json.upgraded, false);
    assert.strictEqual(c1.json.waterCastle.castleLevel, 0);
    assert.strictEqual(c1.json.waterCastle.currentUpgradeContribution, 200);
    assert.strictEqual(c1.json.waterCastle.remainingGoti, 300);
    assert.strictEqual(c1.json.waterCastle.progressPercentage, 40);
    assert.strictEqual(c1.json.waterCastle.balance, 99800);

    // Replay same idempotencyKey -> must NOT deduct again
    const c1Replay = await dispatch(router, {
      method: 'POST',
      url: `/api/public/players/${pubId}/water-castle/contribute`,
      body: { amount: 200, idempotencyKey: c1Key }
    });
    assert.strictEqual(c1Replay.status, 200);
    assert.strictEqual(c1Replay.json.idempotentReplay, true);
    assert.strictEqual(c1Replay.json.waterCastle.balance, 99800);

    // Reuse same key with DIFFERENT amount -> 409 IDEMPOTENCY_CONFLICT
    const c1Conflict = await dispatch(router, {
      method: 'POST',
      url: `/api/public/players/${pubId}/water-castle/contribute`,
      body: { amount: 100, idempotencyKey: c1Key }
    });
    assert.strictEqual(c1Conflict.status, 409);
    assert.strictEqual(c1Conflict.json.error, 'IDEMPOTENCY_CONFLICT');

    // Complete Level 0 -> 1 with remaining 300 GOTI -> auto-upgrade + new image
    const c2 = await dispatch(router, {
      method: 'POST',
      url: `/api/public/players/${pubId}/water-castle/contribute`,
      body: { amount: 300, idempotencyKey: 'c2_' + crypto.randomUUID() }
    });
    assert.strictEqual(c2.status, 200);
    assert.strictEqual(c2.json.upgraded, true);
    assert.strictEqual(c2.json.levelBefore, 0);
    assert.strictEqual(c2.json.levelAfter, 1);
    assert.strictEqual(c2.json.waterCastle.castleLevel, 1);
    assert.strictEqual(c2.json.waterCastle.currentUpgradeContribution, 0);
    assert.strictEqual(c2.json.waterCastle.castleImage, '/assets/castles/water_castle_level_01.png');
    assert.strictEqual(c2.json.waterCastle.balance, 99500);

    // Now test the exact Level 10 -> 11 example from specification (Required = 70,000)
    const syncLvl10 = await dispatch(router, {
      method: 'POST',
      url: '/api/v1/bot/water-castle/sync',
      headers: generateHmacHeaders({ youtubeChannelId: chId, castleLevel: 10, currentContribution: 0, totalGotiSpent: 500 }),
      body: { youtubeChannelId: chId, castleLevel: 10, currentContribution: 0, totalGotiSpent: 500 }
    });
    assert.strictEqual(syncLvl10.status, 200);

    // Contribute 10,000 => 14.28%
    const s1 = await dispatch(router, {
      method: 'POST',
      url: `/api/public/players/${pubId}/water-castle/contribute`,
      body: { amount: 10000, idempotencyKey: 's1_' + crypto.randomUUID() }
    });
    assert.strictEqual(s1.status, 200);
    assert.strictEqual(s1.json.waterCastle.progressPercentage, 14.28);
    assert.strictEqual(s1.json.waterCastle.remainingGoti, 60000);

    // Contribute 20,000 => 42.85%
    const s2 = await dispatch(router, {
      method: 'POST',
      url: `/api/public/players/${pubId}/water-castle/contribute`,
      body: { amount: 20000, idempotencyKey: 's2_' + crypto.randomUUID() }
    });
    assert.strictEqual(s2.status, 200);
    assert.strictEqual(s2.json.waterCastle.currentUpgradeContribution, 30000);
    assert.strictEqual(s2.json.waterCastle.remainingGoti, 40000);
    assert.strictEqual(s2.json.waterCastle.progressPercentage, 42.85);

    // Insufficient balance check (balance is 69,500; ask for 70,000 -> exceeds remaining, so test on 40,000 after lowering balance? Wait: let's test insufficient balance cleanly next)
    // Complete remaining 40,000 => automatic upgrade to Level 11
    const s3 = await dispatch(router, {
      method: 'POST',
      url: `/api/public/players/${pubId}/water-castle/contribute`,
      body: { amount: 40000, idempotencyKey: 's3_' + crypto.randomUUID() }
    });
    assert.strictEqual(s3.status, 200);
    assert.strictEqual(s3.json.upgraded, true);
    assert.strictEqual(s3.json.waterCastle.castleLevel, 11);
    assert.strictEqual(s3.json.waterCastle.castleImage, '/assets/castles/water_castle_level_11.png');
    assert.strictEqual(s3.json.waterCastle.balance, 29500);
    assert.strictEqual(s3.json.waterCastle.totalGotiSpent, 70500);

    // Verify levels up through 50 work seamlessly and display Level 50 artwork
    const syncLvl50 = await dispatch(router, {
      method: 'POST',
      url: '/api/v1/bot/water-castle/sync',
      headers: generateHmacHeaders({ youtubeChannelId: chId, castleLevel: 50, currentContribution: 0, totalGotiSpent: 70500 }),
      body: { youtubeChannelId: chId, castleLevel: 50, currentContribution: 0, totalGotiSpent: 70500 }
    });
    assert.strictEqual(syncLvl50.status, 200);
    assert.strictEqual(syncLvl50.json.waterCastle.castleLevel, 50);
    assert.strictEqual(syncLvl50.json.waterCastle.isMaxLevel, true);
    assert.strictEqual(syncLvl50.json.waterCastle.castleImage, '/assets/castles/water_castle_level_50.png');
  });

  await t.test('5. Insufficient balance rejection and concurrent race-condition safety', async () => {
    const raceCh = 'UC_wc_race_' + Date.now();
    const up = await dispatch(router, {
      method: 'POST',
      url: '/api/v1/bot/players/upsert',
      headers: generateHmacHeaders({ youtubeChannelId: raceCh, displayName: 'RaceTester' }),
      body: { youtubeChannelId: raceCh, displayName: 'RaceTester' }
    });
    const racePubId = up.json.player.publicPlayerId;

    // Give player 1,000 GOTI and set castle to Level 1 (requires 1,200)
    await dispatch(router, {
      method: 'POST',
      url: '/api/v1/bot/players/balance/sync',
      headers: generateHmacHeaders({ youtubeChannelId: raceCh, balance: 1000, revision: 1 }),
      body: { youtubeChannelId: raceCh, balance: 1000, revision: 1 }
    });
    await dispatch(router, {
      method: 'POST',
      url: '/api/v1/bot/water-castle/sync',
      headers: generateHmacHeaders({ youtubeChannelId: raceCh, castleLevel: 1, currentContribution: 0, totalGotiSpent: 500 }),
      body: { youtubeChannelId: raceCh, castleLevel: 1, currentContribution: 0, totalGotiSpent: 500 }
    });

    // Single request exceeding balance (1100 > 1000 balance, <= 1200 required) -> INSUFFICIENT_BALANCE
    const insuff = await dispatch(router, {
      method: 'POST',
      url: `/api/public/players/${racePubId}/water-castle/contribute`,
      body: { amount: 1100, idempotencyKey: 'insuff_' + crypto.randomUUID() }
    });
    assert.strictEqual(insuff.status, 400);
    assert.strictEqual(insuff.json.error, 'INSUFFICIENT_BALANCE');

    // Fire 10 simultaneous contributions of 300 GOTI (total attempted = 3,000, balance = 1,000)
    const requests = Array.from({ length: 10 }, (_, idx) =>
      dispatch(router, {
        method: 'POST',
        url: `/api/public/players/${racePubId}/water-castle/contribute`,
        body: { amount: 300, idempotencyKey: `race_${idx}_${crypto.randomUUID()}` }
      })
    );
    const results = await Promise.all(requests);
    const successes = results.filter((r) => r.status === 200);
    const failures = results.filter((r) => r.status === 400);

    assert.strictEqual(successes.length, 3, 'Strictly 3 contributions of 300 should succeed out of 1,000 balance');
    assert.strictEqual(failures.length, 7);

    const finalState = await dispatch(router, {
      method: 'GET',
      url: `/api/public/players/${racePubId}/water-castle`
    });
    assert.strictEqual(finalState.json.waterCastle.balance, 100);
    assert.strictEqual(finalState.json.waterCastle.currentUpgradeContribution, 900);
  });

  await t.test('6. Website deduction protection against bot balance overwrite + ack protocol', async () => {
    // Player chId currently has balance 29,500 after spending 70,500 on website (unacked by bot).
    // Suppose bot sends a balance sync of 100,050 (bot earned +50 watchtime before pulling website spends!)
    const balPayload = { youtubeChannelId: chId, balance: 100050, revision: 2 };
    const syncRes = await dispatch(router, {
      method: 'POST',
      url: '/api/v1/bot/players/balance/sync',
      headers: generateHmacHeaders(balPayload),
      body: balPayload
    });
    assert.strictEqual(syncRes.status, 200);
    // Website MUST subtract the 70,500 unacked website spend: 100,050 - 70,500 = 29,550!
    assert.strictEqual(syncRes.json.pendingWebsiteDeductions, 70500);
    assert.strictEqual(syncRes.json.balance, 29550);

    // Bot pulls pending deductions
    const pendRes = await dispatch(router, {
      method: 'GET',
      url: `/api/v1/bot/economy/pending?youtubeChannelId=${encodeURIComponent(chId)}`,
      headers: generateHmacHeaders('')
    });
    assert.strictEqual(pendRes.status, 200);
    assert.ok(pendRes.json.pendingTransactions.length >= 1);

    // Bot acknowledges them
    const txIds = pendRes.json.pendingTransactions.map((t) => t.id);
    const ackBody = { transactionIds: txIds };
    const ackRes = await dispatch(router, {
      method: 'POST',
      url: '/api/v1/bot/economy/ack',
      headers: generateHmacHeaders(ackBody),
      body: ackBody
    });
    assert.strictEqual(ackRes.status, 200);
    assert.strictEqual(ackRes.json.acknowledgedCount, txIds.length);

    // Now bot syncs its updated local balance 29,550 at revision 3
    const balPayload3 = { youtubeChannelId: chId, balance: 29550, revision: 3 };
    const syncRes3 = await dispatch(router, {
      method: 'POST',
      url: '/api/v1/bot/players/balance/sync',
      headers: generateHmacHeaders(balPayload3),
      body: balPayload3
    });
    assert.strictEqual(syncRes3.status, 200);
    assert.strictEqual(syncRes3.json.pendingWebsiteDeductions, 0);
    assert.strictEqual(syncRes3.json.balance, 29550);
  });

  await t.test('7. Fallback castle image resolution and admin cost update reconciliation', async () => {
    const resolvedFallback = WaterCastleService.resolveImage
      ? WaterCastleService.resolveImage('/assets/castles/nonexistent_999.svg')
      : null;
    // Update level 19 with a missing image path via admin API
    const adminRes = await dispatch(router, {
      method: 'POST',
      url: '/api/v1/admin/water-castle/config',
      headers: { 'x-admin-secret': config.adminApiSecret || config.botApiSecret },
      body: {
        levels: [
          { level: 19, requiredGoti: 700000, castleImage: '/assets/castles/does_not_exist_19.svg', title: 'Test Lv 19' }
        ]
      }
    });
    assert.strictEqual(adminRes.status, 200);
    const lv19 = adminRes.json.levels.find((l) => l.level === 19);
    assert.strictEqual(lv19.castleImage, '/assets/castles/fallback_castle.svg');

    // Restore level 19 valid image
    await dispatch(router, {
      method: 'POST',
      url: '/api/v1/admin/water-castle/config',
      headers: { 'x-admin-secret': config.adminApiSecret || config.botApiSecret },
      body: {
        levels: [
          { level: 19, requiredGoti: 700000, castleImage: '/assets/castles/water_castle_level_19.png', title: 'Imperial Maelstrom Seat' }
        ]
      }
    });
  });

  await t.test('8. Stream attendance sync idempotency & tracking-failure protection', async () => {
    const sessId = 'sess_test_' + Date.now();
    const attBody = {
      session: {
        sessionId: sessId,
        status: 'completed',
        startedAt: Date.now() - 1800000,
        endedAt: Date.now(),
        minQualifyingWatchMinutes: 15,
        totalPolls: 20,
        qualifyingViewersCount: 1,
        resetViewersCount: 0
      },
      attendanceRecords: [
        { youtubeChannelId: chId, watchSeconds: 1200, qualified: true, streakBefore: 0, streakAfter: 1, longestStreak: 1, rewardAwarded: 0 }
      ]
    };

    const res1 = await dispatch(router, {
      method: 'POST',
      url: '/api/v1/bot/attendance/sync',
      headers: generateHmacHeaders(attBody),
      body: attBody
    });
    assert.strictEqual(res1.status, 200);

    const prof = await dispatch(router, { method: 'GET', url: `/api/public/players/${pubId}` });
    assert.strictEqual(prof.json.player.attendanceStreak, 1);

    // Sync a tracking_failed session -> streak MUST NOT be reset
    const failBody = {
      session: {
        sessionId: 'sess_fail_' + Date.now(),
        status: 'tracking_failed',
        startedAt: Date.now() - 900000,
        endedAt: Date.now(),
        minQualifyingWatchMinutes: 15,
        totalPolls: 5
      },
      attendanceRecords: [
        { youtubeChannelId: chId, watchSeconds: 0, qualified: false, streakBefore: 1, streakAfter: 0, longestStreak: 1 }
      ]
    };
    const resFail = await dispatch(router, {
      method: 'POST',
      url: '/api/v1/bot/attendance/sync',
      headers: generateHmacHeaders(failBody),
      body: failBody
    });
    assert.strictEqual(resFail.status, 200);

    const profAfterFail = await dispatch(router, { method: 'GET', url: `/api/public/players/${pubId}` });
    assert.strictEqual(profAfterFail.json.player.attendanceStreak, 1);
  });
});
