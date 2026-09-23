/**
 * @file 잔액·예약 원장 (Soft/Hard Balance Ledger)
 * @description 포인트 잔액 네 칸과 예약 두 칸을 갱신하는 **유일한** 모듈.
 *
 * 정책 정본: `docs/result/backend/S15P21A503-354-soft-hard-balance-policy.md` · ADR-0009.
 * 이 파일이 그 문서의 §7-1 함수 계약을 구현한다 (S15P21A503-355).
 *
 * ## 왜 칸이 넷인가
 *
 * 인출은 **체인에 실재하는 토큰만** 소각할 수 있고, 베팅 접수는 **DB 가 먼저 받아** 두었다가
 * 나중에 전송한다. 두 행위의 요구 시점이 달라서 잔액도 둘로 나뉜다.
 *
 * | 칸 | 뜻 | 쓸 수 있는 곳 |
 * |---|---|---|
 * | `softBalance` | 결제 검증은 끝났지만 체인 최종 확정 전 | 베팅 **접수·예약**만 |
 * | `hardBalance` | 체인 최종 확정을 확인함. `balanceOf` 의 DB 투영 | 베팅 **온체인 전송** · **인출** |
 * | `softReserved` · `hardReserved` | 각 칸 **안에서** 잠긴 금액 | — |
 *
 * ```text
 * 가용 베팅액 = (softBalance − softReserved) + (hardBalance − hardReserved)
 * 가용 인출액 =                                hardBalance − hardReserved
 * ```
 *
 * 🔴 **`*Reserved` 는 더하는 값이 아니라 빼는 값이다.** Soft 1000 중 300 을 예약하면
 * 총액은 여전히 1000 이다. 1300 이 아니다.
 *
 * ## 접수는 차감하지 않는다 — 예약한다
 *
 * ```text
 * 옛 모델:  접수 → 잔액 −  ⋯ 실패 → 잔액 +   (두 번 움직인다)
 * 새 모델:  접수 → 예약 +  ⋯ 실패 → 예약 −   (잔액은 안 움직인다)
 *                        ⋯ 성공 → 잔액 − , 예약 −
 * ```
 *
 * 이것이 이중 지급을 **구조적으로** 막는다. 옛 환불은 두 번 실행되면 잔액이 두 번 늘지만,
 * 예약 해제는 두 번 실행돼도 이미 0 이면 아무 일도 일어나지 않는다.
 *
 * ## 왜 `$executeRaw` 인가
 *
 * 판정과 갱신이 **한 문장**이어야 동시 요청 둘이 같은 잔액을 읽어 둘 다 통과하는 일이 없다.
 * 기존 코드가 `updateMany` + `gte` 로 쓰던 장치와 같은 성질인데, Prisma 의 `where` 는
 * **컬럼끼리 비교하지 못해**(`hardReserved + n <= hardBalance`) 그대로 옮길 수 없다.
 *
 * ⚠️ 그 대가로 이 문장들은 **타입 검사 밖**이다. 컬럼명을 바꾸면 컴파일이 아니라 런타임에
 * 깨진다. 그래서 raw 문장을 이 파일 하나에 가두고 통합 스펙으로 덮는다.
 *
 * ⚠️ **컬럼명은 따옴표 붙은 camelCase 다.** 이 스키마에는 `@map` 이 없어서 DB 컬럼도
 * `"hardReserved"` 다 — `hard_reserved` 로 쓰면 런타임에 컬럼을 못 찾는다.
 *
 * ## 대사 기준 — Hard 는 체인 잔액의 투영이다 (완료 기준 3)
 *
 * `hardBalance = balanceOf(지갑)` 은 **정지 상태에서만** 성립한다. 정지 상태란 그 사용자에게
 * ⓐ 미확정 충전(`PAID`)이 없고 ⓑ 전송했으나 인덱싱되지 않은 베팅·인출이 없는 순간이다.
 *
 * | 시점 | 기대 | 차이의 뜻 |
 * |---|---|---|
 * | 제출(민팅·배치 전송) 직후 | `hardBalance < balanceOf` 일 수 있다 | 전송했으나 아직 인덱싱 안 된 금액 |
 * | 확정 후 · 정지 상태 | **정확히 같다** | — |
 * | 재조직 | `hardBalance > balanceOf` | 되돌림 대상 |
 *
 * 진행 중인 흐름이 있으면 차이가 나는 것이 정상이고, **차이의 크기가 진행 중인 금액과
 * 일치하는지**를 본다. 실제 대사 실행과 재조직 되돌림은 358·363 이 붙인다.
 *
 * ## 이 모듈은 leaf 다
 *
 * `modules/` · `indexer/` · `relayer/` 가 모두 이것을 부르므로, 반대로 이 모듈은 그 어느 것도
 * import 하지 않는다. `.dependency-cruiser.cjs` 의 `balance-must-stay-leaf` 가 지킨다.
 * Nest provider 가 아닌 **평범한 함수**인 이유도 같다 — 인덱서 핸들러에서도 불려야 한다.
 * 모든 함수가 호출자의 `tx` 를 받아 **그 트랜잭션 안에서** 실행된다. 자기 트랜잭션을 열지 않는다.
 */

import {
  BET_STATUSES,
  CHARGE_STATUSES,
  POINT_DIRECTIONS,
  SERVER_REJECT_REASONS,
} from '@app/shared';
import type { Prisma } from '../generated/prisma/client';

const QUEUED = BET_STATUSES[0];
const REJECTED = BET_STATUSES[2];
const CHARGE = POINT_DIRECTIONS[0];
const PAID = CHARGE_STATUSES[1];
const COMPLETED = CHARGE_STATUSES[2];
/**
 * 회수로 취소된 베팅의 거절 사유 (S15P21A503-458).
 *
 * 리터럴을 쓰지 않는다 — 이 값은 **화면 문구로 번역되는 코드**이고, 카탈로그와 한 글자라도
 * 어긋나면 사용자가 *"온체인 반영에 실패했습니다"* 라는 **거짓 설명**을 본다(FE 폴백).
 */
const SOFT_CLAWBACK = SERVER_REJECT_REASONS[0].code;

