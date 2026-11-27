import {
  BadRequestException,
  Controller,
  Get,
  NotFoundException,
  Param,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Response } from 'express';
import { constants as fsConstants, promises as fs } from 'fs';
import { extname, join, resolve, sep } from 'path';
import { AdminRoleGuard } from '../auth/admin-role.guard';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';

const SAFE_UPLOAD_MIME_TYPES: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.pdf': 'application/pdf',
};

@Controller('uploads/preouverture')
@UseGuards(JwtAuthGuard, AdminRoleGuard)
export class PreouvertureUploadsController {
  private readonly uploadRoot = resolve(
    join(process.cwd(), 'uploads', 'preouverture'),
  );

  @Get(':filename')
  async getDocument(
    @Param('filename') filename: string,
    @Res() res: Response,
  ): Promise<void> {
    const cleanName = String(filename || '').trim();
    if (!/^[A-Za-z0-9_.-]+$/.test(cleanName) || cleanName.includes('..')) {
      throw new BadRequestException('Nom de document invalide');
    }

    const extension = extname(cleanName).toLowerCase();
    const contentType = SAFE_UPLOAD_MIME_TYPES[extension];
    if (!contentType) {
      throw new BadRequestException('Type de document non autorise');
    }

    const resolvedPath = resolve(this.uploadRoot, cleanName);
    if (!resolvedPath.startsWith(`${this.uploadRoot}${sep}`)) {
      throw new BadRequestException('Chemin de document invalide');
    }

    try {
      await fs.access(resolvedPath, fsConstants.R_OK);
    } catch {
      throw new NotFoundException('Document introuvable');
    }

    res.set({
      'Content-Type': contentType,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
    });
    res.sendFile(resolvedPath);
  }
}
