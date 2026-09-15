import {
  availableForBet,
  availableForWithdraw,
  isQuiescent,
} from '../../src/balance/ledger';
import type { ChainPort } from '../../src/clients/chain/chain.port';
import type { PrismaService } from '../../src/common/prisma/prisma.service';

/**
 * I7 을 함께 보려면 주는 것 (S15P21A503-371).
 *
 * **선택 사항이다.** I7(`hardBalance = balanceOf`)만 체인을 읽어야 성립하는데, 통합 스펙
 * 대부분은 목 체인 위에서 돌아 그 비교가 아무것도 말해 주지 않는다. 그래서 **실 RPC 에
 * 붙은 스펙만** 이 인자를 준다.
 */
export interface ChainReconcileTarget {
  port: ChainPort;
  tokenAddress: string;
}

/**
 * 회계 불변식 I1~I9 전수 검사 (정책 문서
 * [`S15P21A503-354`](../../../docs/result/backend/S15P21A503-354-soft-hard-balance-policy.md) §2-1).
 *
 * ## 왜 공용 파일인가 (S15P21A503-363)
 *
 * 이 검사는 원래 `balance-ledger.integration-spec.ts` 안의 지역 함수였다. 그래서
 * **원장 함수를 직접 부르는 스펙 하나만** 불변식을 봤고, 나머지 스펙들은 각자 관심 있는
 * 칸만 확인했다.
 *
 * 그 배치가 위험한 이유는 **I9 에 있다.** I9(`softReserved > 0 → 가용 Hard = 0`)는 잔액
 * 계산이 아니라 **재배정 호출 지점**을 지키는 그물이다 — 깨졌다는 것은 §3-2 트리거 표에서
 * 빠진 지점이 있다는 뜻이다. 그런데 재배정을 부르는 곳은 원장 밖에 흩어져 있다
 * (`claim.ts` · `transfer.ts` · `relayer.service.ts` · `bet.ts`). **그물이 원장 스펙에만
 * 있으면 정작 빠지기 쉬운 곳을 못 본다.**
 *
 * 그래서 한 곳으로 옮겨, 사슬을 가로지르는 스펙이 **매 시나리오 종료 시점마다** 부른다.
 *
 * ## 소유자
 *
 * S15P21A503-363(이정태). 불변식 정의가 바뀌면 354 정책 문서와 이 파일을 함께 고친다.
 * 사본을 만들지 않는다 — 두 벌이 되면 갈라지고, 갈라진 쪽은 아무것도 지키지 못한다.
 */

/**
 * @param prisma 실 DB 에 연결된 클라이언트
 * @param userId 검사 대상 사용자. 불변식은 **사용자 단위**로 성립한다
 * @param chain 주면 **I7 까지** 본다 (S15P21A503-371). 생략하면 I1~I6 · I8 · I9 만 —
 *   목 체인 위의 기존 스펙은 이 인자를 주지 않으므로 동작이 그대로다
 */
export async function expectInvariants(
  prisma: PrismaService,
  userId: bigint,
  chain?: ChainReconcileTarget,
): Promise<void> {
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: {
      softBalance: true,
      hardBalance: true,
      softReserved: true,
      hardReserved: true,
      // I7 만 쓴다. 인자를 안 주면 읽고 버리는 한 칸이라 비용이 없다.
      walletAddress: true,
    },
  });
  const bets = await prisma.bet.findMany({
    where: { userId, status: 'QUEUED' },
    select: { reservedSoft: true, reservedHard: true },
  });
  const withdrawals = await prisma.pointTransaction.findMany({
    where: {
      userId,
      direction: 'WITHDRAW',
      status: { in: ['REQUESTED', 'BURNED'] },
    },
    select: { reservedHard: true },
  });
  const charges = await prisma.pointTransaction.findMany({
    where: { userId, direction: 'CHARGE' },
    select: { softGranted: true },
  });

  const sum = (xs: bigint[]) => xs.reduce((a, b) => a + b, 0n);

  // I1 · I2 — 가진 것보다 많이 잠글 수 없다.
  expect(user.softReserved).toBeGreaterThanOrEqual(0n);
  expect(user.softReserved).toBeLessThanOrEqual(user.softBalance);
  expect(user.hardReserved).toBeGreaterThanOrEqual(0n);
  expect(user.hardReserved).toBeLessThanOrEqual(user.hardBalance);

  // I3 — Soft 총액은 미확정 충전들의 합이다.
  expect(user.softBalance).toBe(sum(charges.map((c) => c.softGranted)));

  // I4 · I5 — 집계는 실제 예약의 합이다. 베팅과 인출이 Hard 한 칸을 나눠 쓴다.
  expect(user.softReserved).toBe(sum(bets.map((b) => b.reservedSoft)));
  expect(user.hardReserved).toBe(
    sum(bets.map((b) => b.reservedHard)) +
      sum(withdrawals.map((w) => w.reservedHard)),
  );

  // I8 — 가용액은 음수가 될 수 없다 (I1·I2 의 따름정리).
  expect(availableForBet(user)).toBeGreaterThanOrEqual(0n);
  expect(availableForWithdraw(user)).toBeGreaterThanOrEqual(0n);

  // I9 — Soft 예약이 있다는 것은 가용 Hard 가 0 이라는 뜻이다.
  // 🔴 깨지면 재배정을 부르지 않은 지점이 있다는 신호다 (§3-2 트리거 표).
  if (user.softReserved > 0n) {
    expect(availableForWithdraw(user)).toBe(0n);
  }

  // I7 — Hard 는 체인 잔액의 투영이다 (S15P21A503-371).
  //
  // 🔴 **정지 상태에서만 성립한다.** 진행 중인 흐름이 있으면 두 값이 다른 것이 정상이고
  // (`ledger.ts` 의 `isQuiescent` 주석에 네 조건이 있다), 그때 단정하면 정상 운영을
  // 실패로 읽는다 — 돈을 다루는 시스템에서 **오경보는 무경보만큼 나쁘다.**
  //
  // 그래서 이 검사는 조건을 만족할 때만 돈다. 건너뛴 것이 통과로 보이는 것이 마음에
  // 걸리지만, 여기서 정지 상태를 **요구**하면 진행 중 시나리오를 보는 스펙이 전부
  // 깨진다 — 그 판단은 359 가 운영 코드에서 이미 내린 것과 같다.
  if (chain !== undefined && (await isQuiescent(prisma, userId))) {
    const onChain = await chain.port.balanceOf(
      chain.tokenAddress,
      user.walletAddress,
    );
    expect(user.hardBalance).toBe(onChain);
  }
}