/** 예약을 가진 두 종류. 베팅과 인출이 `hardReserved` 한 칸을 나눠 쓴다. */
export type ReservationKind = 'BET' | 'WITHDRAW';

/** 한 건이 각 칸에서 잠근 금액. 합은 언제나 그 건의 `amount` 다. */
export interface ReservationSplit {
  reservedSoft: bigint;
  reservedHard: bigint;
}

/** 선지급 한도. 값은 호출자가 넘긴다 — 이 모듈은 `ConfigService` 를 받지 못한다. */
export interface SoftGrantLimits {
  /** 사용자 한 명의 Soft 총액 상한 */
  softMax: bigint;
  /** 사용자 한 명의 미확정(`PAID`) 충전 건수 상한 */
  pendingMax: number;
  /**
   * 사용자 한 명이 **하루(KST 달력일)에** 충전할 수 있는 총액 상한 (S15P21A503-648).
   *
   * 🔴 {@link softMax} 와 **세는 대상이 다르다.** 저쪽은 *지금 미확정인 Soft* 라 확정되면
   * 0 으로 돌아가지만, 이쪽은 확정돼도 줄지 않는다 — 자정까지 유지된다.
   */
  dailyMax: bigint;
  /**
   * {@link dailyMax} 를 재는 하루가 시작된 순간. `common/time/kst.ts` 의 `kstDayStart` 가
   * 만든다.
   *
   * 🔴 **경계를 이 모듈이 계산하지 않는다.** 조회 쪽(S15P21A503-649)이 화면에 내려줄
   * 사용량·리셋 시각과 **같은 값이어야** *"막힌 이유"* 와 *"보여준 잔여"* 가 어긋나지
   * 않는다. 그래서 한도값과 마찬가지로 호출자가 준다.
   */
  dayStart: Date;
}

export type ReserveResult =
  | { ok: true; split: ReservationSplit }
  | { ok: false; reason: 'INSUFFICIENT_BALANCE' };

export type GrantResult =
  | { ok: true }
  | {
      ok: false;
      reason:
        | 'SOFT_LIMIT_EXCEEDED'
        | 'SOFT_PENDING_LIMIT_EXCEEDED'
        | 'DAILY_CHARGE_LIMIT_EXCEEDED';
    };

/**
 * 원시 질의 결과의 금액 칸.
 *
 * SQL 에서 `::text` 로 캐스팅해 받는다. 드라이버가 int8 을 무엇으로 주는지에 기대지 않기
 * 위해서다 — number 로 좁혀지면 큰 금액이 조용히 정밀도를 잃는다.
 */
interface AmountTextRow {
  reservedSoft: string;
  reservedHard: string;
}

// ─────────────────────────────────────────────────────────────
// 충전 — Soft 지급 · Hard 전환 · 회수
// ─────────────────────────────────────────────────────────────

/**
 * 결제 검증이 끝난 충전에 Soft 를 선지급한다.
 *
 * 한도 **세 개**를 갱신과 같은 문장에서 본다. 미리 읽고 비교하면 동시 요청 둘이 같은 값을
 * 보고 둘 다 통과한다. 실패 시에만 어느 한도였는지 되읽는다 — 진단은 실패 경로에만 든다.
 *
 * **상한이 왜 필요한가**: 체인이 죽어 있는 동안 Soft 는 계속 쌓인다. 상한이 없으면 확정
 * 실패 시 회수할 금액이 무한이고, 그 사이 그 Soft 로 접수된 베팅이 전부 죽는다.
 * **상한은 장애 시 손실의 상한이다.**
 *
 * ## 건수는 **자기 줄을 빼고** 센다 (S15P21A503-356)
 *
 * 호출자는 원장 줄을 `PAID` 로 넣은 **다음** 같은 트랜잭션에서 이 함수를 부른다
 * (`softGranted` 를 적을 `chargeId` 가 필요하다). 그래서 자기 자신이 세어지는데, 그대로면
 * `pendingMax = 5` 의 실제 허용치가 **4건**이 된다.
 *
 * `id <> chargeId` 로 제외하면 판정이 *"나 말고 미확정이 상한보다 적은가"* 가 되어,
 * 이 건이 `PAID` 가 된 뒤의 총 미확정 건수가 정확히 상한 이하다. **호출 순서와 무관해지는
 * 것이 이 방식을 고른 이유다** — 줄을 아직 `PAID` 로 넣지 않은 호출자에게도 같은 뜻이다.
 *
 * ## 일일 한도의 집계 세 조각 (S15P21A503-648)
 *
 * | 조각 | 없으면 |
 * |---|---|
 * | `id <> chargeId` | 바로 위와 같은 이유로 **금액이 두 번 세어져** 허용치가 절반이 된다 |
 * | `COALESCE(..., 0)` | 그날 첫 충전에서 `SUM` 이 `NULL` → 조건 전체가 `NULL` → **조용히 실패**한다 |
 * | `SUM(amount)` (`softGranted` 아님) | `COMPLETED` 줄은 `softGranted` 가 0 이라 **확정된 충전이 통째로 빠진다** |
 *
 * 상태 집합이 `PAID` · `COMPLETED` 뿐인 것은 **포인트를 실제로 받은 줄만 센다**는 뜻이다.
 * 거절·한도 초과로 `FAILED` 가 된 줄은 한도를 깎지 않는다 — 받지 못한 포인트다.
 *
 * @param tx 호출자의 트랜잭션
 * @param userId 사용자
 * @param chargeId 충전 원장 줄. **건수·금액 집계에서 제외되는 줄이기도 하다**
 * @param amount 지급액
 * @param limits 한도 (값의 출처는 호출자)
 */
