import { Controller, Get } from '@nestjs/common';
import { AllowOutdatedApp, Public } from './common/request.js';
import { PrismaService } from './db/prisma.service.js';

@Controller('health')
@AllowOutdatedApp()
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  @Public()
  @Get()
  async health() {
    await this.prisma.client.$queryRaw`SELECT 1`;
    return { status: 'ok' };
  }
}
