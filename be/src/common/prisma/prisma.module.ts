import { Module } from '@nestjs/common';
import { PrismaService } from './prisma.service';

// PrismaService 를 각 모듈의 providers 에 직접 넣으면 NestJS 가 모듈마다
// 인스턴스를 따로 만든다. PrismaClient 는 커넥션 풀을 들고 있으므로
// 모듈이 늘 때마다 풀이 하나씩 늘어난다.
//
// 모듈 하나로 감싸 exports 하면 NestJS 가 모듈 인스턴스를 캐시하므로
// 몇 곳에서 import 해도 인스턴스는 하나다.
//
// @Global() 을 쓰지 않는 이유: 쓰는 쪽의 import 가 줄어드는 대신
// "이 모듈이 DB 를 만진다" 는 사실이 코드에서 사라진다.
// 규칙 3 이 지향하는 명시성과 어긋나므로 import 를 적게 만든다.
@Module({
  providers: [PrismaService],
  exports: [PrismaService],
})
export class PrismaModule {}
