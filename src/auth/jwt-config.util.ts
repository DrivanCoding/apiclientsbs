import { createHash, randomBytes, timingSafeEqual } from 'crypto';

const EPHEMERAL_DEV_SECRET = randomBytes(32).toString('hex');

export function isProductionEnv(): boolean {
  return (process.env.NODE_ENV ?? '').trim().toLowerCase() === 'production';
}

function assertStrongProductionSecret(secret: string, label: string): void {
  if (!secret || secret === 'change-me' || secret.length < 32) {
    throw new Error(
      `${label} invalide en production (requis, distinct de "change-me", >= 32 caracteres).`,
    );
  }
}

/**
 * Resolves the user/admin JWT signing secret, failing closed in production.
 */
export function resolveAccessJwtSecret(): string {
  const configured = (
    process.env.JWT_ACCESS_SECRET ??
    process.env.JWT_SECRET ??
    ''
  ).trim();

  if (isProductionEnv()) {
    assertStrongProductionSecret(configured, 'JWT_ACCESS_SECRET');
    return configured;
  }

  if (!configured || configured === 'change-me') {
    return EPHEMERAL_DEV_SECRET;
  }

  return configured;
}

/**
 * Resolves the dedicated CBS service-to-service JWT secret when configured.
 */
export function resolveServiceJwtSecret(): string {
  const configured = (
    process.env.SBS_SERVICE_JWT_SECRET ??
    process.env.SBS_JWT_SECRET ??
    ''
  ).trim();

  if (isProductionEnv() && configured !== '') {
    assertStrongProductionSecret(configured, 'SBS_SERVICE_JWT_SECRET');
  }

  return configured;
}

export function resolveServiceIssuer(): string {
  return (process.env.SBS_JWT_ISSUER ?? 'collectapp').trim() || 'collectapp';
}

export function resolveServiceAudience(): string {
  return (process.env.SBS_JWT_AUDIENCE ?? 'sbsclient').trim() || 'sbsclient';
}

/**
 * Constant-time token comparison using SHA-256 digests so lengths never leak.
 */
export function timingSafeTokenEquals(
  provided: string | undefined,
  expected: string | undefined,
): boolean {
  const left = (provided ?? '').trim();
  const right = (expected ?? '').trim();
  if (!left || !right) {
    return false;
  }
  const leftDigest = createHash('sha256').update(left, 'utf8').digest();
  const rightDigest = createHash('sha256').update(right, 'utf8').digest();
  return timingSafeEqual(leftDigest, rightDigest);
}
