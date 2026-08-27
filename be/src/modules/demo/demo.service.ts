import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';

@Injectable()
export class DemoService {
  constructor(private readonly prisma: PrismaService) {}

  // 읽기만 한다. 이 테이블에 쓰는 곳은 인덱서뿐이다 (규칙 2).
  // "여기서 count 를 하나 더 올리면 편한데" 가 정확히 규칙 2 가 막는 지점이다.
  listItems() {
    return this.prisma.demoItem.findMany({ orderBy: { id: 'asc' } });
  }
}
