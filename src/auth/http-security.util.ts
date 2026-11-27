import type { CorsOptions } from '@nestjs/common/interfaces/external/cors-options.interface';
import type { NextFunction, Request, Response } from 'express';
import { isProductionEnv } from './jwt-config.util';

type RateBucket = {
  count: number;
  resetAt: number;
};

type RateRule = {
  id: string;
  method: string;
  pattern: RegExp;
  limit: number;
  windowMs: number;
};

const SENSITIVE_RATE_RULES: RateRule[] = [
  {
    id: 'auth-client-login',
    method: 'POST',
    pattern: /^\/auth\/login\/?$/,
    limit: 10,
    windowMs: 60_000,
  },
  {
    id: 'auth-admin-login',
    method: 'POST',
    pattern: /^\/auth\/admin\/login\/?$/,
    limit: 10,
    windowMs: 60_000,
  },
  {
    id: 'compte-verify-pin',
    method: 'POST',
    pattern: /^\/comptes\/\d+\/verify-pin\/?$/,
    limit: 10,
    windowMs: 60_000,
  },
  {
    id: 'compte-pin-otp',
    method: 'POST',
    pattern: /^\/comptes\/pin\/(request-otp|confirm)\/?$/,
    limit: 8,
    windowMs: 60_000,
  },
  {
    id: 'preouverture',
    method: 'POST',
    pattern: /^\/transactions\/preouverture\/?$/,
    limit: 20,
    windowMs: 60_000,
  },
];

export class InMemoryRateLimiter {
  private readonly buckets = new Map<string, RateBucket>();

  consume(
    key: string,
    limit: number,
    windowMs: number,
    now = Date.now(),
  ): { allowed: boolean; retryAfterSeconds: number } {
    if (this.buckets.size > 5000) {
      for (const [entryKey, bucket] of this.buckets.entries()) {
        if (bucket.resetAt <= now) {
          this.buckets.delete(entryKey);
        }
      }
    }

    const current = this.buckets.get(key);
    if (!current || current.resetAt <= now) {
      this.buckets.set(key, { count: 1, resetAt: now + windowMs });
      return { allowed: true, retryAfterSeconds: 0 };
    }

    if (current.count >= limit) {
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((current.resetAt - now) / 1000),
      );
      return { allowed: false, retryAfterSeconds };
    }

    current.count += 1;
    return { allowed: true, retryAfterSeconds: 0 };
  }
}

export function matchSensitiveRateRule(
  method: string,
  path: string,
): RateRule | null {
  const normalizedMethod = String(method || '').toUpperCase();
  const normalizedPath = String(path || '').split('?')[0] || '/';
  return (
    SENSITIVE_RATE_RULES.find(
      (rule) =>
        rule.method === normalizedMethod && rule.pattern.test(normalizedPath),
    ) ?? null
  );
}

function clientIpFromRequest(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim() !== '') {
    return forwarded.split(',')[0].trim();
  }
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

export function createRateLimiterMiddleware(
  limiter = new InMemoryRateLimiter(),
) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const rule = matchSensitiveRateRule(req.method, req.originalUrl || req.url);
    if (!rule) {
      next();
      return;
    }

    const ip = clientIpFromRequest(req);
    const result = limiter.consume(
      `${rule.id}:${ip}`,
      rule.limit,
      rule.windowMs,
    );
    if (!result.allowed) {
      res.setHeader('Retry-After', String(result.retryAfterSeconds));
      res.status(429).json({
        statusCode: 429,
        message: 'Trop de requetes. Veuillez reessayer plus tard.',
      });
      return;
    }

    next();
  };
}

export function securityHeadersMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  res.removeHeader('X-Powered-By');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-XSS-Protection', '0');
  res.setHeader(
    'Permissions-Policy',
    'geolocation=(), microphone=(), camera=()',
  );

  if (
    req.secure ||
    String(req.headers['x-forwarded-proto'] || '').toLowerCase() === 'https'
  ) {
    res.setHeader(
      'Strict-Transport-Security',
      'max-age=31536000; includeSubDomains',
    );
  }

  next();
}

export function resolveCorsOptions(): CorsOptions {
  const rawOrigins = String(process.env.CORS_ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item !== '' && item !== '*');

  if (isProductionEnv()) {
    return {
      origin: rawOrigins.length > 0 ? rawOrigins : false,
      credentials: false,
      methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: [
        'Content-Type',
        'Authorization',
        'x-server-sync-token',
      ],
    };
  }

  return {
    origin:
      rawOrigins.length > 0
        ? rawOrigins
        : [/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i],
    credentials: false,
    methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'x-server-sync-token',
    ],
  };
}
