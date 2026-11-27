import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { AuthenticatedActor, isAdminUser } from './access-control.util';

type AuthenticatedRequest = {
  user?: AuthenticatedActor;
};

@Injectable()
export class AdminRoleGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (!isAdminUser(request.user)) {
      throw new ForbiddenException('Acces reserve aux administrateurs');
    }
    return true;
  }
}
