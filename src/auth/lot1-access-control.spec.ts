import 'reflect-metadata';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { AdminController } from '../admin/admin.controller';
import { AgencesController } from '../agences/agences.controller';
import { ClientsController } from '../clients/clients.controller';
import { ClientsService } from '../clients/clients.service';
import { ComptesController } from '../comptes/comptes.controller';
import { NotificationsController } from '../notifications/notifications.controller';
import { TypecomptesController } from '../typecomptes/typecomptes.controller';
import { UsersController } from '../users/users.controller';
import { UsersService } from '../users/users.service';
import { AdminRoleGuard } from './admin-role.guard';
import { AuthService } from './auth.service';
import { JwtAuthGuard } from './jwt-auth.guard';

function getGuards(target: object, propertyKey?: string | symbol): unknown[] {
  if (propertyKey !== undefined) {
    return (
      Reflect.getMetadata(
        GUARDS_METADATA,
        (target as { prototype: Record<string | symbol, object> }).prototype[
          propertyKey
        ],
      ) ?? []
    );
  }
  return Reflect.getMetadata(GUARDS_METADATA, target) ?? [];
}

function mockExecutionContext(user: unknown): ExecutionContext {
  return {
    switchToHttp: () => ({
      getRequest: () => ({ user }),
    }),
  } as unknown as ExecutionContext;
}