export async function grantSoft(
  tx: Prisma.TransactionClient,
  userId: bigint,
  chargeId: bigint,
  amount: bigint,
  limits: SoftGrantLimits,
): Promise<GrantResult> {
  const updated = await tx.$executeRaw`
    UPDATE "users"
       SET "softBalance" = "softBalance" + ${amount}
     WHERE "id" = ${userId}
       AND "softBalance" + ${amount} <= ${limits.softMax}
       AND (SELECT COUNT(*) FROM "point_transactions"
             WHERE "userId" = ${userId}
               AND "direction" = ${CHARGE}
               AND "status" = ${PAID}
               AND "id" <> ${chargeId}) < ${limits.pendingMax}
       AND ${amount} + COALESCE((SELECT SUM("amount") FROM "point_transactions"
             WHERE "userId" = ${userId}
               AND "direction" = ${CHARGE}
               AND "status" IN (${PAID}, ${COMPLETED})
               AND "id" <> ${chargeId}
               AND "createdAt" >= ${limits.dayStart}), 0) <= ${limits.dailyMax}
  `;

  if (updated === 0) {
    return {
      ok: false,
      reason: await diagnoseGrantFailure(tx, userId, chargeId, amount, limits),
    };
  }

  await tx.pointTransaction.update({
    where: { id: chargeId },
    data: { softGranted: amount },
  });

  return { ok: true };
}

/**
 * 그 사용자가 `since` 이후 **실제로 지급받은** 충전 금액의 합 (S15P21A503-648 · 649).
 *
 * ## 🔴 판정과 조회가 같은 답을 내야 한다
 *
 * 이 합이 일일 충전 한도의 분모다. 쓰는 곳이 둘이고 **어긋나면 조용히 틀린다.**
 *
 * | 부르는 곳 | 쓰임 |
 * |---|---|
 * | {@link grantSoft} 의 실패 진단 | *"왜 막혔나"* — 자기 줄을 제외한다 |
 * | 잔액 조회 (S15P21A503-649) | *"오늘 얼마나 더 되나"* — 제외할 줄이 없다 |
 *
 * 갈리면 **화면이 "1,000 남았다"고 한 금액이 서버에서 거절되고**, 그 거절은 결제가 승인된
 * 뒤라 `REFUND_REQUIRED:`(사람이 환불해야 하는 실패)로 남는다. 그래서 두 곳이 각자 질의를
 * 들지 않고 이 함수 하나를 쓴다.
 *
 * ⚠️ **{@link grantSoft} 의 `UPDATE` 안 서브쿼리는 여전히 따로다.** 판정과 갱신이 한
 * 문장이어야 동시 요청 둘이 함께 통과하지 못하므로 함수로 뺄 수 없다. 남은 중복은 그
 * 하나뿐이고, 고칠 때 **이 함수와 함께** 고쳐야 한다.
 *
 * ## 세는 집합
 *
 * `PAID` · `COMPLETED` 만 — **포인트를 실제로 받은 줄**이다. 거절·한도 초과로 `FAILED` 가
 * 된 줄은 받지 못한 포인트라 한도를 깎지 않는다. 합산 대상은 `amount` 이지 `softGranted`
 * 가 아니다 — 확정된 줄은 그 칸이 0 으로 비워진다.
 *
 * @param client 트랜잭션 클라이언트 또는 평범한 Prisma 클라이언트. **자기 트랜잭션을 열지 않는다**
 * @param userId 사용자
 * @param since 하루의 시작. `common/time/kst.ts` 의 `kstDayStart` 가 만든다
 * @param excludeChargeId 집계에서 뺄 줄. 판정 경로가 **자기 자신**을 빼는 데 쓴다
 * @returns 합계. 해당하는 줄이 없으면 `0n`
 */
export async function chargedAmountSince(
  client: Prisma.TransactionClient,
  userId: bigint,
  since: Date,
  excludeChargeId?: bigint,
): Promise<bigint> {
  const result = await client.pointTransaction.aggregate({
    _sum: { amount: true },
    where: {
      userId,
      direction: CHARGE,
      status: { in: [PAID, COMPLETED] },
      createdAt: { gte: since },
      ...(excludeChargeId === undefined
        ? {}
        : { id: { not: excludeChargeId } }),
    },
  });

  // 해당 줄이 없으면 Prisma 가 null 을 준다. 호출자마다 `?? 0n` 을 들면 한 곳만 빠뜨렸을 때
  // 조용히 NaN 이 아니라 **타입 오류 없는 undefined 연산**이 된다.
  return result._sum.amount ?? 0n;
}

/**
 * 실패 경로 전용 — 세 한도 중 어느 쪽이 걸렸는지 되읽는다.
 *
 * ## 🔴 순서가 곧 사용자에게 할 말이다
 *
 * 일일 한도와 Soft 한도가 **함께** 걸릴 수 있다 — 이 순서를 정할 당시(S15P21A503-648)는
 * 기본값이 둘 다 `100,000` 이라 대개 그랬다. 그때 Soft 를 답하면 사용자는 *"확정되면
 * 다시 된다"* 로 읽지만 실제로는 자정까지 안 된다. **둘 다 참이면 더 오래 막히는 쪽을
 * 말한다** — 그래서 일일이 맨 앞이다.
 *
 * ⚠️ 일일 한도 기본값이 1조가 된 지금(S15P21A503-908)은 평소 Soft 쪽만 걸리지만, 순서의
 * 근거는 값이 아니라 *"더 오래 막히는 쪽 우선"* 이라 그대로 성립한다. 일일이 안 걸리면
 * 첫 분기가 그냥 통과할 뿐이다.
 *
 * 기존 둘의 상대 순서(Soft → 건수)는 그대로 두었다. 앞에 하나가 끼어들 뿐이라, 기존 두
 * 한도만 걸리는 경우의 답은 한 글자도 바뀌지 않는다.
 *
 * ⚠️ **`Promise.all` 로 묶지 않는다.** 호출자의 인터랙티브 트랜잭션은 커넥션 하나를 쓰므로
 * 동시 실행이 이득이 없고, 여기는 실패 경로라 왕복 한 번이 더 드는 것이 문제가 되지 않는다.
 */
async function diagnoseGrantFailure(
  tx: Prisma.TransactionClient,
  userId: bigint,
  chargeId: bigint,
  amount: bigint,
  limits: SoftGrantLimits,
): Promise<
  | 'SOFT_LIMIT_EXCEEDED'
  | 'SOFT_PENDING_LIMIT_EXCEEDED'
  | 'DAILY_CHARGE_LIMIT_EXCEEDED'
