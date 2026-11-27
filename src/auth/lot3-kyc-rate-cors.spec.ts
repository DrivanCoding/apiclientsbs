import 'reflect-metadata';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { promises as fs } from 'fs';
import { join } from 'path';
import { PreouvertureUploadsController } from '../admin/preouverture-uploads.controller';
import { AdminRoleGuard } from './admin-role.guard';
import {
  createRateLimiterMiddleware,
  InMemoryRateLimiter,
  resolveCorsOptions,
  securityHeadersMiddleware,
} from './http-security.util';
import { JwtAuthGuard } from './jwt-auth.guard';

describe('Lot 3 — Protected KYC Uploads, Rate-Limiting, Security Headers & CORS', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('guards PreouvertureUploadsController with JwtAuthGuard and AdminRoleGuard', () => {
    const guards =
      Reflect.getMetadata(GUARDS_METADATA, PreouvertureUploadsController) ?? [];
    expect(guards).toEqual([JwtAuthGuard, AdminRoleGuard]);
  });

  it('rejects path traversal and unsafe extensions on KYC preouverture uploads', async () => {
    const controller = new PreouvertureUploadsController();
    const res = { set: jest.fn(), sendFile: jest.fn() };

    await expect(
      controller.getDocument('../.env', res as never),
    ).rejects.toThrow(BadRequestException);
    await expect(
      controller.getDocument('shell.php', res as never),
    ).rejects.toThrow(BadRequestException);
    await expect(
      controller.getDocument('missing-doc-999.png', res as never),
    ).rejects.toThrow(NotFoundException);
  });

  it('serves a valid KYC upload with nosniff and private no-store headers', async () => {
    const uploadDir = join(process.cwd(), 'uploads', 'preouverture');
    await fs.mkdir(uploadDir, { recursive: true });
    const testFileName = `lot3-test-${Date.now()}.png`;
    const testFilePath = join(uploadDir, testFileName);
    await fs.writeFile(testFilePath, Buffer.from([0x89, 0x50, 0x4e, 0x47]));

    try {
      const controller = new PreouvertureUploadsController();
      const res = { set: jest.fn(), sendFile: jest.fn() };
      await controller.getDocument(testFileName, res as never);
      expect(res.set).toHaveBeenCalledWith({
        'Content-Type': 'image/png',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, no-store',
      });
      expect(res.sendFile).toHaveBeenCalledWith(testFilePath);
    } finally {
      await fs.unlink(testFilePath).catch(() => undefined);
    }
  });

  it('rate-limits sensitive auth/PIN routes with HTTP 429', () => {
    const limiter = new InMemoryRateLimiter();
    const middleware = createRateLimiterMiddleware(limiter);
    const next = jest.fn();

    for (let i = 0; i < 10; i++) {
      const res = {
        setHeader: jest.fn(),
        status: jest.fn().mockReturnThis(),
        json: jest.fn(),
      };
      middleware(
        {
          method: 'POST',
          originalUrl: '/auth/login',
          headers: {},
          ip: '203.0.113.10',
        } as never,
        res as never,
        next,
      );
      expect(res.status).not.toHaveBeenCalled();
    }
    expect(next).toHaveBeenCalledTimes(10);

    const blockedRes = {
      setHeader: jest.fn(),
      status: jest.fn().mockReturnThis(),
      json: jest.fn(),
    };
    middleware(
      {
        method: 'POST',
        originalUrl: '/auth/login',
        headers: {},
        ip: '203.0.113.10',
      } as never,
      blockedRes as never,
      next,
    );
    expect(blockedRes.setHeader).toHaveBeenCalledWith(
      'Retry-After',
      expect.any(String),
    );
    expect(blockedRes.status).toHaveBeenCalledWith(429);
  });

  it('sets HTTP security headers and restricts CORS in production', () => {
    const headers: Record<string, string> = {};
    const res = {
      removeHeader: jest.fn(),
      setHeader: (k: string, v: string) => {
        headers[k] = v;
      },
    };
    const next = jest.fn();
    securityHeadersMiddleware(
      {
        secure: false,
        headers: { 'x-forwarded-proto': 'https' },
      } as never,
      res as never,
      next,
    );
    expect(headers['X-Content-Type-Options']).toBe('nosniff');
    expect(headers['X-Frame-Options']).toBe('DENY');
    expect(headers['Referrer-Policy']).toBe('no-referrer');
    expect(headers['Strict-Transport-Security']).toContain('max-age=');
    expect(next).toHaveBeenCalledTimes(1);

    process.env.NODE_ENV = 'production';
    process.env.CORS_ALLOWED_ORIGINS = '*';
    expect(resolveCorsOptions().origin).toBe(false);

    process.env.CORS_ALLOWED_ORIGINS = 'https://admin.sbs.example';
    expect(resolveCorsOptions().origin).toEqual(['https://admin.sbs.example']);
  });
});