describe('Lot 1 — Access Control, Anti-IDOR & Admin Auth Hardening', () => {
  describe('Controller guard metadata', () => {
    it('enforces JwtAuthGuard and AdminRoleGuard on AdminController and UsersController', () => {
      expect(getGuards(AdminController)).toEqual([
        JwtAuthGuard,
        AdminRoleGuard,
      ]);
      expect(getGuards(UsersController)).toEqual([
        JwtAuthGuard,
        AdminRoleGuard,
      ]);
    });

    it('keeps GET /agences and GET /typecomptes public for preouverture while guarding mutations', () => {
      for (const ctrl of [AgencesController, TypecomptesController]) {
        expect(getGuards(ctrl, 'findAll')).toEqual([]);
        expect(getGuards(ctrl, 'findOne')).toEqual([]);
        expect(getGuards(ctrl, 'create')).toEqual([
          JwtAuthGuard,
          AdminRoleGuard,
        ]);
        expect(getGuards(ctrl, 'update')).toEqual([
          JwtAuthGuard,
          AdminRoleGuard,
        ]);
        expect(getGuards(ctrl, 'remove')).toEqual([
          JwtAuthGuard,
          AdminRoleGuard,
        ]);
      }
    });

    it('enforces AdminRoleGuard on NotificationsController.broadcast', () => {
      expect(getGuards(NotificationsController, 'broadcast')).toEqual([
        JwtAuthGuard,
        AdminRoleGuard,
      ]);
    });

    it('guards admin vs client-scoped routes on ClientsController and ComptesController', () => {
      expect(getGuards(ClientsController, 'create')).toEqual([
        JwtAuthGuard,
        AdminRoleGuard,
      ]);
      expect(getGuards(ClientsController, 'findAll')).toEqual([
        JwtAuthGuard,
        AdminRoleGuard,
      ]);
      expect(getGuards(ClientsController, 'remove')).toEqual([
        JwtAuthGuard,
        AdminRoleGuard,
      ]);
      expect(getGuards(ClientsController, 'findOne')).toEqual([JwtAuthGuard]);
      expect(getGuards(ClientsController, 'update')).toEqual([JwtAuthGuard]);

      expect(getGuards(ComptesController, 'create')).toEqual([
        JwtAuthGuard,
        AdminRoleGuard,
      ]);
      expect(getGuards(ComptesController, 'findAll')).toEqual([
        JwtAuthGuard,
        AdminRoleGuard,
      ]);
      expect(getGuards(ComptesController, 'findByAgence')).toEqual([
        JwtAuthGuard,
        AdminRoleGuard,
      ]);
      expect(getGuards(ComptesController, 'update')).toEqual([
        JwtAuthGuard,
        AdminRoleGuard,
      ]);
      expect(getGuards(ComptesController, 'remove')).toEqual([
        JwtAuthGuard,
        AdminRoleGuard,
      ]);
      expect(getGuards(ComptesController, 'findByClient')).toEqual([
        JwtAuthGuard,
      ]);
      expect(getGuards(ComptesController, 'findOne')).toEqual([JwtAuthGuard]);
    });
  });

  describe('AdminRoleGuard', () => {
    const guard = new AdminRoleGuard();

    it('rejects authenticated clients', () => {
      expect(() =>
        guard.canActivate(
          mockExecutionContext({
            sub: 42,
            idclient: 42,
            accountType: 'client',
            roles: ['CLIENT'],
          }),
        ),
      ).toThrow(ForbiddenException);
    });

    it('allows admin and CBS service-admin tokens', () => {
      expect(
        guard.canActivate(
          mockExecutionContext({
            sub: 1,
            accountType: 'admin',
            roles: ['ADMIN'],
          }),
        ),
      ).toBe(true);
      expect(
        guard.canActivate(
          mockExecutionContext({
            sub: 'collectapp-service',
            accountType: 'admin',
            roles: ['SERVICE', 'ADMIN'],
          }),
        ),
      ).toBe(true);
    });
  });

  describe('ClientsController & ClientsService anti-IDOR', () => {
    const clientsService = {
      findOne: jest.fn(),
      update: jest.fn(),
    };
    const controller = new ClientsController(clientsService as never);
    const clientActor = {
      sub: 42,
      idclient: 42,
      accountType: 'client',
      roles: ['CLIENT'],
    };
    const adminActor = {
      sub: 1,
      iduser: 1,
      accountType: 'admin',
      roles: ['ADMIN'],
    };

    beforeEach(() => {
      clientsService.findOne.mockReset();
      clientsService.update.mockReset();
    });

    it('blocks IDOR read and update on another client profile', () => {
      expect(() => controller.findOne(99, { user: clientActor })).toThrow(
        ForbiddenException,
      );
      expect(() =>
        controller.update(
          99,
          { mot_de_passe: 'Secret123', is_first_login: 0 },
          { user: clientActor },
        ),
      ).toThrow(ForbiddenException);
      expect(clientsService.findOne).not.toHaveBeenCalled();
      expect(clientsService.update).not.toHaveBeenCalled();
    });

    it('blocks modifying sensitive fields during client self-update', () => {
      expect(() =>
        controller.update(
          42,
          { email: 'attacker@example.com' },
          { user: clientActor },
        ),
      ).toThrow(ForbiddenException);
      expect(clientsService.update).not.toHaveBeenCalled();
    });

    it('allows client first-login password setup on their own profile', async () => {
      clientsService.update.mockResolvedValue({ affected: 1 });
      await expect(
        controller.update(
          42,
          { mot_de_passe: 'NewPass123', is_first_login: 0 },
          { user: clientActor },
        ),
      ).resolves.toEqual({ affected: 1 });
      expect(clientsService.update).toHaveBeenCalledWith(42, {
        mot_de_passe: 'NewPass123',
        is_first_login: 0,
      });
    });

    it('allows admin to read and update any client profile', async () => {
      clientsService.findOne.mockResolvedValue({ idclient: 99 });
      clientsService.update.mockResolvedValue({ affected: 1 });
      await expect(controller.findOne(99, { user: adminActor })).resolves.toEqual({
        idclient: 99,
      });
      await expect(
        controller.update(99, { email: 'new@example.com' }, { user: adminActor }),
      ).resolves.toEqual({ affected: 1 });
    });

    it('strips password hashes from ClientsService & UsersService read responses', async () => {
      const clientRepo = {
        save: jest.fn().mockResolvedValue({
          idclient: 1,
          nom: 'Doe',
          mot_de_passe: '$2b$10$secret',
        }),
        find: jest.fn().mockResolvedValue([
          { idclient: 1, nom: 'Doe', mot_de_passe: '$2b$10$secret' },
        ]),
        findOneBy: jest.fn().mockResolvedValue({
          idclient: 1,
          nom: 'Doe',
          mot_de_passe: '$2b$10$secret',
        }),
      };
      const svc = new ClientsService(clientRepo as never);
      expect(await svc.findOne(1)).toEqual({ idclient: 1, nom: 'Doe' });
      expect(await svc.findAll()).toEqual([{ idclient: 1, nom: 'Doe' }]);
      expect(await svc.create({ nom: 'Doe' })).toEqual({
        idclient: 1,
        nom: 'Doe',
      });

      const userRepo = {
        find: jest.fn().mockResolvedValue([
          { iduser: 1, login: 'admin', password: '$2b$10$secret' },
        ]),
        findOneBy: jest.fn().mockResolvedValue({
          iduser: 1,
          login: 'admin',
          password: '$2b$10$secret',
        }),
      };
      const usersSvc = new UsersService(userRepo as never);
      expect(await usersSvc.findOne(1)).toEqual({ iduser: 1, login: 'admin' });
      expect(await usersSvc.findAll()).toEqual([{ iduser: 1, login: 'admin' }]);
    });
  });

  describe('ComptesController anti-IDOR', () => {
    const comptesService = {
      findByClient: jest.fn(),
      findOne: jest.fn(),
    };
    const controller = new ComptesController(comptesService as never);
    const clientActor = {
      sub: 42,
      idclient: 42,
      accountType: 'client',
      roles: ['CLIENT'],
    };
    const adminActor = {
      sub: 1,
      iduser: 1,
      accountType: 'admin',
      roles: ['ADMIN'],
    };

    beforeEach(() => {
      comptesService.findByClient.mockReset();
      comptesService.findOne.mockReset();
    });

    it('blocks reading accounts of another client', () => {
      expect(() => controller.findByClient(99, { user: clientActor })).toThrow(
        ForbiddenException,
      );
      expect(comptesService.findByClient).not.toHaveBeenCalled();
    });

    it('blocks reading an individual account belonging to another client', async () => {
      comptesService.findOne.mockResolvedValue({ idcompte: 200, idclient: 99 });
      await expect(
        controller.findOne(200, { user: clientActor }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('allows client to read their own accounts', async () => {
      comptesService.findByClient.mockResolvedValue([{ idcompte: 100 }]);
      comptesService.findOne.mockResolvedValue({ idcompte: 100, idclient: 42 });

      await expect(
        controller.findByClient(42, { user: clientActor }),
      ).resolves.toEqual([{ idcompte: 100 }]);
      await expect(
        controller.findOne(100, { user: clientActor }),
      ).resolves.toEqual({ idcompte: 100, idclient: 42 });
    });

    it('allows admin to read any account', async () => {
      comptesService.findByClient.mockResolvedValue([{ idcompte: 200 }]);
      comptesService.findOne.mockResolvedValue({ idcompte: 200, idclient: 99 });

      await expect(
        controller.findByClient(99, { user: adminActor }),
      ).resolves.toEqual([{ idcompte: 200 }]);
      await expect(
        controller.findOne(200, { user: adminActor }),
      ).resolves.toEqual({ idcompte: 200, idclient: 99 });
    });
  });

  describe('AuthService.validateAdmin', () => {
    it('rejects an invalid admin password and accepts valid $2b$/$2y$ hashes', async () => {
      const hash2b = await bcrypt.hash('CorrectPass123', 4);
      const hash2y = `$2y$${hash2b.slice(4)}`;
      const usersRepo = {
        findOne: jest
          .fn()
          .mockResolvedValueOnce({
            iduser: 1,
            login: 'admin',
            email: 'admin@sbs.test',
            password: hash2b,
          })
          .mockResolvedValueOnce({
            iduser: 1,
            login: 'admin',
            email: 'admin@sbs.test',
            password: hash2b,
          })
          .mockResolvedValueOnce({
            iduser: 1,
            login: 'admin',
            email: 'admin@sbs.test',
            password: hash2y,
          }),
      };

      const authService = new AuthService(
        {} as never,
        usersRepo as never,
        {} as never,
      );

      await expect(
        authService.validateAdmin('admin', 'WrongPassword'),
      ).resolves.toBeNull();
      await expect(
        authService.validateAdmin('admin', 'CorrectPass123'),
      ).resolves.toEqual({
        iduser: 1,
        login: 'admin',
        email: 'admin@sbs.test',
      });
      await expect(
        authService.validateAdmin('admin', 'CorrectPass123'),
      ).resolves.toEqual({
        iduser: 1,
        login: 'admin',
        email: 'admin@sbs.test',
      });
    });
  });
});
