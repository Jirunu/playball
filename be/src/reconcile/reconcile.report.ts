/**
 * @file reconcile.report.ts
 * @description 잔액 대사 보고서의 형태와, 사용자 한 명을 대조하는 순수 함수 (S15P21A503-586).
 */

import { BET_STATUSES, POINT_DIRECTIONS, WITHDRAW_STATUSES } from '@app/shared';
import { isQuiescent } from '../balance/ledger';
import type { ChainPort } from '../clients/chain/chain.port';
import type { PrismaService } from '../common/prisma/prisma.service';

// 🔴 인덱스 대신 구조 분해를 쓴다. CHARGE 와 WITHDRAW 를 맞바꿔 적으면 대사 보고가 충전과
// 인출을 바꿔 세는데, 두 질의가 대칭이라 스펙은 통과하고 결과는 "불일치 없음" 으로 나온다.
const [CHARGE, WITHDRAW] = POINT_DIRECTIONS;
const [REQUESTED, BURNED] = WITHDRAW_STATUSES;
const QUEUED = BET_STATUSES[0];

/**
 * 대조하는 네 기준 (정책 S15P21A503-354 §2-1).
 *
 * 티켓이 지목한 넷이다. I1·I2·I8·I9 는 *"값의 대조"* 가 아니라 *"범위 검사"* 라 성질이
 * 다르고, I1·I2 는 DB CHECK 제약(`..._balance_integrity_constraints`)이 이미 막는다.
 */
export type ReconcileCheck = 'I3' | 'I4' | 'I5' | 'I7';

/** 각 기준이 무엇을 말하는지 — 보고서에 그대로 찍는다 */
export const CHECK_LABEL: Readonly<Record<ReconcileCheck, string>> = {
  I3: 'softBalance = Σ CHARGE.softGranted',
  I4: 'softReserved = Σ QUEUED bets.reservedSoft',
  I5: 'hardReserved = Σ QUEUED bets.reservedHard + Σ 미결 WITHDRAW.reservedHard',
  I7: 'hardBalance = balanceOf(지갑)',
};

/** 어긋난 한 건 */
export interface ReconcileMismatch {
  check: ReconcileCheck;
  /** DB 가 들고 있는 값 */
  actual: bigint;
  /** 근거로부터 계산한 값 */
  expected: bigint;
  /** 기대값이 어디서 나왔는지 — 사람이 다음에 무엇을 볼지 정하는 데 쓴다 */
  detail: string;
}

/**
 * 판정하지 않은 한 건.
 *
 * 🔴 **통과와 구분해서 남긴다.** 건너뛴 것을 통과로 적으면 보고서가 *"다 맞다"* 로 읽힌다 —
 * S15P21A503-371 §8-2 가 지목한 바로 그 문제다.
 */
export interface ReconcileSkip {
  check: ReconcileCheck;
  reason: string;
}

/** 사용자 한 명의 대사 결과 */
export interface UserReconcileReport {
  userId: bigint;
  walletAddress: string;
  /** I7 을 판정할 수 있는 상태였는지 */
  isQuiescent: boolean;
  mismatches: ReconcileMismatch[];
  skipped: ReconcileSkip[];
}

/** I7 을 함께 보려면 주는 것. 없으면 I7 은 `SKIPPED` 다 */
export interface ReconcileChainTarget {
  port: ChainPort;
  tokenAddress: string;
}

/** bigint 합. 빈 배열이면 0 이다 */
function sum(xs: readonly bigint[]): bigint {
  return xs.reduce((a, b) => a + b, 0n);
}

/**
 * 사용자 한 명의 잔액을 네 기준과 대조한다 (S15P21A503-586).
 *
 * ## 🔴 고치지 않는다 — 읽기만 한다
 *
 * 티켓이 명시했고 S15P21A503-359 가 같은 판단을 적어 뒀다 — *"어긋났다는 것은 원인을
 * 모른다는 뜻이다. 원인 없이 잔액을 체인에 맞추면 인덱서가 놓친 이벤트가 나중에 도착해
 * 두 번 반영된다."* 그래서 이 함수에는 **쓰기 경로가 아예 없다.** 플래그도 두지 않는다 —
 * 있으면 언젠가 쓰인다.
 *
 * ## I7 만 게이트가 다르다
 *
 * | 기준 | 진행 중일 때 |
 * |---|---|
 * | I3 · I4 · I5 | **판정한다** — 진행 중에도 성립해야 하는 항등식이다 |
 * | I7 | **판정하지 않는다** — 진행 중이면 두 값이 다른 것이 정상이다 |
 *
 * I7 의 근거: 정책 §2-1 *"진행 중인 흐름이 있으면 차이가 나는 것이 정상"*. S15P21A503-371
 * §5-A-1 2행이 그것을 실물로 보여 준다 — 민팅이 채굴됐지만 확정 전이라 `hardBalance 1,000`
 * 과 `balanceOf 51,000` 이 갈렸고, 차이 50,000 이 진행 중인 충전액과 정확히 같았다.
 *
 * **진행 중이면 `balanceOf` 를 부르지도 않는다.** 판정하지 않을 값을 위해 RPC 를 쓰는 것은
 * 낭비이고, 371 §5-A-4 에서 본 대로 무료 티어는 그 낭비를 타임아웃으로 갚는다.
 *
 * @param prisma 실 DB 클라이언트
 * @param userId 대조할 사용자
 * @param chain 주면 I7 까지 본다. 없으면 I7 은 `SKIPPED`
 * @returns 어긋난 항목과 건너뛴 항목
 */
