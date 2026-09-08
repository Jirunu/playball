import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';
import {
  DEFAULT_PAGE,
  DEFAULT_SIZE,
  MAX_SIZE,
} from './list-raffle-events.query.dto';

/**
 * 내 응모 이력 조회 쿼리 (S15P21A503-205).
 *
 * **상태 필터를 두지 않는다.** 화면이 "내 응모" 를 한 표로 보여주고, 추첨 전과 후가 같은
 * 표에 섞여야 사용자가 자기 응모를 다 확인할 수 있다. 필요해지면 `raffleStatus` 축을
 * 여는 쪽이지, 지금 없는 필터를 미리 만들지 않는다.
 *
 * 정렬은 응모 최신순 고정이다. 페이지 상수는 같은 모듈의
 * {@link ListRaffleEventsQueryDto} 것을 쓴다 — 값이 갈라지면 안 된다.
 */
export class ListMyRaffleEntriesQueryDto {
  @ApiPropertyOptional({
    description: '1부터 시작한다. 0 이나 음수는 400 이다.',
    default: DEFAULT_PAGE,
    minimum: 1,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({
    description: '한 페이지 건수.',
    default: DEFAULT_SIZE,
    minimum: 1,
    maximum: MAX_SIZE,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_SIZE)
  size?: number;
}
