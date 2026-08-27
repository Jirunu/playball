import { Module } from '@nestjs/common';
import { IndexerModule } from './indexer/indexer.module';
import { DemoModule } from './modules/demo/demo.module';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core';
import { ResponseInterceptor } from './common/interceptors/response.interceptor';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { envSchema } from './common/config/env.schema';
import { HealthController } from './common/health/health.controller';
import { PrismaService } from './common/prisma/prisma.service';

@Module({
  imports: [
    IndexerModule,
    DemoModule,
    ConfigModule.forRoot({
      isGlobal: true,
      validate: (config) => envSchema.parse(config),
    }),
  ],

  controllers: [AppController, HealthController],
  providers: [
    AppService,
    PrismaService,
    { provide: APP_INTERCEPTOR, useClass: ResponseInterceptor },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
  ],
})
export class AppModule {}