export async function reconcileUser(
  prisma: PrismaService,
  userId: bigint,
  chain?: ReconcileChainTarget,
): Promise<UserReconcileReport> {
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: {
      walletAddress: true,
      softBalance: true,
      hardBalance: true,
      softReserved: true,
      hardReserved: true,
    },
  });

  // 🔴 네 질의의 `where` 가 곧 판정식의 정의다. 조건 하나가 바뀌면 불변식의 뜻이 바뀐다 —
  // `be/test/fixtures/invariants.ts` 에 있던 것을 **그대로** 옮겼다.
  const [charges, bets, withdrawals] = await Promise.all([
    prisma.pointTransaction.findMany({
      where: { userId, direction: CHARGE },
      select: { softGranted: true },
    }),
    prisma.bet.findMany({
      where: { userId, status: QUEUED },
      select: { reservedSoft: true, reservedHard: true },
    }),
    prisma.pointTransaction.findMany({
      where: {
        userId,
        direction: WITHDRAW,
        status: { in: [REQUESTED, BURNED] },
      },
      select: { reservedHard: true },
    }),
  ]);

  const mismatches: ReconcileMismatch[] = [];
  const skipped: ReconcileSkip[] = [];

  // I3 — Soft 총액은 미확정 충전들의 합이다.
  const grantedSum = sum(charges.map((c) => c.softGranted));
  if (user.softBalance !== grantedSum) {
    mismatches.push({
      check: 'I3',
      actual: user.softBalance,
      expected: grantedSum,
      detail: `CHARGE 줄 ${charges.length}건의 softGranted 합`,
    });
  }

  // I4 — Soft 예약은 대기 중인 베팅의 Soft 배정 합이다.
  const betSoftSum = sum(bets.map((b) => b.reservedSoft));
  if (user.softReserved !== betSoftSum) {
    mismatches.push({
      check: 'I4',
      actual: user.softReserved,
      expected: betSoftSum,
      detail: `QUEUED bets ${bets.length}건의 reservedSoft 합`,
    });
  }

  // I5 — Hard 예약은 **베팅과 인출이 나눠 쓴다.** 한쪽만 더하면 다른 쪽 예약이 통째로
  // 사라진 것처럼 보인다.
  const betHardSum = sum(bets.map((b) => b.reservedHard));
  const withdrawHardSum = sum(withdrawals.map((w) => w.reservedHard));
  const hardReservedSum = betHardSum + withdrawHardSum;
  if (user.hardReserved !== hardReservedSum) {
    mismatches.push({
      check: 'I5',
      actual: user.hardReserved,
      expected: hardReservedSum,
      detail:
        `QUEUED bets ${bets.length}건 ${betHardSum} + ` +
        `미결 WITHDRAW ${withdrawals.length}건 ${withdrawHardSum}`,
    });
  }

  // I7 — Hard 는 체인 잔액의 투영이다. 정지 상태에서만 성립한다.
  const quiescent = await isQuiescent(prisma, userId);

  if (chain === undefined) {
    skipped.push({
      check: 'I7',
      reason:
        '체인 포트가 주어지지 않았다 (mock 어댑터이거나 조회 대상이 아니다)',
    });
  } else if (!quiescent) {
    skipped.push({
      check: 'I7',
      reason:
        '정지 상태가 아니다 — 진행 중인 흐름이 있으면 두 값이 다른 것이 정상이다 ' +
        `(softReserved=${user.softReserved} hardReserved=${user.hardReserved})`,
    });
  } else {
    try {
      const onChain = await chain.port.balanceOf(
        chain.tokenAddress,
        user.walletAddress,
      );
      if (user.hardBalance !== onChain) {
        mismatches.push({
          check: 'I7',
          actual: user.hardBalance,
          expected: onChain,
          detail: `온체인 balanceOf(${user.walletAddress})`,
        });
      }
    } catch (error) {
      // 🔴 조회 실패를 0 으로 읽으면 그것이 곧 거짓 경보다 (359 와 같은 판단).
      skipped.push({
        check: 'I7',
        reason: `온체인 잔액 조회 실패 — ${String(error)}`,
      });
    }
  }

  return {
    userId,
    walletAddress: user.walletAddress,
    isQuiescent: quiescent,
    mismatches,
    skipped,
  };
}
