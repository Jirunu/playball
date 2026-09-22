/**
 * @file settle
 * @description EventSettled(경기 결과 확정 및 배당금 산출) 및 EventCancelled(경기 취소 및 원금 환불 산출) 이벤트 프로젝션 핸들러
 */

import { Logger } from '@nestjs/common';
import {
  BETTING_EVENT_STATUSES,
  BET_STATUSES,
  NOTIFICATION_TYPES,
} from '@app/shared';
import { MAX_BIGINT } from '../../common/bigint-range';
import type { NormalizedChainEvent } from '../../clients/chain/chain.port';
import type { Prisma } from '../../generated/prisma/client';
import { parseEventCancelled, parseEventSettled } from './args';
import { grantMileageForSettledEvent } from './mileage';

const logger = new Logger('SettleHandler');

const SETTLED = BETTING_EVENT_STATUSES[2]; // 'SETTLED'
const CANCELLED = BETTING_EVENT_STATUSES[3]; // 'CANCELLED'
const CONFIRMED = BET_STATUSES[1]; // 'CONFIRMED'

/**
 * 취소 알림의 종류 (S15P21A503-874).
 *
 * `appendNotification` 은 인자를 `NotificationType` 으로 받아 오타를 잡아 주지만, 아래
 * `createMany` 는 Prisma 의 `String` 칸에 바로 들어가 **문자열 리터럴을 검사하지 않는다.**
 * 공유 상수를 거쳐 그 검사를 되돌려 놓는다.
 */
const EVENT_CANCELLED_NOTIFICATION = NOTIFICATION_TYPES[3]; // 'EVENT_CANCELLED'

/**
 * EventSettled 온체인 로그를 수신하여 이벤트를 SETTLED로 전이하고 승리 배당금을 산출하여 bets.payoutAmount에 기록합니다.
 *
 * 정산 산식 불변식 (컨트랙트와 동일):
 * - netPool = totalPool - rake
 * - payoutAmount = floor((bet.amount * netPool) / winnerPool)
 * - dust(나눗셈 절사 잔여분)는 임의 배분하지 않고 온체인 컨트랙트 잔고에 보존됩니다.
 * - winnerPool이 0인 경우(승자 없음) 모든 참여자 배당금을 0으로 처리합니다.
 *
 * @param tx - 활성 Prisma 트랜잭션 클라이언트
 * @param event - EventSettled 정규화 온체인 이벤트
 */
