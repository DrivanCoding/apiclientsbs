import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { Response } from 'express';
import {
  assertAdminOrOwner,
  AuthenticatedActor,
  isAdminUser,
} from '../auth/access-control.util';
import { AdminRoleGuard } from '../auth/admin-role.guard';
import { Compte } from '../entities/compte.entity';
import { ComptesService } from './comptes.service';
import { ConfirmPinSetupDto } from './dto/confirm-pin-setup.dto';
import { RequestPinOtpDto } from './dto/request-pin-otp.dto';
import { VerifyComptePinDto } from './dto/verify-compte-pin.dto';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';

@Controller('comptes')
export class ComptesController {
  constructor(private readonly service: ComptesService) {}

  @Post()
  @UseGuards(JwtAuthGuard, AdminRoleGuard)
  create(@Body() payload: Partial<Compte>) {
    return this.service.create(payload);
  }

  @Get('client/:id')
  @UseGuards(JwtAuthGuard)
  findByClient(
    @Param('id', ParseIntPipe) id: number,
    @Req() req: { user?: AuthenticatedActor },
  ) {
    assertAdminOrOwner(
      req.user,
      id,
      'Acces non autorise aux comptes de ce client',
    );
    return this.service.findByClient(id);
  }

  @Get('agence/:id')
  @UseGuards(JwtAuthGuard, AdminRoleGuard)
  findByAgence(@Param('id', ParseIntPipe) id: number) {
    return this.service.findByAgence(id);
  }

  @Get()
  @UseGuards(JwtAuthGuard, AdminRoleGuard)
  findAll() {
    return this.service.findAll();
  }

  @Get(':id')
  @UseGuards(JwtAuthGuard)
  async findOne(
    @Param('id', ParseIntPipe) id: number,
    @Req() req: { user?: AuthenticatedActor },
  ) {
    const compte = await this.service.findOne(id);
    if (!isAdminUser(req.user)) {
      const idclient = this.authenticatedClientId(req);
      if (!compte || Number(compte.idclient) !== idclient) {
        throw new ForbiddenException('Acces non autorise a ce compte');
      }
    }
    return compte;
  }

  @Get(':id/releve')
  @UseGuards(JwtAuthGuard)
  async getReleve(
    @Param('id', ParseIntPipe) id: number,
    @Query('date_debut') dateDebut: string,
    @Query('date_fin') dateFin: string,
    @Req() req: { user?: { idclient?: number } },
    @Res() res: Response,
  ) {
    const idclient = Number(req.user?.idclient || 0);

    if (dateDebut && dateFin) {
      const start = new Date(dateDebut);
      const end = new Date(dateFin);
      const diffTime = Math.abs(end.getTime() - start.getTime());
      const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
      if (diffDays > 30) {
        throw new BadRequestException('La période ne doit pas dépasser 30 jours.');
      }
    }

    const pdfBuffer = await this.service.getRelevePdf(
      id,
      idclient,
      dateDebut,
      dateFin,
    );

    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="releve_compte_${id}.pdf"`,
      'Content-Length': pdfBuffer.length,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(pdfBuffer);
  }

  @Post(':id/verify-pin')
  @UseGuards(JwtAuthGuard)
  verifyPin(
    @Param('id', ParseIntPipe) id: number,
    @Body() payload: VerifyComptePinDto,
    @Req() req: { user?: { idclient?: number } },
  ) {
    return this.service.verifyPinAndGetCompteDetail(id, {
      ...payload,
      idclient: this.authenticatedClientId(req),
    });
  }

  @Post('pin/request-otp')
  @UseGuards(JwtAuthGuard)
  requestPinOtp(
    @Body() payload: RequestPinOtpDto,
    @Req() req: { user?: { idclient?: number } },
  ) {
    return this.service.requestPinSetupOtp({
      ...payload,
      idclient: this.authenticatedClientId(req),
    });
  }

  @Post('pin/confirm')
  @UseGuards(JwtAuthGuard)
  confirmPin(
    @Body() payload: ConfirmPinSetupDto,
    @Req() req: { user?: { idclient?: number } },
  ) {
    return this.service.confirmPinSetup({
      ...payload,
      idclient: this.authenticatedClientId(req),
    });
  }

  @Patch(':id')
  @UseGuards(JwtAuthGuard, AdminRoleGuard)
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() payload: Partial<Compte>,
  ) {
    return this.service.update(id, payload);
  }

  @Delete(':id')
  @UseGuards(JwtAuthGuard, AdminRoleGuard)
  remove(@Param('id', ParseIntPipe) id: number) {
    return this.service.remove(id);
  }

  private authenticatedClientId(req: { user?: { idclient?: number } }) {
    const idclient = Number(req.user?.idclient || 0);
    if (idclient <= 0) {
      throw new UnauthorizedException('Client authentifie introuvable');
    }
    return idclient;
  }
}
