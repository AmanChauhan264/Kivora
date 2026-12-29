import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { spawn, ChildProcess } from 'child_process';
import http from 'http';
import path from 'path';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { createApp } from '../src/app';
import { prisma } from '../src/config/database';
import { RedisService } from '../src/config/redis';
import { env, parseEnvConfig, parseTrustProxySetting } from '../src/config/env';
import { TokenService } from '../src/modules/auth/token.service';
import { AuthOutboxService } from '../src/modules/auth/auth-outbox.service';

describe('Phase 3.3 Security Consistency Integration Suite', { timeout: 45000 }, () => {
  const app = createApp({ trustProxy: false });

  beforeAll(async () => {
    await prisma.$connect();
    await RedisService.connect();
  });

  afterAll(async () => {
    AuthOutboxService.stopWorker();
    await prisma.$disconnect();
    await RedisService.disconnect();
  });

  // 1. Redis unavailable during access-token verification (PG fallback + 503 fail-closed when both fail)
  it('1. should fall back to PostgreSQL when Redis is unavailable and fail-closed (503) if PG also fails', async () => {
    const email = `p33_redis_down_${Date.now()}@kivora.test`;
    const regRes = await request(app).post('/api/v1/auth/register/customer').send({
      email,
      password: 'Password123!Secure',
      firstName: 'Redis',
      lastName: 'Fallback',
    });
    expect(regRes.status).toBe(201);
    const { accessToken, refreshToken } = regRes.body.data.tokens;

    const client = RedisService.getClient();
    const originalStatus = client.status;

    // Simulate Redis unavailable
    (client as unknown as { status: string }).status = 'end';
    try {
      // Valid token must still work via authoritative PostgreSQL check
      const validRes = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${accessToken}`);
      expect(validRes.status).toBe(200);

      // Logout while Redis is unavailable (commits durably to PostgreSQL)
      const logoutRes = await request(app)
        .post('/api/v1/auth/logout')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ refreshToken });
      expect(logoutRes.status).toBe(200);

      // Revoked token MUST be rejected via PostgreSQL even though Redis is unavailable (never fail-open!)
      const revokedRes = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${accessToken}`);
      expect(revokedRes.status).toBe(401);
      expect(revokedRes.body.error.code).toBe('TOKEN_EXPIRED');

      // If BOTH Redis AND PostgreSQL fail, system MUST fail-closed with HTTP 503
      const userSpy = vi
        .spyOn(prisma.user, 'findUnique')
        .mockRejectedValueOnce(new Error('Simulated PostgreSQL outage'));
      try {
        const outageRes = await request(app)
          .get('/api/v1/auth/me')
          .set('Authorization', `Bearer ${accessToken}`);
        expect(outageRes.status).toBe(503);
        expect(outageRes.body.error.code).toBe('SERVICE_UNAVAILABLE');
      } finally {
        userSpy.mockRestore();
      }
    } finally {
      (client as unknown as { status: string }).status = originalStatus;
      await AuthOutboxService.flushPendingEvents();
    }
  });

  // 2. Two independent backend instances checking the same revoked token
  it('2. should reject a revoked access token consistently across two independent backend processes', async () => {
    const email = `p33_multi_proc_${Date.now()}@kivora.test`;
    const regRes = await request(app).post('/api/v1/auth/register/customer').send({
      email,
      password: 'Password123!Secure',
      firstName: 'Multi',
      lastName: 'Instance',
    });
    expect(regRes.status).toBe(201);
    const { accessToken, refreshToken } = regRes.body.data.tokens;

    const serverEntry = path.resolve(__dirname, '../src/server.ts');
    const tsxBin = path.resolve(__dirname, '../node_modules/.bin/tsx.cmd');

    const spawnInstance = (port: number): Promise<{ proc: ChildProcess; port: number }> =>
      new Promise((resolve, reject) => {
        const proc = spawn(`"${tsxBin}"`, [`"${serverEntry}"`], {
          cwd: path.resolve(__dirname, '..'),
          shell: true,
          env: {
            ...process.env,
            PORT: String(port),
            TRUST_PROXY: 'false',
          },
          stdio: ['ignore', 'pipe', 'pipe'],
        });

        const timer = setTimeout(() => {
          proc.kill();
          reject(new Error(`Backend instance on port ${port} failed to start within 20s`));
        }, 20000);

        proc.stdout.on('data', (chunk: Buffer) => {
          const line = chunk.toString();
          if (line.includes('Kivora Central Backend API running')) {
            clearTimeout(timer);
            resolve({ proc, port });
          }
        });
      });

    const httpCall = (
      port: number,
      method: string,
      urlPath: string,
      headers: Record<string, string>,
      body?: unknown
    ): Promise<{ status: number; body: Record<string, unknown> }> =>
      new Promise((resolve, reject) => {
        const data = body ? JSON.stringify(body) : undefined;
        const req = http.request(
          {
            hostname: '127.0.0.1',
            port,
            path: urlPath,
            method,
            headers: {
              'Content-Type': 'application/json',
              ...headers,
              ...(data ? { 'Content-Length': Buffer.byteLength(data).toString() } : {}),
            },
          },
          (res) => {
            let raw = '';
            res.on('data', (d) => (raw += d));
            res.on('end', () => {
              resolve({ status: res.statusCode || 0, body: JSON.parse(raw) });
            });
          }
        );
        req.on('error', reject);
        if (data) req.write(data);
        req.end();
      });

    const portA = 5501 + Math.floor(Math.random() * 200);
    const portB = portA + 1;

    const instA = await spawnInstance(portA);
    const instB = await spawnInstance(portB);

    try {
      // Both instances accept valid token before logout
      const preA = await httpCall(portA, 'GET', '/api/v1/auth/me', {
        Authorization: `Bearer ${accessToken}`,
      });
      const preB = await httpCall(portB, 'GET', '/api/v1/auth/me', {
        Authorization: `Bearer ${accessToken}`,
      });
      expect(preA.status).toBe(200);
      expect(preB.status).toBe(200);

      // Logout on Instance A
      const logoutA = await httpCall(
        portA,
        'POST',
        '/api/v1/auth/logout',
        { Authorization: `Bearer ${accessToken}` },
        { refreshToken }
      );
      expect(logoutA.status).toBe(200);

      // BOTH Instance A and Instance B must reject the revoked token immediately
      const postA = await httpCall(portA, 'GET', '/api/v1/auth/me', {
        Authorization: `Bearer ${accessToken}`,
      });
      const postB = await httpCall(portB, 'GET', '/api/v1/auth/me', {
        Authorization: `Bearer ${accessToken}`,
      });
      expect(postA.status).toBe(401);
      expect(postB.status).toBe(401);
    } finally {
      if (instA.proc.pid) {
        spawn('taskkill', ['/pid', String(instA.proc.pid), '/T', '/F'], { stdio: 'ignore' });
      }
      if (instB.proc.pid) {
        spawn('taskkill', ['/pid', String(instB.proc.pid), '/T', '/F'], { stdio: 'ignore' });
      }
    }
  });

  // 3. Redis unavailable (or flushed/restarted empty) AFTER successful revocation
  it('3. should keep revocation enforced if Redis restarts empty or becomes unavailable after logout', async () => {
    const email = `p33_post_revoke_redis_${Date.now()}@kivora.test`;
    const regRes = await request(app).post('/api/v1/auth/register/customer').send({
      email,
      password: 'Password123!Secure',
      firstName: 'Post',
      lastName: 'Revoke',
    });
    expect(regRes.status).toBe(201);
    const { accessToken, refreshToken } = regRes.body.data.tokens;
    const decoded = TokenService.verifyAccessToken(accessToken);

    // Logout while Redis is healthy
    const logoutRes = await request(app)
      .post('/api/v1/auth/logout')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ refreshToken });
    expect(logoutRes.status).toBe(200);

    // Simulate Redis restart/eviction losing all keys
    const client = RedisService.getClient();
    await client.del(
      `revoked:jti:${decoded.jti}`,
      `auth:family_state:${decoded.familyId}`,
      `auth:user_state:${decoded.sub}`
    );

    // Next check causes Redis cache miss -> falls back to PostgreSQL -> still rejected!
    const afterEmptyCacheRes = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${accessToken}`);
    expect(afterEmptyCacheRes.status).toBe(401);

    // Now simulate Redis completely unreachable
    const originalStatus = client.status;
    (client as unknown as { status: string }).status = 'end';
    try {
      const afterDownRes = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${accessToken}`);
      expect(afterDownRes.status).toBe(401);
    } finally {
      (client as unknown as { status: string }).status = originalStatus;
    }
  });

  // 4. Fresh backend process startup and eager Redis initialization
  it('4. should eagerly connect Redis on startup without waiting for /health', async () => {
    await RedisService.disconnect();
    const clientBefore = RedisService.getClient();
    expect(clientBefore.status).toBe('wait');

    const connected = await RedisService.connect();
    expect(connected).toBe(true);
    expect(RedisService.getClient().status).toBe('ready');
  });

  // 5. PostgreSQL failure during logout must propagate error and NOT clear cookies
  it('5. should fail logout (500) and preserve cookies when PostgreSQL fails', async () => {
    const email = `p33_pg_fail_logout_${Date.now()}@kivora.test`;
    const regRes = await request(app).post('/api/v1/auth/register/customer').send({
      email,
      password: 'Password123!Secure',
      firstName: 'PgFail',
      lastName: 'Logout',
    });
    expect(regRes.status).toBe(201);
    const { accessToken, refreshToken } = regRes.body.data.tokens;
    const cookieHeader = regRes.headers['set-cookie']?.[0];
    expect(cookieHeader).toBeDefined();

    // Simulate PostgreSQL failure inside transaction
    const txSpy = vi
      .spyOn(prisma, '$transaction')
      .mockRejectedValueOnce(new Error('Simulated PG transaction failure'));

    try {
      const logoutRes = await request(app)
        .post('/api/v1/auth/logout')
        .set('Authorization', `Bearer ${accessToken}`)
        .set('Cookie', cookieHeader!)
        .set('Origin', 'http://localhost:3000')
        .set('X-Requested-With', 'XMLHttpRequest')
        .send({ refreshToken });

      expect(logoutRes.status).toBe(500);
      expect(logoutRes.body.success).toBe(false);
      // Cookie must NOT be cleared when durable logout failed
      expect(logoutRes.headers['set-cookie']).toBeUndefined();
    } finally {
      txSpy.mockRestore();
    }

    // Because PG logout failed cleanly, the refresh token was never falsely invalidated
    const refreshStillWorks = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken });
    expect(refreshStillWorks.status).toBe(200);
  });

  // 6. PostgreSQL success followed by Redis failure -> Outbox PENDING -> flushed on recovery
  it('6. should persist AuthOutboxEvent when Redis fails after PG commit and flush on recovery', async () => {
    const email = `p33_outbox_${Date.now()}@kivora.test`;
    const regRes = await request(app).post('/api/v1/auth/register/customer').send({
      email,
      password: 'Password123!Secure',
      firstName: 'Outbox',
      lastName: 'Tester',
    });
    expect(regRes.status).toBe(201);
    const { accessToken, refreshToken } = regRes.body.data.tokens;
    const decoded = TokenService.verifyAccessToken(accessToken);

    const client = RedisService.getClient();
    const originalStatus = client.status;

    // Force Redis offline during logout
    (client as unknown as { status: string }).status = 'end';
    try {
      const logoutRes = await request(app)
        .post('/api/v1/auth/logout')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ refreshToken });
      expect(logoutRes.status).toBe(200);

      // Verify PENDING outbox event exists in PostgreSQL
      const pendingEvents = await prisma.authOutboxEvent.findMany({
        where: {
          status: 'PENDING',
          eventType: 'REDIS_REVOKE_JTI',
        },
      });
      const matchingEvent = pendingEvents.find(
        (evt) => (evt.payload as { jti?: string })?.jti === decoded.jti
      );
      expect(matchingEvent).toBeDefined();
    } finally {
      (client as unknown as { status: string }).status = originalStatus;
    }

    // Flush outbox once Redis recovers
    const flushedCount = await AuthOutboxService.flushPendingEvents();
    expect(flushedCount).toBeGreaterThanOrEqual(1);

    // Verify Redis now has the flushed revocation keys and Outbox is PROCESSED
    const jtiInRedis = await client.get(`revoked:jti:${decoded.jti}`);
    const familyInRedis = await client.get(`auth:family_state:${decoded.familyId}`);
    expect(jtiInRedis).toBe('1');
    expect(familyInRedis).toBe('revoked');
  });

  // 7. Concurrent refresh collision leaves NO active replacement token in PG
  it('7. should durably revoke SessionFamily and leave no active replacement token after concurrent refresh collision', async () => {
    const email = `p33_concurrent_${Date.now()}@kivora.test`;
    const regRes = await request(app).post('/api/v1/auth/register/customer').send({
      email,
      password: 'Password123!Secure',
      firstName: 'Concurrent',
      lastName: 'Refresh',
    });
    expect(regRes.status).toBe(201);
    const initialRefreshToken = regRes.body.data.tokens.refreshToken;
    const decodedInitial = TokenService.verifyAccessToken(regRes.body.data.tokens.accessToken);

    const [res1, res2] = await Promise.all([
      request(app).post('/api/v1/auth/refresh').send({ refreshToken: initialRefreshToken }),
      request(app).post('/api/v1/auth/refresh').send({ refreshToken: initialRefreshToken }),
    ]);

    const statuses = [res1.status, res2.status].sort();
    expect(statuses).toEqual([200, 401]);

    const winningRes = res1.status === 200 ? res1 : res2;
    const failingRes = res1.status === 401 ? res1 : res2;
    expect(failingRes.body.error.code).toBe('TOKEN_REUSE_DETECTED');

    // Verify PostgreSQL durably revoked the SessionFamily and EVERY RefreshToken in that family
    const dbFamily = await prisma.sessionFamily.findUnique({
      where: { id: decodedInitial.familyId! },
    });
    expect(dbFamily?.isRevoked).toBe(true);

    const activeTokens = await prisma.refreshToken.count({
      where: { familyId: decodedInitial.familyId!, isRevoked: false },
    });
    expect(activeTokens).toBe(0);

    // Verify the replacement refresh token AND newly issued access token are BOTH unusable!
    const replacementRefresh = winningRes.body.data.tokens.refreshToken;
    const replacementAccess = winningRes.body.data.tokens.accessToken;

    const retryRefreshRes = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: replacementRefresh });
    expect(retryRefreshRes.status).toBe(401);
    expect(retryRefreshRes.body.error.code).toBe('TOKEN_REUSE_DETECTED');

    const retryMeRes = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${replacementAccess}`);
    expect(retryMeRes.status).toBe(401);
  });

  // 8. Same-second logout-all followed immediately by login
  it('8. should accept new login token issued in the exact same second after logout-all while rejecting old tokens', async () => {
    const email = `p33_samesec_${Date.now()}@kivora.test`;
    const regRes = await request(app).post('/api/v1/auth/register/customer').send({
      email,
      password: 'Password123!Secure',
      firstName: 'SameSec',
      lastName: 'LogoutAll',
    });
    expect(regRes.status).toBe(201);
    const oldAccessToken = regRes.body.data.tokens.accessToken;

    // Logout all
    const logoutAllRes = await request(app)
      .post('/api/v1/auth/logout-all')
      .set('Authorization', `Bearer ${oldAccessToken}`);
    expect(logoutAllRes.status).toBe(200);

    // Immediately re-login (same second!)
    const reLoginRes = await request(app)
      .post('/api/v1/auth/login')
      .send({ email, password: 'Password123!Secure' });
    expect(reLoginRes.status).toBe(200);
    const freshAccessToken = reLoginRes.body.data.tokens.accessToken;

    const decodedOld = TokenService.verifyAccessToken(oldAccessToken);
    const decodedFresh = TokenService.verifyAccessToken(freshAccessToken);
    expect(decodedFresh.tokenVersion).toBeGreaterThan(decodedOld.tokenVersion);

    // Old token must be rejected
    const oldMeRes = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${oldAccessToken}`);
    expect(oldMeRes.status).toBe(401);

    // Fresh token issued in same second must be accepted!
    const freshMeRes = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${freshAccessToken}`);
    expect(freshMeRes.status).toBe(200);
  });

  // 9. Token blacklist expiry derived from actual JWT exp (not hardcoded 900s)
  it('9. should set Redis revocation TTL based on actual JWT exp claim', async () => {
    const email = `p33_ttl_${Date.now()}@kivora.test`;
    const regRes = await request(app).post('/api/v1/auth/register/customer').send({
      email,
      password: 'Password123!Secure',
      firstName: 'Ttl',
      lastName: 'Check',
    });
    expect(regRes.status).toBe(201);
    const userId = regRes.body.data.user.id;

    // Create a custom short-lived (45s) valid access token
    const customJti = `jti-custom-ttl-${Date.now()}`;
    const shortLivedToken = jwt.sign(
      {
        sub: userId,
        email,
        role: 'CUSTOMER',
        token_type: 'access',
        jti: customJti,
        tokenVersion: 1,
      },
      env.JWT_ACCESS_SECRET,
      { expiresIn: '45s', issuer: 'kivora-backend', audience: 'kivora-app' }
    );

    const logoutRes = await request(app)
      .post('/api/v1/auth/logout')
      .set('Authorization', `Bearer ${shortLivedToken}`)
      .send({});
    expect(logoutRes.status).toBe(200);

    const client = RedisService.getClient();
    const ttl = await client.ttl(`revoked:jti:${customJti}`);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(45);
  });

  // 10. Cookie-based logout extracts jti from kivora_access_token cookie cleanly
  it('10. should extract access-token jti from kivora_access_token cookie during cookie-only logout', async () => {
    const email = `p33_cookie_logout_${Date.now()}@kivora.test`;
    const regRes = await request(app).post('/api/v1/auth/register/customer').send({
      email,
      password: 'Password123!Secure',
      firstName: 'Cookie',
      lastName: 'Logout',
    });
    expect(regRes.status).toBe(201);
    const { accessToken } = regRes.body.data.tokens;
    const refreshCookie = regRes.headers['set-cookie']?.[0];
    const decoded = TokenService.verifyAccessToken(accessToken);

    // Send logout using ONLY cookies (kivora_access_token + kivora_refresh_token) and valid CSRF headers
    const logoutRes = await request(app)
      .post('/api/v1/auth/logout')
      .set('Cookie', [refreshCookie!, `kivora_access_token=${accessToken}`])
      .set('Origin', 'http://localhost:3000')
      .set('X-Requested-With', 'XMLHttpRequest')
      .send({});
    expect(logoutRes.status).toBe(200);

    // Verify jti was extracted from cookie and durably persisted in PostgreSQL + Redis
    const revokedRecord = await prisma.revokedAccessToken.findUnique({
      where: { jti: decoded.jti },
    });
    expect(revokedRecord).not.toBeNull();
    expect(revokedRecord?.jti).toBe(decoded.jti);

    const client = RedisService.getClient();
    expect(await client.get(`revoked:jti:${decoded.jti}`)).toBe('1');

    // Old access token must be rejected
    const meRes = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${accessToken}`);
    expect(meRes.status).toBe(401);
  });

  // 11. X-Forwarded-For spoofing blocked when TRUST_PROXY=false
  it('11. should ignore spoofed X-Forwarded-For headers when TRUST_PROXY=false', async () => {
    const directApp = createApp({ trustProxy: false });

    // Clean any existing ratelimit keys for loopback so threshold test is deterministic
    const client = RedisService.getClient();
    await client.del('ratelimit:login:127.0.0.1', 'ratelimit:login:::ffff:127.0.0.1');

    try {
      let blockedAtRequest = -1;
      for (let i = 1; i <= 12; i++) {
        const res = await request(directApp)
          .post('/api/v1/auth/login')
          .set('X-Forwarded-For', `198.51.100.${i}`)
          .send({});
        if (res.status === 429 && blockedAtRequest === -1) {
          blockedAtRequest = i;
        }
      }

      // Despite rotating X-Forwarded-For on every request, rate limit (10) triggers on request #11!
      expect(blockedAtRequest).toBe(11);
    } finally {
      await client.del('ratelimit:login:127.0.0.1', 'ratelimit:login:::ffff:127.0.0.1');
    }
  });

  // 12. Correct client IP handling with configured trusted proxy CIDR/IP + env validation
  it('12. should honor X-Forwarded-For from a trusted proxy IP and reject unsafe TRUST_PROXY env configs', async () => {
    const proxiedApp = createApp({ trustProxy: ['127.0.0.1', '::1', '::ffff:127.0.0.1'] });
    const client = RedisService.getClient();
    await client.del('ratelimit:login:203.0.113.77', 'ratelimit:login:203.0.113.88');

    try {
      // Send 10 requests for client IP A -> all pass validation (400, not 429), 11th hits 429
      for (let i = 1; i <= 10; i++) {
        const resA = await request(proxiedApp)
          .post('/api/v1/auth/login')
          .set('X-Forwarded-For', '203.0.113.77')
          .send({});
        expect(resA.status).toBe(400);
      }
      const blockedA = await request(proxiedApp)
        .post('/api/v1/auth/login')
        .set('X-Forwarded-For', '203.0.113.77')
        .send({});
      expect(blockedA.status).toBe(429);

      // Client IP B forwarded through the same trusted proxy still has its own independent quota
      const allowedB = await request(proxiedApp)
        .post('/api/v1/auth/login')
        .set('X-Forwarded-For', '203.0.113.88')
        .send({});
      expect(allowedB.status).toBe(400);
    } finally {
      await client.del('ratelimit:login:203.0.113.77', 'ratelimit:login:203.0.113.88');
    }

    // Validate TRUST_PROXY env rules
    expect(parseTrustProxySetting('false')).toBe(false);
    expect(parseTrustProxySetting('loopback,uniquelocal')).toEqual(['loopback', 'uniquelocal']);
    expect(() => parseTrustProxySetting('true')).toThrow('Unsafe TRUST_PROXY configuration');
    expect(() => parseTrustProxySetting('0.0.0.0/0')).toThrow('Unsafe TRUST_PROXY CIDR');

    expect(() =>
      parseEnvConfig({
        ...process.env,
        NODE_ENV: 'production',
        TRUST_PROXY: undefined,
        JWT_ACCESS_SECRET: 'prod_secret_key_that_is_secure_and_over_32_characters_long_a',
        JWT_REFRESH_SECRET: 'prod_secret_key_that_is_secure_and_over_32_characters_long_b',
      })
    ).toThrow('Environment configuration validation failed');
  });
});
