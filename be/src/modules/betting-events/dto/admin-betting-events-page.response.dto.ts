/**
 * @file admin-betting-events-page.response.dto.ts
 * @description 관리자 이벤트 목록 응답 DTO.
 * 공개 목록 응답에 체인 반영을 기다리는 확정·취소 요청 한 칸을 더한다.
 */

import { ApiProperty } from '@nestjs/swagger';
import {
  BettingEventItemDto,
  BettingEventsPageDto,
} from './betting-events-page.response.dto';

/** 확정·취소 요청의 종류. `event_finalization_requests.kind` 저장값과 같다. */
export const FINALIZATION_KINDS = ['SETTLE', 'CANCEL'] as const;

/** 확정·취소 요청의 종류. */
export type FinalizationKind = (typeof FINALIZATION_KINDS)[number];

/**
 * 체인에 나갔지만 아직 반영되지 않은 확정·취소 요청.
 *
 * ## 왜 필요한가
 *
 * 확정·취소 API 는 트랜잭션을 던지고 기다리지 않는다. 인덱서가 로그를 받기 전까지 이벤트는
 * `CLOSED` 그대로라, 관리자가 화면을 새로고침하면 **자기가 요청을 보냈는지 알 수 없다.**
 * 응답으로 받은 접수증은 화면 상태에만 있었고 새로고침과 함께 사라진다.
 *
 * ## 여기 실리는 해시는 **첫 요청**의 것이다
 *
 * 관리자가 두 번 눌러도 덮어쓰지 않는다. 관리자 지갑은 논스를 순차 배정하므로(N, N+1 …)
 * 계정별 논스는 순서대로만 실행된다 — **결과를 정하는 것은 언제나 첫 트랜잭션**이고, 두
 * 번째는 앞의 것이 박힌 뒤 되돌려지거나 뒤에 밀려 있을 뿐이다. 마지막 해시를 보여주면
 * 체인에 물어볼 대상을 틀리게 알려주게 된다.
 */
export class PendingFinalizationDto {
  @ApiProperty({
    description:
      '요청 종류. `SETTLE` 은 결과 확정, `CANCEL` 은 경기 취소다. ' +
      '**이벤트 상태가 아니다** — 상태는 인덱서가 반영한 뒤에 바뀐다.',
    enum: FINALIZATION_KINDS,
    example: 'SETTLE',
  })
  kind!: FinalizationKind;

  @ApiProperty({
    description:
      '확정 요청이 지목한 승리 선택지 번호. `CANCEL` 이면 `null` 이다.',
    type: Number,
    nullable: true,
    example: 1,
  })
  winningOptionIndex!: number | null;

  @ApiProperty({
    description:
      '요청을 보낸 체인 ID. 해시만으로는 어디에 물어볼지 알 수 없다.',
    example: 31337,
  })
  chainId!: number;

  @ApiProperty({
    description:
      '트랜잭션 해시. **영수증이 아니라 접수증이다** — 이 값이 있다고 체결된 것은 아니다. ' +
      '체인에 직접 물어 왜 아직 반영되지 않았는지 가를 때 쓴다.',
    example: '0x' + 'a'.repeat(64),
  })
  txHash!: string;

  @ApiProperty({
    description:
      '이 트랜잭션에 배정된 논스. **문자열이다** — 접수증(`ChainTxReceipt.nonce`) 규칙과 맞춘다.\n\n' +
      '무엇이 앞을 막고 있는지 체인에 묻지 않고 읽는 데 쓴다. 두 이벤트의 요청이 각각 ' +
      '`7` · `8` 인데 둘 다 반영이 없으면 `7` 이 채굴되지 않아 뒤가 밀린 것이다.',
    example: '7',
  })
  nonce!: string;

  @ApiProperty({
    description:
      '요청을 보낸 시각 (ISO 8601). 경과 시간을 이 값으로 잰다 — 오래되도록 반영되지 않으면 ' +
      '트랜잭션이 채굴되지 못하고 있다는 뜻이다.',
    example: '2026-09-08T05:12:00.000Z',
  })
  requestedAt!: string;
}