> {
  const today = await chargedAmountSince(tx, userId, limits.dayStart, chargeId);

  if (amount + today > limits.dailyMax) {
    return 'DAILY_CHARGE_LIMIT_EXCEEDED';
  }

  const user = await tx.user.findUniqueOrThrow({
    where: { id: userId },
    select: { softBalance: true },
  });

  return user.softBalance + amount > limits.softMax
    ? 'SOFT_LIMIT_EXCEEDED'
    : 'SOFT_PENDING_LIMIT_EXCEEDED';
}

/**
 * 민팅이 최종 확정된 충전을 Soft 에서 Hard 로 옮긴다.
 *
 * 🔴 **전환은 이동이지 지급이 아니다.** `softBalance + hardBalance` 가 변하지 않는다 —
 * 티켓이 말한 *"총 지급액을 중복 증가시키지 않는다"* 가 이 성질이다.
 *
 * `softGranted` 가 0 인 줄(이관 이전에 떠 있던 `PAID`)에도 그대로 쓸 수 있다.
 * `soft −= 0` · `hard += value` 가 되어 옛 동작과 정확히 같다.
 *
 * ⚠️ **이 함수 자체는 멱등이 아니다.** 두 번 부르면 Hard 가 두 번 는다. 중복 방지는
 * 호출자의 상태 전이(`PAID` → `COMPLETED` 조건부 갱신)가 맡는다 — 인덱서가 이미 그렇게 한다.
 *
 * 마지막에 재배정을 부른다. 가용 Hard 가 늘었으므로 Soft 에 걸려 전송되지 못하던 베팅을
 * 그 자리에서 살릴 수 있다.
 *
 * @param amount 체인 로그가 말한 민팅액. 원장 줄의 `amount` 가 아니라 **실제 이동한 값**이다
 */
export async function confirmToHard(
  tx: Prisma.TransactionClient,
  userId: bigint,
  chargeId: bigint,
  amount: bigint,
): Promise<void> {
  await tx.$executeRaw`
    UPDATE "users" u
       SET "softBalance" = u."softBalance" - c."softGranted",
           "hardBalance" = u."hardBalance" + ${amount}
      FROM "point_transactions" c
     WHERE c."id" = ${chargeId} AND u."id" = ${userId}
  `;

  await tx.pointTransaction.update({
    where: { id: chargeId },
    data: { softGranted: 0n },
  });

  await rebalanceReservations(tx, userId);
}

/**
 * 확정에 실패한 충전의 Soft 를 회수하고, 그 Soft 에 기대던 예약을 정리한다.
 *
 * ```text
 * ① soft −= softGranted ; softGranted = 0
 * ② while softReserved > softBalance:
 *        가장 최근(LIFO) 대기 베팅 하나를 통째로 해제
 * ```
 *
 * **②가 LIFO 인 이유**: 실패한 충전에 기대어 생긴 예약은 그 충전 **이후**에 만들어진
 * 것들이다. 최근 것부터 걷어야 원인에 가장 가까운 예약이 걸린다.
 *
 * **"남는 Hard 로 살려 보는" 단계를 두지 않는다.** 불변식 I9 에 의해 `softReserved > 0`
 * 이면 가용 Hard 는 0 이다 — 살릴 Hard 자체가 존재할 수 없다. 다만 해제된 베팅이 Hard 를
 * 함께 놓아 주므로, `releaseReservation` 안의 재배정이 **남은 대기 베팅을 곧바로 전송 가능
 * 상태로 올린다.** 충전 하나가 실패해도 나머지가 최대한 살아남는다.
 *
 * 🔴 **회수 대상은 `reservedSoft > 0` 인 베팅뿐이다.** 릴레이어가 집는 베팅은
 * `reservedSoft = 0` 이라 두 집합이 겹치지 않는다 — 전송 중인 건을 뒤에서 취소하는 경쟁이
 * 생길 수 없다. 조건을 `status = QUEUED` 같은 것으로 넓히면 그 보장이 깨진다.
 *
 * ⚠️ **호출자가 없는 상태로 먼저 들어온다** — 충전 실패 복구는 S15P21A503-359 다.
 *
 * @returns 통째로 해제한 베팅 ID 들. 호출자가 로그·후속 처리에 쓴다
 */
export async function clawbackSoft(
  tx: Prisma.TransactionClient,
  userId: bigint,
  chargeId: bigint,
): Promise<bigint[]> {
  await tx.$executeRaw`
    UPDATE "users" u
       SET "softBalance" = u."softBalance" - c."softGranted"
      FROM "point_transactions" c
     WHERE c."id" = ${chargeId} AND u."id" = ${userId}
  `;

  await tx.pointTransaction.update({
    where: { id: chargeId },
    data: { softGranted: 0n },
  });

  const released: bigint[] = [];

  // 초과분이 사라질 때까지 최근 예약부터 통째로 걷는다. 부분 해제를 하지 않는 이유는
  // 베팅이 `amount` 전액 예약돼야 성립하기 때문이다 — 300 짜리 예약을 200 으로 줄이면
  // 전송할 수도, 취소된 것도 아닌 중간 상태가 된다.
  for (;;) {
    const user = await tx.user.findUniqueOrThrow({
      where: { id: userId },
      select: { softBalance: true, softReserved: true },
    });

    if (user.softReserved <= user.softBalance) break;

    const victim = await tx.bet.findFirst({
      where: { userId, status: QUEUED, reservedSoft: { gt: 0n } },
      orderBy: { createdAt: 'desc' },
      select: { id: true },
    });

    // 있을 수 없는 상태(초과분은 남았는데 걷을 예약이 없다)에서 무한 루프에 빠지지 않는다.
    if (!victim) break;

    await tx.bet.update({
      where: { id: victim.id },
      data: { status: REJECTED, failReason: SOFT_CLAWBACK },
    });
    await releaseReservation(tx, 'BET', victim.id);
    released.push(victim.id);
  }

  return released;
}