export async function handleEventSettled(
  tx: Prisma.TransactionClient,
  event: NormalizedChainEvent,
): Promise<void> {
  const parsed = parseEventSettled(event.args);
  if (!parsed.ok) {
    logger.warn(`EventSettled 파싱 실패: ${parsed.reason}`);
    return;
  }

  const { eventId, winningOptionIndex, totalPool, winnerPool, rake } =
    parsed.value;

  const eventRow = await tx.bettingEvent.findUnique({
    where: { chainEventId: eventId },
    select: { id: true, status: true },
  });

  if (!eventRow) {
    logger.warn(
      `EventSettled 대상 이벤트가 DB에 없음 (원장 순서 지연): chainEventId=${eventId}`,
    );
    return;
  }

  // 상호 배타적 종결 상태 방어: 이미 CANCELLED 된 이벤트는 SETTLED 로 바뀔 수 없다
  if (eventRow.status === CANCELLED) {
    logger.warn(
      `EventSettled 이미 취소(CANCELLED)된 이벤트에 정산 로그 수신: id=${eventRow.id}`,
    );
    return;
  }

  // 1. 이벤트 상태 전이 + 정산 근거 3종 보존 (S15P21A503-408)
  //
  // 세 값은 아래 배당 계산에만 쓰이고 버려졌었다. 화면이 "이 배당금이 어떻게 나왔는지"
  // 를 보여줄 자리가 GET /users/{userId}/claims 하나뿐인데 응답에 실을 값이 없었다.
  // **적중자 0명 분기보다 앞이라 그 경우에도 저장된다** — winnerPool=0 은 값이 없는
  // 것이 아니라 "승자 측 풀이 0" 이라는 사실이다.
  //
  // 🔴 범위를 넘으면 저장을 포기하고 정산은 계속한다.
  //
  // 온체인 타입은 uint256 이고 컬럼은 BIGINT 다. 그대로 쓰면 이 update 가 던지고,
  // 인덱서는 적재·핸들러·커서 갱신이 한 트랜잭션이라 **커서가 전진하지 못하고 조용히
  // 멈춘다**(S15P21A503-311 이 minBet·maxBet 에서 막은 것과 같은 사고).
  //
  // 세 컬럼이 생기기 전에는 승자가 여럿이거나 적중자가 0명이면 배당 금액이 작아 이
  // 로그가 무사히 지나갔다. 저장을 강행하면 그 경우까지 멈춰 **이 기능이 정산 자체를
  // 못 하게 만든다.** 표시용 값 때문에 원장 처리를 세우지 않는다.
  //
  // 비우면 응답이 null 이 되는데, 그것은 이미 정의된 상태다 — "정산 근거를 알 수 없다".
  // 셋을 함께 비워 *전부 null 이거나 전부 값* 이라는 계약도 지킨다.
  const poolsFitColumn =
    totalPool <= MAX_BIGINT && winnerPool <= MAX_BIGINT && rake <= MAX_BIGINT;

  if (!poolsFitColumn) {
    logger.error(
      `EventSettled 정산 근거가 BIGINT 범위를 넘어 저장하지 않는다 (정산은 계속): ` +
        `id=${eventRow.id}, totalPool=${totalPool}, winnerPool=${winnerPool}, rake=${rake}`,
    );
  }

  // 무승부면 `winningOptionIndex` 가 예약 번호(`NO_WINNER_OPTION_INDEX`)로 들어온다
  // (S15P21A503-557). **번역하지 않고 그대로 저장한다** — 관리자가 보낸 값, 온체인 로그의
  // 값, DB 값, 응답 값이 전부 같아야 어디서 갈라졌는지 추적할 수 있다.
  //
  // 이 값은 `betting_options` 에 없는 번호다. 화면은 그것으로 무승부를 판정한다
  // (`fe/src/features/bets/api/betsApi.ts` 의 `settlementTypeOf`).
  await tx.bettingEvent.update({
    where: { id: eventRow.id },
    data: {
      status: SETTLED,
      winningOptionIndex,
      settledAt: new Date(),
      ...(poolsFitColumn ? { totalPool, winnerPool, rake } : {}),
    },
  });

  // 2. 적중자 0명 (winnerPool === 0n) 인 경우: 모든 CONFIRMED 베팅 전원 미지급 (payoutAmount = 0n) 일괄 갱신
  if (winnerPool === 0n) {
    logger.log(
      `EventSettled 적중자 0명 (winnerPool=0): 전원 미지급 (payoutAmount=0) 처리 id=${eventRow.id}`,
    );
    await tx.bet.updateMany({
      where: {
        eventId: eventRow.id,
        status: CONFIRMED,
      },
      data: {
        payoutAmount: 0n,
      },
    });

    // 참여자 전원 마일리지 적립 (적중자 0명이어도 포인트 지출이 발생했으므로 10% 적립)
    await grantMileageForSettledEvent(tx, eventRow.id);
    return;
  }

  // 3. 미적중(패배 옵션) CONFIRMED 베팅 payoutAmount = 0n 일괄 갱신 (단일 쿼리 최적화)
  await tx.bet.updateMany({
    where: {
      eventId: eventRow.id,
      status: CONFIRMED,
      optionIndex: { not: winningOptionIndex },
    },
    data: {
      payoutAmount: 0n,
    },
  });

  // 4. 승리 옵션 CONFIRMED 베팅 배당금 산출 및 갱신
  const netPool = totalPool >= rake ? totalPool - rake : 0n;

  const winnerBets = await tx.bet.findMany({
    where: {
      eventId: eventRow.id,
      status: CONFIRMED,
      optionIndex: winningOptionIndex,
    },
    select: { id: true, amount: true },
  });

  for (const bet of winnerBets) {
    const payoutAmount = (bet.amount * netPool) / winnerPool;

    // 🔴 컬럼을 넘는 배당액은 **이 건만 건너뛴다** (S15P21A503-475, 감사 HND-07).
    //
    // 그대로 쓰면 update 가 던지고, 인덱서는 적재·핸들러·커서 갱신이 한 트랜잭션이라
    // **커서가 전진하지 못하고 조용히 멈춘다.** 다음 틱이 같은 블록을 다시 읽어 같은
    // 자리에서 또 던지므로 정지는 영구적이다 — 위 poolsFitColumn 과 같은 사고인데,
    // 그 가드는 이벤트 행의 표시용 세 칸만 지켜서 여기까지 오지 못했다.
    //
    // **건너뛰면 payoutAmount 가 NULL 로 남아 이 사용자는 수령할 수 없다**
    // (claims.service.ts 가 409 CLAIM_NOT_SETTLED 로 막는다). 알고도 이렇게 두는
    // 이유는 대안이 더 나쁘기 때문이다 — 막지 않아도 그 사용자는 어차피 못 받고,
    // 거기에 더해 다른 모든 사용자의 정산·수령·충전·인출까지 전부 멈춘다.
    //
    // **자르지 않는다(clamp).** payoutAmount 는 표시용이 아니라 수령 판정의 근거이고,
    // claim.ts 가 체인이 실제로 지급한 금액과 대조한다. 잘린 값을 심으면 그 대조가
    // 반드시 어긋나고, 원장에는 체인과 다른 숫자가 사실처럼 남는다.
    //
    // 판정을 poolsFitColumn 에 얹지 않고 **계산값 자체**를 보는 이유는, 그 부등식
    // (payout ≤ netPool ≤ totalPool)이 체인 로그의 정합성에 기대기 때문이다.
    // winnerPool 이 실제 승자 합과 어긋나면 풀이 범위 안이어도 배당액만 넘칠 수 있다.
    if (payoutAmount > MAX_BIGINT) {
      logger.error(
        `🔴 PAYOUT_OVERFLOW 배당액이 BIGINT 범위를 넘어 기록하지 않는다 (정산은 계속) — ` +
          `betId=${bet.id}, eventId=${eventRow.id}, amount=${bet.amount}, ` +
          `netPool=${netPool}, winnerPool=${winnerPool}, payoutAmount=${payoutAmount}`,
      );
      continue;
    }

    await tx.bet.update({
      where: { id: bet.id },
      data: { payoutAmount },
    });
  }

  // 5. 참여자 전원 마일리지 적립
  await grantMileageForSettledEvent(tx, eventRow.id);

  logger.log(
    `EventSettled 정산 완료: id=${eventRow.id}, winOption=${winningOptionIndex}, winnerBets=${winnerBets.length}, netPool=${netPool}`,
  );
}

