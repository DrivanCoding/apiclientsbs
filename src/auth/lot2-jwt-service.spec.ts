import { UnauthorizedException } from '@nestjs/common';
import * as jwt from 'jsonwebtoken';
import { TransactionsController } from '../transactions/transactions.controller';
import {
  resolveAccessJwtSecret,
  resolveServiceJwtSecret,
  timingSafeTokenEquals,
} from './jwt-config.util';
import { JwtStrategy } from './jwt.strategy';

describe('Lot 2 — JWT Secrets, Channel Separation & Timing-Safe Sync Token', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('rejects missing, default "change-me", or short JWT secrets in production', () => {
    process.env.NODE_ENV = 'production';
    delete process.env.JWT_ACCESS_SECRET;
    delete process.env.JWT_SECRET;
    expect(() => resolveAccessJwtSecret()).toThrow();

    process.env.JWT_ACCESS_SECRET = 'change-me';
    expect(() => resolveAccessJwtSecret()).toThrow();

    process.env.JWT_ACCESS_SECRET = 'too-short-secret';
    expect(() => resolveAccessJwtSecret()).toThrow();

    process.env.JWT_ACCESS_SECRET = 'A'.repeat(32);
    expect(resolveAccessJwtSecret()).toBe('A'.repeat(32));
  });

  it('never falls back to "change-me" in non-production environments', () => {
    process.env.NODE_ENV = 'development';
    delete process.env.JWT_ACCESS_SECRET;
    delete process.env.JWT_SECRET;
    const resolved = resolveAccessJwtSecret();
    expect(resolved).not.toBe('change-me');
    expect(resolved.length).toBeGreaterThanOrEqual(32);
  });

  it('verifies service tokens with SBS_SERVICE_JWT_SECRET and rejects forging via JWT_ACCESS_SECRET', async () => {
    process.env.NODE_ENV = 'production';
    process.env.JWT_ACCESS_SECRET = 'UserSecretKey_AtLeast32Chars_123456';
    process.env.SBS_SERVICE_JWT_SECRET = 'ServiceSecretKey_AtLeast32Chars_789';
    process.env.SBS_JWT_ISSUER = 'collectapp';
    process.env.SBS_JWT_AUDIENCE = 'sbsclient';

    expect(resolveServiceJwtSecret()).toBe(process.env.SBS_SERVICE_JWT_SECRET);

    const strategy = new JwtStrategy() as unknown as {
      _secretOrKeyProvider: (
        req: unknown,
        token: string,
        done: (err: unknown, secret?: string) => void,
      ) => void;
      validate: (payload: Record<string, unknown>) => Promise<unknown>;
    };

    const forgedToken = jwt.sign(
      {
        sub: 'collectapp-service',
        accountType: 'admin',
        roles: ['SERVICE', 'ADMIN'],
        iss: 'collectapp',
        aud: 'sbsclient',
        jti: 'jti-forged-1',
      },
      process.env.JWT_ACCESS_SECRET,
      { algorithm: 'HS256', expiresIn: '5m' },
    );

    const providedSecretForService = await new Promise<string>((resolve, reject) => {
      strategy._secretOrKeyProvider({}, forgedToken, (err, secret) => {
        if (err) reject(err);
        else resolve(secret ?? '');
      });
    });

    expect(providedSecretForService).toBe(process.env.SBS_SERVICE_JWT_SECRET);
    expect(() =>
      jwt.verify(forgedToken, providedSecretForService),
    ).toThrow();

    const validPayload = {
      sub: 'collectapp-service',
      accountType: 'admin',
      roles: ['SERVICE', 'ADMIN'],
      login: 'collectapp-service',
      iss: 'collectapp',
      aud: 'sbsclient',
      jti: 'jti-unique-1',
      exp: Math.floor(Date.now() / 1000) + 120,
    };

    await expect(strategy.validate(validPayload)).resolves.toMatchObject({
      accountType: 'admin',
      roles: ['SERVICE', 'ADMIN'],
    });

    // Replay of the exact same jti must be rejected
    await expect(strategy.validate(validPayload)).rejects.toThrow(
      UnauthorizedException,
    );

    // Wrong issuer/audience must be rejected
    await expect(
      strategy.validate({
        ...validPayload,
        jti: 'jti-unique-2',
        aud: 'wrong-audience',
      }),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('compares x-server-sync-token in constant time on TransactionsController', () => {
    expect(timingSafeTokenEquals('secret-token-123', 'secret-token-123')).toBe(
      true,
    );
    expect(timingSafeTokenEquals('secret-token-123', 'secret-token-124')).toBe(
      false,
    );
    expect(timingSafeTokenEquals('', 'secret-token-123')).toBe(false);

    process.env.CORE_SYNC_TOKEN = 'ValidCoreSyncToken_32Chars_MinLength';
    const service = { syncCollecteNotification: jest.fn().mockResolvedValue({ ok: true }) };
    const controller = new TransactionsController(service as never);

    expect(() =>
      controller.syncCollecteNotification({} as never, 'wrong-token'),
    ).toThrow(UnauthorizedException);
    expect(
      controller.syncCollecteNotification(
        {} as never,
        'ValidCoreSyncToken_32Chars_MinLength',
      ),
    ).resolves.toEqual({ ok: true });
  });
});
