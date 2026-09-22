/**
 * @file my-notifications.response.dto.ts
 * @description 내 알림 목록 응답 DTO. 항목 1건과 그것을 감싼 응답 본문.
 */

import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { NOTIFICATION_TYPES } from '@app/shared';
import type { NotificationType } from '@app/shared';

/**
 * 알림 1건 (S15P21A503-876).
 *
 * ## 🔴 문장이 없다 — 있는 것은 `type` 과 `targetId` 뿐이다
 *
 * *"베팅이 거절되었습니다"* 같은 완성된 문구는 **어디에도 저장돼 있지 않다.**
 * S15P21A503-870 이 표를 만들며 정한 것이다 — 문장을 저장하면 표현을 고칠 때 이미 쌓인
 * 알림이 옛 문구로 남는다. 문구·아이콘·목적지는 화면이 만든다
 * (`fe/src/features/notifications/model/copy.ts`, S15P21A503-880).
 *
 * **이 DTO 가 더해 주는 것은 문구가 아니라 맥락**이다 — `targetTitle`·`targetDate` 두 칸.
 */
export class MyNotificationItemDto {
  @ApiProperty({
    description:
      '알림 ID. `BIGINT` 라 **문자열로 직렬화된다** (`api_convention` §5). ' +
      '다음 폴링의 `after`, 더 보기의 `before` 커서로도 쓴다.',
    example: '1025',
  })
  id!: string;

  @ApiProperty({
    description:
      '알림 종류. 정본은 `@app/shared` 의 `NOTIFICATION_TYPES` 이고 **FE 와 공용이다.**\n\n' +
      '⚠️ DB 는 이 목록을 강제하지 않는다 — `notifications.type` 이 `VarChar(40)` 이고 FK 도 ' +
      'CHECK 도 없다. 오타를 막는 곳은 그 파일뿐이다.',
    enum: NOTIFICATION_TYPES,
    example: 'EVENT_CANCELLED',
  })
  type!: NotificationType;

  @ApiProperty({
    description:
      '알림이 가리키는 대상의 id. 문자열이다.\n\n' +
      '🔴 **어느 표의 id 인지는 `type` 이 결정한다** — `BET_REJECTED` 면 `bets.id`, ' +
      '`CHARGE_FAILED`·`WITHDRAWAL_FAILED` 면 `point_transactions.id`, `EVENT_CANCELLED` 면 ' +
      '`betting_events.id`, `NFT_GENERATION_FAILED` 면 `nft_mints.id` 다. 표를 가로지르는 ' +
      'FK 를 걸 수 없어 **DB 는 이 짝을 지켜 주지 못하고, 가리키는 행이 지워져도 알림은 ' +
      '남는다.**',
    example: '7',
  })
  targetId!: string;

  @ApiProperty({
    description:
      '대상의 이름. **경기가 걸린 두 종류에만 값이 있다.**\n\n' +
      '| `type` | 값 |\n' +
      '|---|---|\n' +
      '| `BET_REJECTED` | 그 베팅이 속한 이벤트의 제목 |\n' +
      '| `EVENT_CANCELLED` | 그 이벤트의 제목 |\n' +
      '| 나머지 셋 | **`null`** |\n\n' +
      '🔴 **나머지 셋이 `null` 인 것은 조회 실패가 아니라 이름이 없기 때문이다.** 충전·인출 ' +
      '원장 줄과 NFT 발행 줄에는 제목에 해당하는 칸이 아예 없다. *"10,000P 충전"* 같은 문장을 ' +
      '지어내면 서버가 화면 문구를 만드는 것이 되어 S15P21A503-870 이 그은 선을 넘는다.\n\n' +
      '⚠️ **대상 행이 지워졌을 때도 `null` 이다.** 두 경우를 구분하지 않는다 — 화면은 어느 ' +
      '쪽이든 제목 자리를 비우면 되고, 구분해 봐야 할 일이 달라지지 않는다.',
    example: 'KIA 타이거즈 vs 두산 베어스',
    nullable: true,
  })
  targetTitle!: string | null;

  @ApiProperty({
    description:
      '대상 경기의 시작 시각 (UTC ISO 8601). `targetTitle` 과 같은 두 종류에만 값이 있다.\n\n' +
      '`betting_events.startsAt` 을 읽는다. `kbo_games` 에도 같은 이름의 칸이 있지만 그 관계는 ' +
      '**선택**이라(`bettingEventId` 가 nullable) 없을 수 있는 반면, 이벤트의 것은 생성 시점에 ' +
      '확정되는 필수 칸이다.',
    example: '2026-09-23T09:30:00.000Z',
    nullable: true,
  })
  targetDate!: string | null;