/**
 * 재조직으로 근거를 잃은 확정을 되돌린다 — {@link confirmToHard} 의 역연산
 * (S15P21A503-359, 정책 §5-1 ⑤).
 *
 * ```text
 * ① hardBalance − amount < 0 이면  →  아무것도 하지 않고 false
 * ② hard −= amount ; soft += amount ; softGranted = amount
 * ③ 호출자가 원장 줄을 COMPLETED → PAID 로 낮춘다
 * ```
 *
 * ## 🔴 ①이 이 함수의 핵심이다 — 정책 §10-4 의 구멍을 닫는다
 *
 * 되돌리려는 Hard 를 **이미 베팅·인출로 소비했으면 토큰이 나가 버린 상태**다.
 *
 * ```text
 * 민팅 1000 확정          hard = 1000
 * 베팅 1000 온체인 확정    hard =    0   ← 나갔다. 코드가 못 돌린다
 * 민팅 블록 재조직         hard −= 1000 → −1000
 * ```
 *
 * 음수를 만들면 **불변식 I2·I7·I8 이 동시에 깨져 이후 모든 잔액 계산이 오염된다.**
 * 정책 §10-4 는 이 경우의 처방을 적어 두지 않았다 — *"후속 예약을 보류 대상으로 표시"* 는
 * 음수를 되돌리지 못한다. 여기서는 **되돌리지 않고 사람을 부르는 쪽**을 고른다. 나간 토큰은
 * 어차피 코드가 회수할 수 없고, 오염된 잔액은 그 위의 모든 판정을 조용히 틀리게 만든다.
 *
 * ## 예약은 건드리지 않는다
 *
 * 되돌림이 가용 Hard 를 줄이므로 `hardReserved > hardBalance` 가 될 수 있는데,
 * **자동으로 베팅을 죽이지 않는다** (정책 §5-1 ⑤ *"재조직은 드물고 잘못 죽이면 되살릴 수
 * 없다"*). 호출자가 그 상태를 감지해 경고를 남긴다.
 *
 * 재배정(`rebalanceReservations`)도 부르지 않는다 — 그것은 가용 Hard 가 **늘** 때 도는
 * 것이고 여기서는 줄어든다.
 *
 * @param tx 호출자의 트랜잭션
 * @param userId 사용자
 * @param chargeId 되돌릴 충전 원장 줄
 * @param amount 되돌릴 금액 (그 충전의 `amount`)
 * @returns 되돌렸으면 true. **false 면 잔액이 음수가 되어 되돌리지 않았다**
 */
export async function revertToSoft(
  tx: Prisma.TransactionClient,
  userId: bigint,
  chargeId: bigint,
  amount: bigint,
): Promise<boolean> {
  // 판정과 갱신이 한 문장이다(§1-4 A). 읽고 나서 쓰면 동시 되돌림 둘이 같은 잔액을 보고
  // 둘 다 통과해 음수가 된다 — 이 함수가 막으려는 바로 그 상태다.
  const updated = await tx.$executeRaw`
    UPDATE "users"
       SET "hardBalance" = "hardBalance" - ${amount},
           "softBalance" = "softBalance" + ${amount}
     WHERE "id" = ${userId} AND "hardBalance" >= ${amount}
  `;

  if (updated === 0) return false;

  await tx.pointTransaction.update({
    where: { id: chargeId },
    data: { softGranted: amount },
  });

  return true;
}

/**
 * 대사해도 되는 사용자인지 — **정지 상태 판정** (S15P21A503-359).
 *
 * `hardBalance = balanceOf(지갑)`(불변식 I7)은 **진행 중인 흐름이 하나도 없을 때만**
 * 성립한다. 그러지 않고 비교하면 정상 운영 중에도 매번 어긋나고, 돈을 다루는 시스템에서
 * **오경보는 무경보만큼 나쁘다.**
 *
 * ```text
 * ⓐ 미확정(PAID) 충전이 없다        → 채굴됐는데 확정 전인 민팅이 없다
 * ⓑ hardReserved = 0                → 전송됐는데 인덱싱 전인 베팅·인출이 없다
 * ⓒ softReserved = 0                → 대기 중인 베팅이 없다
 * ⓓ 수령 대기 중인 상금이 없다      → 채굴됐는데 인덱싱 전인 claim 이 없다
 * ```
 *
 * 🔴 **ⓑ 가 성립하는 이유가 이 판정의 핵심이다.** `consumeReservation` 은 **인덱서가
 * 온체인 확정을 볼 때** 호출된다. 그래서 전송했지만 아직 인덱싱되지 않은 베팅·인출은
 * 예약을 그대로 들고 있다 — 예약 두 칸이 곧 *"진행 중"* 표식이다.
 *
 * ⓓ 만 다른 테이블(`bets`)을 본다. 수령은 **받는 쪽**이라 예약을 쓰지 않아 ⓑ 에 안 걸린다.
 * 조회만 하고 갱신하지 않는다 — `bets` 의 상태 갱신은 다른 담당의 몫이다.
 *
 * @param tx 호출자의 트랜잭션 또는 Prisma 클라이언트
 * @param userId 사용자
 * @returns 정지 상태면 true. **false 면 대사하면 안 된다**
 */
export async function isQuiescent(
  tx: Prisma.TransactionClient,
  userId: bigint,
): Promise<boolean> {
  const user = await tx.user.findUnique({
    where: { id: userId },
    select: { softReserved: true, hardReserved: true },
  });
  if (user === null) return false;
  if (user.softReserved !== 0n || user.hardReserved !== 0n) return false;

  const pendingCharge = await tx.pointTransaction.findFirst({
    where: { userId, direction: CHARGE, status: PAID },
    select: { id: true },
  });
  if (pendingCharge !== null) return false;

  const pendingClaim = await tx.bet.findFirst({
    where: { userId, claimTxHash: { not: null }, claimedAt: null },
    select: { id: true },
  });

  return pendingClaim === null;
}

/**
 * 대사를 마쳤음을 기록한다 (S15P21A503-359).
 *
 * 🔴 **`updatedAt` 을 밀지 않으려고 원시 문장을 쓴다.** 대사 후보 조건이
 * `reconciledAt < updatedAt`(*"마지막 대사 이후 잔액이 바뀐 사람"*)인데, Prisma 의
 * `update` 는 `@updatedAt` 을 자동으로 갱신한다. 그러면 이 기록 자체가 `updatedAt` 을
 * 밀어 **자기 때문에 다음 틱에 또 후보가 되고**, 조건이 아무 일도 하지 않게 된다.
 *
 * @param tx 호출자의 트랜잭션 또는 Prisma 클라이언트
 * @param userId 사용자
 * @param at 대사 시각
 */