/**
 * 관리자 목록의 단일 이벤트 항목.
 *
 * 공개 목록 항목에 `pendingFinalization` 한 칸을 더한 것이다. **공개 응답에 이 칸을 넣지
 * 않는 이유**는 취소가 마감 전에도 가능하기 때문이다 — 아직 체인에 박히지도 않은 관리자의
 * 취소 의도가 로그인 없는 목록에 실리면, 확정되지 않은 사실로 일반 사용자의 판단이 바뀐다.
 */
export class AdminBettingEventItemDto extends BettingEventItemDto {
  @ApiProperty({
    description:
      '체인에 나갔지만 아직 반영되지 않은 확정·취소 요청. **요청이 없거나 이미 반영됐으면 ' +
      '`null`** 이다 — 상태가 `SETTLED`·`CANCELLED` 가 되면 저장된 행이 남아 있어도 `null` 이 된다.\n\n' +
      '`null` 을 생략하지 않는다. "요청 없음" 과 "필드 없음" 이 화면에서 달라야 한다.\n\n' +
      '⚠️ **이 칸이 채워져 있다고 트랜잭션이 살아 있다는 뜻은 아니다.** 채굴되지 못하고 죽은 ' +
      '요청도 같은 모양으로 남는다 — 서버는 둘을 구분하지 못한다. 화면은 `requestedAt` 경과 ' +
      '시간으로 등급을 나눠 보여준다.',
    type: PendingFinalizationDto,
    nullable: true,
  })
  pendingFinalization!: PendingFinalizationDto | null;

  @ApiProperty({
    description:
      '지금 **결과 확정 요청을 보내면 시각 가드를 통과하는가** (S15P21A503-806). ' +
      '화면의 「결과 확정」 버튼이 이 칸으로 열린다.\n\n' +
      '**조건은 둘이다 — 온체인 마감(`closesAt`)이 지났고, 경기가 시작(`startsAt`)했다**' +
      '(S15P21A503-781). `closesAt = startsAt − 30분` 이라 마감만 보면 결과가 나오기 전에 ' +
      '확정할 수 있었다. 그래서 **마감이 지난 뒤에도 경기 시작 전까지는 `false`** 다.\n\n' +
      '🔴 **`status` 로 이 질문에 답할 수 없다.** 릴레이어 마감 잡이 화면 마감' +
      '(`closesAt` − `CLOSE_MARGIN_SECONDS`)에 저장된 `status` 를 `CLOSED` 로 바꾸는데, ' +
      '확정 가드(`POST :id/settlement`)가 보는 값은 `closesAt` 이다. 그래서 여유 구간 동안 ' +
      '**`status: "CLOSED"` 인데 `settleable: false`** 인 조합이 생긴다 — 모순이 아니라 ' +
      '*"베팅은 닫혔고 확정은 아직"* 이다. 조기 `CLOSED` 는 같은 틱의 잔여 베팅 드레인을 ' +
      '여는 방아쇠라 없앨 수 없다.\n\n' +
      '⚠️ **"확정이 성공한다" 는 뜻이 아니다.** 마감 가드를 통과한다는 것까지다 — 체인이 ' +
      '되돌릴 수도 있고(`EVENT_CHAIN_REJECTED`), 이미 나간 요청이 있을 수도 있다' +
      '(`pendingFinalization`). 그 둘은 이 칸이 보지 않는다.\n\n' +
      '상태가 `SETTLED`·`CANCELLED` 면 `false` 다.',
    example: false,
  })
  settleable!: boolean;
}

/**
 * 관리자 이벤트 목록 페이지네이션 응답 DTO.
 *
 * 페이지 메타데이터는 공개 목록과 같고 `items` 의 타입만 좁아진다.
 */
export class AdminBettingEventsPageDto extends BettingEventsPageDto {
  @ApiProperty({ type: [AdminBettingEventItemDto], description: '최신순' })
  declare items: AdminBettingEventItemDto[];
}
