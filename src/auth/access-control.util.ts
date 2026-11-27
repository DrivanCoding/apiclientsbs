import {
  BadRequestException,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';

export type AuthenticatedActor = {
  sub?: number;
  idclient?: number;
  iduser?: number;
  accountType?: string;
  roles?: unknown[];
};

const CLIENT_SELF_UPDATE_FIELDS = new Set(['mot_de_passe', 'is_first_login']);

/**
 * Checks whether the authenticated actor holds administrator privileges.
 */
export function isAdminUser(user?: AuthenticatedActor): boolean {
  const roles = (user?.roles || [])
    .filter((role): role is string => typeof role === 'string')
    .map((role) => role.toUpperCase());

  return user?.accountType === 'admin' || roles.includes('ADMIN');
}

/**
 * Ensures the authenticated actor is an administrator or the targeted client owner.
 */
export function assertAdminOrOwner(
  user: AuthenticatedActor | undefined,
  targetClientId: number,
  message = 'Acces non autorise a cette ressource client',
): void {
  if (!user) {
    throw new UnauthorizedException('Authentification requise');
  }

  if (isAdminUser(user)) {
    return;
  }

  const actorClientId = Number(user.idclient ?? user.sub ?? 0);
  if (actorClientId <= 0) {
    throw new UnauthorizedException('Client authentifie introuvable');
  }

  if (actorClientId !== Number(targetClientId)) {
    throw new ForbiddenException(message);
  }
}

/**
 * Restricts non-admin client self-updates strictly to first-login password setup.
 */
export function sanitizeClientSelfUpdatePayload(
  payload: Record<string, unknown> | undefined | null,
): { mot_de_passe?: string; is_first_login?: number } {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new BadRequestException('Charge utile invalide');
  }

  const keys = Object.keys(payload);
  if (keys.length === 0) {
    throw new BadRequestException('Aucune donnee a mettre a jour');
  }

  for (const key of keys) {
    if (!CLIENT_SELF_UPDATE_FIELDS.has(key)) {
      throw new ForbiddenException(
        `Modification du champ "${key}" non autorisee pour un client`,
      );
    }
  }

  const sanitized: { mot_de_passe?: string; is_first_login?: number } = {};

  if (payload.mot_de_passe !== undefined) {
    if (
      typeof payload.mot_de_passe !== 'string' ||
      payload.mot_de_passe.trim().length < 6
    ) {
      throw new BadRequestException(
        'Le mot de passe doit contenir au moins 6 caracteres',
      );
    }
    sanitized.mot_de_passe = payload.mot_de_passe.trim();
  }

  if (payload.is_first_login !== undefined) {
    const flag = Number(payload.is_first_login);
    if (flag !== 0 && flag !== 1) {
      throw new BadRequestException('Valeur is_first_login invalide');
    }
    sanitized.is_first_login = flag;
  }

  return sanitized;
}