export async function markReconciled(
  tx: Prisma.TransactionClient,
  userId: bigint,
  at: Date,
): Promise<void> {
  await tx.$executeRaw`
    UPDATE "users" SET "reconciledAt" = ${at} WHERE "id" = ${userId}
  `;
}

// ─────────────────────────────────────────────────────────────
// 예약 — 생성 · 소비 · 해제
// ─────────────────────────────────────────────────────────────

/**
 * 베팅 접수 — **Hard 를 우선 소진하고 부족분만 Soft 에서 잠근다.**
 *
 * ```text
 * reservedHard = min(amount, hardBalance − hardReserved)
 * reservedSoft = amount − reservedHard
 * 접수 조건    = reservedSoft ≤ softBalance − softReserved
 * ```
 *
 * **왜 Hard 우선인가**: Hard 로 덮인 베팅은 즉시 전송되고, Soft 에 걸친 베팅은 충전 확정을
 * 기다린다. 빠른 전송이 목적이므로 확정된 것부터 쓴다. 대가로 **가용 인출액이 먼저 줄어든다** —
 * ADR-0009 가 *"전송 지연이 인출액 감소보다 나쁘다"* 로 확정한 사항이다.
 *
 * ## 동시성을 막는 것은 `WHERE` 절이고, `FOR UPDATE` 는 그 위의 안전장치다
 *
 * 실제로 판정하는 것은 `l.s <= l.avail_soft` 다. 이 조건을 지우고 통합 스펙을 돌리면
 * 동시 2건이 **둘 다 통과한다** — 착수 시점에 실측으로 확인했다.
 *
 * `FOR UPDATE` 는 배정량 계산까지 직렬화한다. 배정량이 **읽은 값에 의존하기** 때문이다 —
 * 겹치면 `LEAST(...)` 가 낡은 가용 Hard 로 계산될 수 있다. 잠금이 없어도 PostgreSQL 이
 * 갱신 충돌 시 계획을 재평가해(EvalPlanQual) 대개 옳게 동작하지만, 그것은 이 CTE 가
 * 인라인된다는 **플래너의 판단에 기대는 것**이다. 잠그면 그 의존이 사라진다.
 *
 * 그래서 이 함수만 정책 문서 §1-4 의 **B(행 잠금)** 를 함께 쓴다. 나머지는 전부
 * A(조건부 한 문장)다 — 배정이 없는 인출(`reserveForWithdraw`)은 나눌 것이 없어 A 로 충분하다.
 * 잠금은 한 사용자의 행 하나이고 접수 트랜잭션은 짧다.
 *
 * @returns 성공 시 배정 내역. 부족하면 `ok: false` — 예외를 던지지 않는다.
 *          HTTP 상태 매핑은 호출 모듈의 몫이다
 */
export async function reserveForBet(
  tx: Prisma.TransactionClient,
  userId: bigint,
  betId: bigint,
  amount: bigint,
): Promise<ReserveResult> {
  const rows = await tx.$queryRaw<AmountTextRow[]>`
    WITH locked AS (
      SELECT "id",
             LEAST(${amount}, "hardBalance" - "hardReserved") AS h,
             ${amount} - LEAST(${amount}, "hardBalance" - "hardReserved") AS s,
             "softBalance" - "softReserved" AS avail_soft
        FROM "users"
       WHERE "id" = ${userId}
         FOR UPDATE
    ), moved AS (
      UPDATE "users" u
         SET "hardReserved" = u."hardReserved" + l.h,
             "softReserved" = u."softReserved" + l.s
        FROM locked l
       WHERE u."id" = l."id" AND l.s <= l.avail_soft
      RETURNING l.h AS h, l.s AS s
    ), tagged AS (
      UPDATE "bets" b
         SET "reservedHard" = m.h, "reservedSoft" = m.s
        FROM moved m
       WHERE b."id" = ${betId}
      RETURNING 1 AS done
    )
    SELECT m.h::text AS "reservedHard", m.s::text AS "reservedSoft"
      FROM moved m, tagged
  `;

  const row = rows[0];
  if (!row) return { ok: false, reason: 'INSUFFICIENT_BALANCE' };

  return {
    ok: true,
    split: {
      reservedSoft: BigInt(row.reservedSoft),
      reservedHard: BigInt(row.reservedHard),
    },
  };
}

/**
 * 인출 접수 — **Hard 만 예약한다.**
 *
 * 인출은 체인에 실재하는 토큰을 소각하므로 Soft 를 절대 쓰지 않는다. 체인에 없는 토큰을
 * 소각하려 들면 컨트랙트가 되돌린다. 접수 조건이 `amount ≤ hardBalance − hardReserved`
 * 하나뿐이라 나눌 것이 없고, 조건부 갱신 한 문장으로 끝난다.
 */
export async function reserveForWithdraw(
  tx: Prisma.TransactionClient,
  userId: bigint,
  ptxId: bigint,
  amount: bigint,
): Promise<ReserveResult> {
  const updated = await tx.$executeRaw`
    UPDATE "users"
       SET "hardReserved" = "hardReserved" + ${amount}
     WHERE "id" = ${userId}
       AND "hardReserved" + ${amount} <= "hardBalance"
  `;

  if (updated === 0) return { ok: false, reason: 'INSUFFICIENT_BALANCE' };

  await tx.pointTransaction.update({
    where: { id: ptxId },
    data: { reservedHard: amount },
  });

  return { ok: true, split: { reservedSoft: 0n, reservedHard: amount } };
}

/**
 * 온체인 확정 — 예약을 **소비**한다. 잔액과 잠금이 같은 값만큼 함께 준다.
 *
 * 🔴 **이 자리가 잔액이 실제로 줄어드는 유일한 지점이다.** 옛 모델은 접수가 차감하고
 * 확정 핸들러는 아무것도 하지 않았다. 그래서 `pointBalance` 전수 검색에 잡히지 않는데,
 * 여기를 빠뜨리면 예약이 영원히 풀리지 않고 잔액이 줄지 않아 **같은 돈을 두 번 쓴다.**
 *
 * 가용 Hard 는 변하지 않는다(`hardBalance` 와 `hardReserved` 가 같이 줄므로) — 그래서
 * 재배정을 부르지 않는다.
 *
 * **멱등하다.** 두 번째 호출은 이미 0 이 된 예약을 빼므로 아무 일도 일어나지 않는다.
 */
