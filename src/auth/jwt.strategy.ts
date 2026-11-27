import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import {
  isProductionEnv,
  resolveAccessJwtSecret,
  resolveServiceAudience,
  resolveServiceIssuer,
  resolveServiceJwtSecret,
} from './jwt-config.util';

type JwtPayload = {
  sub: number | string;
  email?: string;
  login?: string;
  accountType?: 'admin' | 'client';
  role?: string;
  roles?: string[];
  idag?: number;
  nom?: string;
  prenom?: string;
  iss?: string;
  aud?: string;
  jti?: string;
  iat?: number;
  exp?: number;
};

function decodeUnverifiedClaims(rawJwtToken: string): Partial<JwtPayload> | null {
  const parts = String(rawJwtToken || '').split('.');
  if (parts.length !== 3) {
    return null;
  }
  try {
    const json = Buffer.from(parts[1], 'base64url').toString('utf8');
    const parsed = JSON.parse(json) as unknown;
    return parsed && typeof parsed === 'object'
      ? (parsed as Partial<JwtPayload>)
      : null;
  } catch {
    return null;
  }
}

function isServiceTokenClaims(claims: Partial<JwtPayload> | null): boolean {
  if (!claims) {
    return false;
  }
  const roles = Array.isArray(claims.roles)
    ? claims.roles.map((r) => String(r).toUpperCase())
    : [];
  return (
    claims.sub === 'collectapp-service' ||
    claims.login === 'collectapp-service' ||
    roles.includes('SERVICE') ||
    claims.iss === resolveServiceIssuer()
  );
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  private readonly seenServiceJtis = new Map<string, number>();

  constructor() {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKeyProvider: (
        _request: unknown,
        rawJwtToken: string,
        done: (err: unknown, secret?: string) => void,
      ) => {
        try {
          const claims = decodeUnverifiedClaims(rawJwtToken);
          if (isServiceTokenClaims(claims)) {
            const serviceSecret = resolveServiceJwtSecret();
            if (serviceSecret) {
              return done(null, serviceSecret);
            }
            if (isProductionEnv()) {
              return done(
                new UnauthorizedException(
                  'Secret JWT service SBS non configure',
                ),
              );
            }
          }
          return done(null, resolveAccessJwtSecret());
        } catch (error) {
          return done(error);
        }
      },
    });
  }

  async validate(payload: JwtPayload) {
    if (isServiceTokenClaims(payload)) {
      this.assertValidServiceClaims(payload);
      return {
        sub: payload.sub,
        iduser: 0,
        email: payload.email,
        login: payload.login ?? 'collectapp-service',
        accountType: 'admin',
        role: 'SERVICE',
        roles: ['SERVICE', 'ADMIN'],
      };
    }

    if (payload.accountType === 'admin') {
      return {
        sub: payload.sub,
        iduser: payload.sub,
        email: payload.email,
        login: payload.login,
        accountType: 'admin',
        role: payload.role ?? 'ADMIN',
        roles: payload.roles ?? ['ADMIN'],
        idag: payload.idag,
        nom: payload.nom,
        prenom: payload.prenom,
      };
    }

    return {
      sub: payload.sub,
      idclient: payload.sub,
      email: payload.email,
      accountType: 'client',
      roles: payload.roles ?? ['CLIENT'],
    };
  }

  private assertValidServiceClaims(payload: JwtPayload): void {
    if (
      payload.iss !== resolveServiceIssuer() ||
      payload.aud !== resolveServiceAudience()
    ) {
      throw new UnauthorizedException('Emetteur ou audience service invalide');
    }

    const jti = typeof payload.jti === 'string' ? payload.jti.trim() : '';
    if (isProductionEnv() && !jti) {
      throw new UnauthorizedException('Identifiant jti manquant sur le jeton service');
    }

    if (jti) {
      const now = Math.floor(Date.now() / 1000);
      for (const [key, expiresAt] of this.seenServiceJtis.entries()) {
        if (expiresAt <= now) {
          this.seenServiceJtis.delete(key);
        }
      }
      if (this.seenServiceJtis.has(jti)) {
        throw new UnauthorizedException('Jeton service deja utilise');
      }
      const exp = Number(payload.exp ?? now + 900);
      this.seenServiceJtis.set(jti, exp);
    }
  }
}
