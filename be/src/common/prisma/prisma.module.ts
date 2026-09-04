/**
 * @file PrismaModule
 * @description PrismaService 단일 인스턴스 공유 및 데이터베이스 접근 의존성을 명시하는 모듈
 */

import { Module } from '@nestjs/common';
import { PrismaService } from './prisma.service';

/**
 * Prisma 클라이언트 커넥션 풀을 모듈 단위로 공유하기 위한 래퍼 모듈.
 *
 * 각 도메인 모듈에서 개별적으로 import하여 DB 의존성을 명시적으로 드러내며,
 * NestJS 모듈 캐싱을 통해 PrismaService 인스턴스는 단일 공유됩니다.
 */
@Module({
  providers: [PrismaService],
  exports: [PrismaService],
})
export class PrismaModule {}