export async function consumeReservation(
  tx: Prisma.TransactionClient,
  kind: ReservationKind,
  id: bigint,
): Promise<void> {
  if (kind === 'BET') {
    // 🔴 **Soft 예약도 함께 정산한다** (S15P21A503-444, 감사 BAL-01).
    //
    // 아래에서 `bets.reservedSoft` 를 0 으로 덮으므로, 여기서 집계를 빼 주지 않으면
    // 행은 0 인데 `users.softReserved` 만 남아 **I4 가 영구히 깨진다.** 그 붕괴는
    // 조용하고, 이후 `reserveForBet` 의 가용액 계산이 전부 틀어진다.
    //
    // 오늘 이 경로에 `reservedSoft > 0` 인 베팅이 도달하지는 않는다 — 릴레이어가
    // 그런 건을 배치에 싣지 않고(`relayer.service.ts`, 520 이 테스트로 잠갔다),
    // `placeBetBatch` 는 릴레이어만 부를 수 있다(`PredictionMarket.sol:700`).
    // **그래도 원장은 호출자가 무엇이든 스스로 정합해야 한다** — 그 방어선은 원장
    // 밖에 있고 쿼리 두 줄이다.
    //
    // `softBalance` 는 건드리지 않는다. Soft 예약이 걸린 베팅이 확정됐다는 것은 체인에
    // 없는 토큰으로 전송이 일어났다는 뜻이라 **원래 있어서는 안 되는 상황**이고,
    // 여기서 총액까지 추측해 고치면 진짜 원인이 덮인다.
    await tx.$executeRaw`
      UPDATE "users" u
         SET "hardBalance"  = u."hardBalance"  - b."reservedHard",
             "hardReserved" = u."hardReserved" - b."reservedHard",
             "softReserved" = u."softReserved" - b."reservedSoft"
        FROM "bets" b
       WHERE b."id" = ${id} AND u."id" = b."userId"
    `;
    await tx.bet.update({
      where: { id },
      data: { reservedSoft: 0n, reservedHard: 0n },
    });
    return;
  }

  await tx.$executeRaw`
    UPDATE "users" u
       SET "hardBalance"  = u."hardBalance"  - p."reservedHard",
           "hardReserved" = u."hardReserved" - p."reservedHard"
      FROM "point_transactions" p
     WHERE p."id" = ${id} AND u."id" = p."userId"
  `;
  await tx.pointTransaction.update({
    where: { id },
    data: { reservedHard: 0n },
  });
}

/**
 * 거절·만료·실패 — 예약을 **해제**한다. 잔액은 움직이지 않는다.
 *
 * 나간 적 없는 돈을 돌려줄 수는 없다. 그래서 이 자리에 "환불"이라는 말이 없다 — 사용자가
 * 가진 총액은 그대로이고 잠금만 풀린다.
 *
 * 🔴 **끝에서 반드시 재배정을 부른다.** 해제는 `hardReserved` 를 줄이므로 **가용 Hard 가
 * 는다.** `hardBalance` 만 보고 있으면 이 경로를 놓치는데, 그러면 Soft 에 걸린 다른 베팅을
 * 살릴 Hard 가 눈앞에 생겼는데도 그대로 만료된다.
 *
 * **멱등하다.** 예약이 이미 0 이면 아무 일도 일어나지 않는다. 인덱서 재처리·워커 재시작·
 * 복구 스케줄러가 같은 대상을 두 번 불러도 안전하다 — 이 성질이 충전 실패 복구(359)와
 * 베팅 접수(360)가 서로의 파일을 건드리지 않고 협력하는 방법이다.
 */
export async function releaseReservation(
  tx: Prisma.TransactionClient,
  kind: ReservationKind,
  id: bigint,
): Promise<void> {
  let userId: bigint;

  if (kind === 'BET') {
    const bet = await tx.bet.findUniqueOrThrow({
      where: { id },
      select: { userId: true },
    });
    userId = bet.userId;

    await tx.$executeRaw`
      UPDATE "users" u
         SET "hardReserved" = u."hardReserved" - b."reservedHard",
             "softReserved" = u."softReserved" - b."reservedSoft"
        FROM "bets" b
       WHERE b."id" = ${id} AND u."id" = b."userId"
    `;
    await tx.bet.update({
      where: { id },
      data: { reservedSoft: 0n, reservedHard: 0n },
    });
  } else {
    const ptx = await tx.pointTransaction.findUniqueOrThrow({
      where: { id },
      select: { userId: true },
    });
    userId = ptx.userId;

    await tx.$executeRaw`
      UPDATE "users" u
         SET "hardReserved" = u."hardReserved" - p."reservedHard"
        FROM "point_transactions" p
       WHERE p."id" = ${id} AND u."id" = p."userId"
    `;
    await tx.pointTransaction.update({
      where: { id },
      data: { reservedHard: 0n },
    });
  }

  await rebalanceReservations(tx, userId);
}

/**
 * 체인에서 들어온 Hard 를 더한다 — 상금 수령·환급 (S15P21A503-444, 감사 HND-04).
 *
 * ## 왜 원장 안에 있어야 하나
 *
 * 이 연산은 원래 `indexer/handlers/claim.ts` 가 `user.update` 로 직접 하고 있었고,
 * **저장소 전체에서 잔액 네 칸을 원장 밖에서 쓰는 유일한 자리**였다.
 * `schema.prisma` 가 그 컬럼 옆에 못 박아 두었다 — *"이 네 칸을 직접 쓰는 코드는
 * `src/balance/ledger.ts` 하나뿐이어야 한다. depcruise 는 import 방향만 지키므로 컬럼
 * 사용은 전수 검색으로 확인한다."* 정책 354 §3-4 의 확인 방법이 그 전수 검색이다.
 *
 * ## 🔴 재배정이 이 함수 안에 있다
 *
 * 증액은 **가용 Hard 를 늘린다.** §3-2 트리거 표가 그 지점마다 재배정을 요구하는데,
 * 호출자에게 맡기면 다음 호출자가 빠뜨린다 — 빠뜨려도 오류는 나지 않고, Soft 에 걸린
 * 베팅이 살릴 Hard 가 눈앞에 있는데도 그대로 만료될 뿐이다.
 * `confirmToHard` · `releaseReservation` 이 이미 같은 이유로 안쪽에 두고 있다.
 *
 * ## 왜 조건 없는 `increment` 인가
 *
 * 감산과 달리 **하한을 걱정할 필요가 없다.** 이 함수는 컬럼끼리 비교하지 않으므로
 * `$executeRaw` 로 내려갈 이유도 없다 — Prisma 의 원자적 `increment` 로 충분하다.
 *
 * @param amount 체인이 알려 준 금액. 음수를 넣지 않는다 (DB CHECK 가 막는다, ADR-0010)
 */