/**
 * 스펙이 소유한 **모든 사용자**에 대해 I1\~I9 를 검사한다 (S15P21A503-461).
 *
 * ## 왜 한 명이 아닌가 — 구경꾼이 뚫린다
 *
 * 스펙마다 관심 있는 사용자가 정해져 있고, 단정도 그 한 명만 본다. 그런데 시나리오는
 * 사용자를 한 명만 만들지 않는다 — `settle` 은 셋, `relayer` 는 중간에 `user2` 를,
 * `bet-confirm-reject` 는 안쪽 describe 에서 `otherUserId` 를 만든다.
 *
 * 🔴 **이 구멍은 실측했다.** `consumeReservation` 의 `$executeRaw` 에서 조인 조건
 * `u."id" = b."userId"` 하나를 지우면 **대상 아닌 사용자 전원의 잔액이 깎인다.** 그런데
 * 대상 사용자의 값은 여전히 맞으므로 기존 단정은 전부 통과한다 — 연결 대상 5개 스펙
 * **129건이 한 건도 실패하지 않았다.** 같은 변이가 이 함수를 붙인 뒤에는 128건을 잡는다.
 *
 * `expectInvariants(prisma, userId)` 를 afterEach 에 박았어도 마찬가지였을 것이다.
 * 그래서 **이 함수는 id 가 아니라 `loginId` 목록을 받는다** — 스펙이 시나리오 도중에
 * 만드는 사용자까지, id 를 추적하지 않고도 전부 들어온다.
 *
 * ## 🔴 왜 "DB 의 전 사용자" 가 아닌가 — 한 번 해보고 되돌렸다
 *
 * 처음에는 `findMany()` 로 **DB 에 있는 사용자 전부**를 훑었다. 그 설계는 실제로 깨졌다.
 *
 * 변이 실험이 `hardReserved = -300` 인 사용자를 남긴 채 끝났는데, 그 행을 지우는 훅이
 * 검사 실패로 건너뛰어졌다. 그 뒤로는 **코드를 원상 복구해도** 무관한 스펙들이 그 찌꺼기
 * 하나 때문에 계속 빨갰다. 크래시로 끝난 남의 실행 하나가 다음 사람의 스위트를 세운다.
 *
 * 소유한 계정만 보면 그런 일이 없다 — 그리고 스펙이 만드는 사용자는 전부 `loginId` 가
 * 알려져 있어 잃는 것도 없다.
 *
 * ## ⚠️ 정리 훅보다 **먼저**, 그리고 **별도 훅**으로 등록한다
 *
 * - **먼저**: 대부분의 스펙이 `afterEach` 에서 행을 지운다. 이 검사가 그 뒤에 돌면
 *   사용자가 0 명이라 **아무것도 검사하지 않는다.** jest-circus 는 `afterEach` 를 안쪽
 *   describe → 바깥쪽 순, 같은 블록 안에서는 **정의 순서**대로 돌린다
 *   (`getEachHooksForTest` 가 `push` 로 모은다 — `beforeEach` 만 `unshift` 로 뒤집는다).
 *   즉 **파일 안의 위치가 곧 실행 순서**다. 아래 `users.length` 단정이 그 실수를 소리 나게
 *   만든다.
 * - **별도 훅**: 정리 코드와 같은 훅 안에 넣으면, 검사가 던지는 순간 그 뒤의 삭제문이
 *   실행되지 않아 **망가진 행이 그대로 남는다.** 훅이 따로면 하나가 실패해도 다음 훅은
 *   돈다 (`_callCircusHook` 이 훅별로 오류를 담아 두고 루프를 계속한다).
 *
 * @param loginIds 이 스펙이 만드는 계정 전부. 하나라도 빠지면 그 사용자는 검사되지 않는다
 * @param chain 주면 **I7 까지** 본다 (S15P21A503-371). 여기까지 전파해 두지 않으면 실 체인
 *   스펙이 다중 사용자 I7 을 볼 방법이 없다 — 위 구경꾼 구멍과 같은 이유다
 */
export async function expectInvariantsForAllUsers(
  prisma: PrismaService,
  loginIds: readonly string[],
  chain?: ChainReconcileTarget,
): Promise<void> {
  const users = await prisma.user.findMany({
    where: { loginId: { in: [...loginIds] } },
    select: { id: true },
  });

  // 🔴 0 명이면 통과가 아니라 실패다. 검사할 것이 없었다는 뜻이고, 그 원인은 거의 항상
  // "정리 훅이 먼저 돌았다" 이다 — 조용히 통과하면 그물이 걷힌 줄도 모른다.
  expect(users.length).toBeGreaterThan(0);

  for (const { id } of users) {
    await expectInvariants(prisma, id, chain);
  }
}
