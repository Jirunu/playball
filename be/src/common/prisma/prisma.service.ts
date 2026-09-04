/**
 * @file prisma.service.ts
 * @description Prisma ORM 데이터베이스 클라이언트 서비스.
 * PostgreSQL 드라이버 어댑터 기반 연결 수립 및 생명주기를 관리한다.
 */

import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../generated/prisma/client';
import type { Env } from '../config/env.schema';

/**
 * Prisma ORM 데이터베이스 연결 서비스.
 * PostgreSQL 드라이버 어댑터(PrismaPg)를 통해 데이터베이스에 연결하고 생명주기를 관리한다.
 */
@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  constructor(config: ConfigService<Env, true>) {
    super({
      adapter: new PrismaPg({
        connectionString: config.get('DATABASE_URL', { infer: true }),
      }),
    });
  }

  async onModuleInit(): Promise<void> {
    await this.$connect();
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}
