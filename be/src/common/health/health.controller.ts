import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { PrismaService } from '../prisma/prisma.service';
import { ApiEnvelope, ApiErrorEnvelope } from '../swagger/envelope';
import { HealthResponseDto } from './health.response.dto';

@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @ApiOperation({ summary: '서버와 DB 연결 확인' })
  @ApiEnvelope(HealthResponseDto, { description: 'DB 질의까지 성공했다' })
  @ApiErrorEnvelope(500, 'DB 에 연결하지 못했다')
  async check(): Promise<HealthResponseDto> {
    await this.prisma.$queryRaw`SELECT 1`;
    return { db: 'ok' };
  }
}