/**
 * EventCancelled 온체인 로그를 수신하여 이벤트를 CANCELLED로 전이하고 모든 확정 베팅에 원금 환불액(payoutAmount = amount)을 기록하며, 확정 베팅자 전원에게 취소 알림을 적재합니다.
 *
 * 🔴 알림은 **처음 취소될 때 한 번만** 남는다 (S15P21A503-874). `notifications` 에 유니크
 * 제약이 없어 재처리를 막는 것은 아래 `alreadyCancelled` 뿐이다.
 *
 * @param tx - 활성 Prisma 트랜잭션 클라이언트
 * @param event - EventCancelled 정규화 온체인 이벤트
 */
export async function handleEventCancelled(
  tx: Prisma.TransactionClient,
  event: NormalizedChainEvent,
): Promise<void> {
  const parsed = parseEventCancelled(event.args);
  if (!parsed.ok) {
    logger.warn(`EventCancelled 파싱 실패: ${parsed.reason}`);
    return;
  }

  const { eventId } = parsed.value;

  const eventRow = await tx.bettingEvent.findUnique({
    where: { chainEventId: eventId },
    select: { id: true, status: true },
  });

  if (!eventRow) {
    logger.warn(
      `EventCancelled 대상 이벤트가 DB에 없음: chainEventId=${eventId}`,
    );
    return;
  }

  // 상호 배타적 종결 상태 방어: 이미 SETTLED 된 이벤트는 CANCELLED 로 바뀔 수 없다
  if (eventRow.status === SETTLED) {
    logger.warn(
      `EventCancelled 이미 정산(SETTLED)된 이벤트에 취소 로그 수신: id=${eventRow.id}`,
    );
    return;
  }

  // 🔴 재처리 게이트 — 아래 3의 알림 적재의 **유일한** 중복 방지 장치다 (S15P21A503-874).
  //
  // 이 핸들러의 나머지는 원래 재처리에 안전했다. 상태 전이와 환불액 기록이 같은 값을 다시
  // 쓸 뿐이라 결과가 같다. 알림만 다르다 — `notifications` 에는 유니크 제약이 없고 insert
  // 는 부르는 만큼 줄을 늘린다(`notification-log.ts` 의 경고). 리오그·replay 로 같은
  // `EventCancelled` 로그가 다시 오면 베팅자 전원이 취소 알림을 한 번 더 받는다.
  //
  // **조기 반환이 아니라 플래그인 이유** — 여기서 `return` 하면 아래 환불액 기록까지 함께
  // 멈춘다. 그러면 취소된 이벤트는 **replay 로 재구축되지 않는 이벤트**가 된다. -408 이
  // 정산 근거 3종을 별도 백필 스크립트 없이 replay 로 채우기로 한 그 경로가 취소 쪽에서만
  // 끊긴다. 이 티켓이 요청받은 것은 알림이지 취소 처리의 멱등성이 아니므로, **막는 범위를
  // 알림 한 곳으로 좁힌다.**
  //
  // ⚠️ 읽고-나서-쓰는 모양이라 같은 로그를 동시에 처리하면 중복될 수 있다. 위 SETTLED
  // 가드와 `handleBetRejected` 의 상태 게이트가 이미 같은 모양이고(`handler.type.ts`
  // 불변식 2), 인덱서 틱은 로그를 직렬로 처리한다.
  const alreadyCancelled = eventRow.status === CANCELLED;
  if (alreadyCancelled) {
    logger.warn(
      `EventCancelled 이미 취소(CANCELLED)된 이벤트에 취소 로그 재수신 (알림은 남기지 않는다): id=${eventRow.id}`,
    );
  }

  // 1. 이벤트 상태 전이
  await tx.bettingEvent.update({
    where: { id: eventRow.id },
    data: {
      status: CANCELLED,
      cancelledAt: new Date(),
    },
  });

  // 2. 해당 이벤트의 모든 CONFIRMED 베팅 원금 환불액 기록
  //
  // `userId` 는 아래 3의 알림 적재가 쓴다 (S15P21A503-874). 조회를 따로 늘리지 않고
  // 이미 읽는 목록에 칸 하나를 더했다.
  const confirmedBets = await tx.bet.findMany({
    where: {
      eventId: eventRow.id,
      status: CONFIRMED,
    },
    select: { id: true, amount: true, userId: true },
  });

  for (const bet of confirmedBets) {
    await tx.bet.update({
      where: { id: bet.id },
      data: { payoutAmount: bet.amount },
    });
  }

  // 3. 확정 베팅자 전원에게 취소 알림 적재 (S15P21A503-874)
  //
  // **사용자 중복 제거가 필요 없다.** `users.walletAddress` 가 유니크고 `bets` 에
  // `@@unique([eventId, walletAddress])` 가 걸려 있어 **한 경기에 한 사용자 베팅은 1건**
  // 이다 — 확정 베팅 목록이 곧 사용자 목록이다.
  //
  // 🔴 **`QUEUED` 베팅자는 대상이 아니다.** 취소 후에는 릴레이어 후보 조회가
  // `event.status` 를 OPEN·CLOSED 로 걸러 그 베팅을 다시 보내지 않고, 서명 만료 시
  // `expireStaleBets` 가 거절하면서 `BET_REJECTED` 알림을 이미 남긴다(-871). 여기에도
  // 넣으면 한 사람이 같은 사건으로 알림 두 개를 받는다.
  //
  // `appendNotification` 이 아니라 `createMany` 를 직접 쓰는 이유는 참가자가 수백 명인
  // 경기에서 단건 INSERT 를 그 수만큼 왕복시키지 않기 위해서다. 인덱서 틱 하나가 열어 둔
  // 트랜잭션 안이라 길이가 그대로 잠금 시간이 된다.
  if (!alreadyCancelled && confirmedBets.length > 0) {
    await tx.notification.createMany({
      data: confirmedBets.map((bet) => ({
        userId: bet.userId,
        type: EVENT_CANCELLED_NOTIFICATION,
        // 🔴 체인의 `eventId` 가 아니라 **DB 내부 id** 다. `EVENT_CANCELLED` 의
        // `targetId` 는 `betting_events.id` 를 가리킨다(-870).
        targetId: eventRow.id,
        // `dedupeKey` 는 생략한다 — 스키마 기본값 `''` 이 곧 *"3튜플이 자연키"* 라는 뜻이고,
        // 한 이벤트는 한 번만 취소되므로 여기가 그 경우다 (S15P21A503-902).
      })),
      // 🔴 **없으면 replay 때 P2002 가 인덱서 트랜잭션을 통째로 죽인다** (S15P21A503-902).
      // 위 `alreadyCancelled` 는 읽고-나서-쓰기라 동시 실행에서 새고, 그때 터지는 것이
      // 알림이 아니라 **취소 처리 전체**다. `appendNotification` 이 같은 이유로 같은 옵션을
      // 쓴다 — 이 경로만 그 함수를 우회하므로(일괄 INSERT) 여기에 직접 붙인다.
      skipDuplicates: true,
    });
  }

  logger.log(
    `EventCancelled 취소 처리 완료 (원금 환불 산출): id=${eventRow.id}, refundedBets=${confirmedBets.length}`,
  );
}
