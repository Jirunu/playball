/**
 * @file health.controller.ts
 * @description 서버 프로세스 및 DB 연결 상태 확인 헬스체크 컨트롤러.
 */

import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../auth/public.decorator';
import { PrismaService } from '../prisma/prisma.service';
import { ApiEnvelope, ApiErrorEnvelope } from '../swagger/envelope';
import { HealthResponseDto } from './health.response.dto';

/**
 * 헬스체크 컨트롤러.
 * 서버 프로세스 및 데이터베이스 연결 상태를 검증하는 공개 헬스체크 엔드포인트를 제공한다.
 */
@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * 서버 및 DB 헬스체크 수행.
   * 모니터링 및 로드밸런서가 비인증으로 호출할 수 있도록 `@Public()`을 적용한다.
   *
   * @returns DB 연결 정상 확인 상태 ({ db: 'ok' })
   */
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
