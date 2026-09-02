import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../auth/public.decorator';
import { PrismaService } from '../prisma/prisma.service';
import { ApiEnvelope, ApiErrorEnvelope } from '../swagger/envelope';
import { HealthResponseDto } from './health.response.dto';

@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  // 모니터링과 배포 스크립트가 토큰 없이 부른다. 인증을 걸면 헬스체크가
  // 서버 상태가 아니라 토큰 상태를 재게 된다 (S15P21A503-171).
  @Public()
  @Get()
  @ApiOperation({ summary: '서버와 DB 연결 확인' })
  @ApiEnvelope(HealthResponseDto, { description: 'DB 질의까지 성공했다' })
  @ApiErrorEnvelope(500, 'DB 에 연결하지 못했다')
  async check(): Promise<HealthResponseDto> {
    await this.prisma.$queryRaw`SELECT 1`;
    return { db: 'ok' };
  }
}
