import { Controller, Get } from '@nestjs/common';
import { DemoService } from './demo.service';

@Controller('demo')
export class DemoController {
  constructor(private readonly demo: DemoService) {}

  // 봉투(success/data)와 bigint 직렬화는 전역 인터셉터가 붙인다.
  // 컨트롤러는 도메인 값만 반환한다.
  @Get('items')
  listItems() {
    return this.demo.listItems();
  }
}