  @ApiProperty({
    description:
      '읽은 시각 (UTC ISO 8601). 🔴 **`null` 이 곧 안 읽음이다.**\n\n' +
      '`isRead` 불리언으로 두지 않은 이유는 *"언제 읽었나"* 가 사라져서다. 한 칸이 두 질문에 ' +
      '다 답한다. 채우는 것은 `PATCH .../read`(S15P21A503-877)다.',
    example: null,
    nullable: true,
  })
  readAt!: string | null;

  @ApiProperty({
    description:
      '알림이 생긴 시각 (UTC ISO 8601). 화면이 "3분 전" 으로 바꿔 그린다.\n\n' +
      '⚠️ **정렬 키가 아니다.** 목록은 `id` 내림차순이다 — 같은 트랜잭션에서 여러 줄이 ' +
      '적재되면 이 값이 동률이 될 수 있어 커서로 쓸 수 없다.',
    example: '2026-09-22T05:00:00.000Z',
  })
  createdAt!: string;
}

/**
 * 내 알림 목록 응답 (S15P21A503-876).
 *
 * 🔴 **`items` 는 항상 `id` 내림차순이다 — 세 모드 모두 그렇다.** `before`(더 보기)도
 * 최신순으로 돌려주므로 화면은 받은 순서대로 아래에 이어 붙이기만 하면 된다.
 *
 * ## 모드마다 실리는 필드가 다르다
 *
 * | | `items` | `totalCount` | `unreadCount` | `hasMore` |
 * |---|---|---|---|---|
 * | 최초 · 재개 | ✅ | ✅ | ✅ | ✅ |
 * | 폴링 (`after`) | ✅ | ✅ | ✅ | — |
 * | 이전 더 보기 (`before`) | ✅ | ✅ | ✅ | ✅ |
 *
 * `hasMore` 를 폴링에 안 싣는 이유는 **과거 방향 정보라 폴링과 무관**해서다. 값이 있으면
 * 화면이 "이걸 써야 하나" 하고 헷갈린다. `CommentsPageDto` 와 같은 판단이다.
 *
 * ## 🔴 `deletedIds` 가 없다 — 댓글과 갈리는 유일한 지점이다
 *
 * 댓글은 지워지므로 폴링이 *"이미 받아 둔 것 중 사라진 것"* 을 알려 줘야 한다.
 * **알림에는 삭제 경로가 없다.** 상태가 바뀌는 것은 `readAt` 하나뿐이고 그것은 화면이
 * 직접 일으킨다. 없는 개념을 흉내 내지 않는다.
 */
export class MyNotificationsPageDto {
  @ApiProperty({
    type: [MyNotificationItemDto],
    description: '알림 목록. **`id` 내림차순이다.** 없으면 빈 배열.',
  })
  items!: MyNotificationItemDto[];

  @ApiProperty({
    description:
      '내 알림 전체 건수. **커서 조건을 빼고 센다** — 어느 묶음을 받았든 같은 값이다.\n\n' +
      '목록 길이와 다른 값이다 — 처음엔 42건 중 20건만 받는다.',
    example: 42,
  })
  totalCount!: number;

  @ApiProperty({
    description:
      '안 읽음 개수(`readAt IS NULL`). **헤더 배지가 쓰는 값이다.**\n\n' +
      '🔴 **이 묶음이 아니라 내 알림 전체 기준이다.** 첫 20건만 받아도 배지가 맞아야 한다. ' +
      '화면이 스스로 증감시키지 말고 매번 이 값으로 덮어쓴다.\n\n' +
      '**폴링 응답에도 실린다** — 새 알림이 도착하면 배지도 따라 올라야 한다.',
    example: 4,
  })
  unreadCount!: number;

  @ApiPropertyOptional({
    description:
      '과거 방향으로 더 있는지 → "이전 알림 더 보기" 노출 여부. **폴링 응답에는 없다.**\n\n' +
      '`items.length < size` 로 추론한 값이 아니다 — 그러면 남은 것이 정확히 `size` 개일 때 ' +
      '버튼이 남고 눌렀을 때 0건이 온다. 서버가 `size + 1` 건을 조회해 넘치는지로 판정한다.',
    example: true,
  })
  hasMore?: boolean;
}