export async function creditHard(
  tx: Prisma.TransactionClient,
  userId: bigint,
  amount: bigint,
): Promise<void> {
  await tx.user.update({
    where: { id: userId },
    data: { hardBalance: { increment: amount } },
  });

  await rebalanceReservations(tx, userId);
}

/**
 * Soft 에 걸린 예약을 가용 Hard 로 옮긴다 — **가용 Hard 가 느는 모든 지점에서 부른다.**
 *
 * ```text
 * X = min(softReserved, hardBalance − hardReserved)      # 옮길 수 있는 최대량
 * 대기 베팅(reservedSoft > 0)을 deadline 오름차순으로 훑으며 X 를 소진한다
 * ```
 *
 * ## 정렬 키가 `deadline` 인 이유 — `createdAt` 이 아니다
 *
 * **가장 먼저 죽을 베팅부터 살린다.** 옮길 수 있는 Hard 는 유한하므로 누구를 먼저 덮느냐가
 * 곧 **누가 만료되느냐**를 정한다.
 *
 * ```text
 * 베팅 A  10:00 접수 · 만료 20:00   ← 여유 10시간
 * 베팅 B  10:05 접수 · 만료 12:00   ← 2시간 뒤 죽는다
 * ```
 *
 * `createdAt` 순이면 A 를 먼저 덮고 **B 가 만료된다.** 살릴 수 있었는데 순서 때문에 잃는
 * 것이다. 릴레이어의 만료 판정도 `deadline` 을 보므로, 살리는 쪽이 같은 값으로 정렬해야
 * 판정이 어긋나지 않는다.
 *
 * > 회수(`clawbackSoft`)의 LIFO 가 `createdAt` 인 것은 실수가 아니다. 전환은 *"누가 먼저
 * > 죽나"* 를 묻고(시간), 회수는 *"어느 예약이 그 충전 때문에 생겼나"* 를 묻는다(인과).
 * > 질문이 다르므로 키도 다르다.
 *
 * **멱등하다.** 옮길 것이 없으면 아무 일도 하지 않는다.
 *
 * @returns 옮긴 총액. 0 이면 아무 변화가 없었다는 뜻이다
 */
export async function rebalanceReservations(
  tx: Prisma.TransactionClient,
  userId: bigint,
): Promise<bigint> {
  const user = await tx.user.findUniqueOrThrow({
    where: { id: userId },
    select: { softReserved: true, hardBalance: true, hardReserved: true },
  });

  const availableHard = user.hardBalance - user.hardReserved;
  let movable =
    user.softReserved < availableHard ? user.softReserved : availableHard;
  if (movable <= 0n) return 0n;

  const waiting = await tx.bet.findMany({
    where: { userId, status: QUEUED, reservedSoft: { gt: 0n } },
    orderBy: { deadline: 'asc' },
    select: { id: true, reservedSoft: true },
  });

  let moved = 0n;

  for (const bet of waiting) {
    if (movable <= 0n) break;

    const delta = bet.reservedSoft < movable ? bet.reservedSoft : movable;

    await tx.bet.update({
      where: { id: bet.id },
      data: {
        reservedSoft: { decrement: delta },
        reservedHard: { increment: delta },
      },
    });

    movable -= delta;
    moved += delta;
  }

  if (moved > 0n) {
    await tx.user.update({
      where: { id: userId },
      data: {
        softReserved: { decrement: moved },
        hardReserved: { increment: moved },
      },
    });
  }

  return moved;
}

// ─────────────────────────────────────────────────────────────
// 파생 계산 — 잔액을 말하는 곳은 전부 여기를 거친다
// ─────────────────────────────────────────────────────────────

/** 파생 계산에 필요한 네 칸. 조회하는 쪽이 이 모양으로 `select` 한다. */
export interface BalanceColumns {
  softBalance: bigint;
  hardBalance: bigint;
  softReserved: bigint;
  hardReserved: bigint;
}

/** 네 칸을 한 번에 읽을 때 쓰는 `select` 절. 읽는 곳마다 다시 적지 않게 한다. */
export const BALANCE_SELECT = {
  softBalance: true,
  hardBalance: true,
  softReserved: true,
  hardReserved: true,
} as const;

/**
 * 가용 베팅액 — 베팅 접수 판정에 쓴다.
 *
 * API 응답의 `pointBalance` 필드가 말하는 값이 이것이다. 필드명을 유지하는 것은 **의미가
 * 바뀌지 않기 때문**이다 — 그 필드는 옛 모델에서도 "접수에서 차감된 뒤의 값", 곧 지금 걸 수
 * 있는 금액이었다.
 */
export function availableForBet(balance: BalanceColumns): bigint {
  return (
    balance.softBalance -
    balance.softReserved +
    (balance.hardBalance - balance.hardReserved)
  );
}

/**
 * 가용 인출액 — 인출 접수 판정에 쓴다.
 *
 * 가용 베팅액과 **다른 숫자가 되는 것이 이 설계의 핵심이다.** Soft 는 체인에 없는 포인트라
 * 소각할 수 없다. 두 값이 갈라지기 시작하는 것은 선지급(356)이 들어온 뒤부터다.
 */
export function availableForWithdraw(balance: BalanceColumns): bigint {
  return balance.hardBalance - balance.hardReserved;
}
