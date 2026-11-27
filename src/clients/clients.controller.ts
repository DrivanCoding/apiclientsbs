import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  assertAdminOrOwner,
  AuthenticatedActor,
  isAdminUser,
  sanitizeClientSelfUpdatePayload,
} from '../auth/access-control.util';
import { AdminRoleGuard } from '../auth/admin-role.guard';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Client } from '../entities/client.entity';
import { ClientsService } from './clients.service';

@Controller('clients')
export class ClientsController {
  constructor(private readonly service: ClientsService) {}

  @Post()
  @UseGuards(JwtAuthGuard, AdminRoleGuard)
  create(@Body() payload: Partial<Client>) {
    return this.service.create(payload);
  }

  @Get()
  @UseGuards(JwtAuthGuard, AdminRoleGuard)
  findAll() {
    return this.service.findAll();
  }

  @Get(':id')
  @UseGuards(JwtAuthGuard)
  findOne(
    @Param('id', ParseIntPipe) id: number,
    @Req() req: { user?: AuthenticatedActor },
  ) {
    assertAdminOrOwner(req.user, id, 'Acces non autorise a ce profil client');
    return this.service.findOne(id);
  }

  @Patch(':id')
  @UseGuards(JwtAuthGuard)
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() payload: Partial<Client>,
    @Req() req: { user?: AuthenticatedActor },
  ) {
    assertAdminOrOwner(
      req.user,
      id,
      'Acces non autorise a la modification de ce client',
    );
    const safePayload = isAdminUser(req.user)
      ? payload
      : sanitizeClientSelfUpdatePayload(payload as Record<string, unknown>);
    return this.service.update(id, safePayload);
  }

  @Delete(':id')
  @UseGuards(JwtAuthGuard, AdminRoleGuard)
  remove(@Param('id', ParseIntPipe) id: number) {
    return this.service.remove(id);
  }
}
