/**
 * @file 예상 수령액 견적 산식
 * @description 입력 금액을 풀에 더한 가정으로 수령액과 배당률을 구한다.
 * 컨트랙트의 `_rake` · `claimFor` 와 같은 정수 연산을 서버에서 재현한다.
 *
 * ## 이 파일이 공용 패키지에 있는 이유
 *
 * **컨트랙트가 산식을 바꾸면 여기도 같이 바뀌어야 하고, 안 바꿔도 컴파일은 통과한다.**
 * 그 조용한 어긋남이 곧 *"화면에 뜬 금액과 지갑에 들어온 금액이 다르다"* 이므로, 이 패키지의
 * 기준(`README.md` — 한쪽만 바꿨을 때 조용히 틀어지는 값인가)에 정확히 해당한다.
 * `metadata-hash.ts` 가 들어와 있는 것과 같은 이유다.
 *
 * 원래 `be/src/modules/bets/` 에 있었고 S15P21A503-570 이 옮겼다 — `betting-events` 가
 * 같은 산식을 써야 하는데 `no-cross-module-import` 가 모듈 간 직접 import 를 막아서다.
 */

/**
 * 기준점(basis point) 배율. 10000 = 1.00배 = 100%.
 *
 * ⚠️ `betting-events` 의 DTO 가 같은 이름 상수를 따로 선언하고 있다. 원래 이유는 모듈 간
 * import 를 막는 `no-cross-module-import` 였고, 이 파일이 공용 패키지로 온 지금은(-570)
 * 그 벽이 없다. 다만 둘을 합치는 것은 남의 모듈을 고치는 일이라 그 티켓의 범위 밖으로 두었다.
 */
const BASIS_POINT_SCALE = 10_000n;

/** 배당분으로 남기는 비율의 분자·분모. 컨트랙트 `_rake` 의 `95 / 100` 과 같아야 한다. */
const PAYOUT_NUMERATOR = 95n;
const PAYOUT_DENOMINATOR = 100n;

/** 금액을 더한 뒤의 판을 기준으로 한 견적. */
export interface PayoutQuote {
  /** 적중 시 받는 금액. **원금을 포함한다.** */
  expectedPayout: bigint;
  /** 그때의 배당률. 기준점 정수(10000 = 원금 그대로). */
  oddsBp: bigint;
}

/**
 * 풀에서 떼는 수수료. **컨트랙트 `_rake` 와 글자 그대로 같은 모양이어야 한다.**
 *
 * `totalPool * 5 / 100` 으로 구하지 않는다. 배당분과 수수료를 각각 내리면 둘의 합이
 * `totalPool` 보다 작아지는 조합이 생기고(10001 → 9500 + 500 = 10000), 그 1 포인트는 어느
 * 장부에도 없는 돈이 된다. **뺄셈으로 만든 값만이 체인과 일치한다.**
 *
 * 적중자가 0명이면 풀 전체가 수수료다. 이 함수의 호출자는 항상 자기 금액을 승리 풀에
 * 더한 뒤에 부르므로 그 분기를 타지 않지만, 컨트랙트와 같은 모양을 유지하기 위해 남긴다.
 *
 * @param totalPool 전체 풀
 * @param winnerPool 적중 선택지에 걸린 합계
 * @returns 수수료
 */
function rake(totalPool: bigint, winnerPool: bigint): bigint {
  return winnerPool === 0n
    ? totalPool
    : totalPool - (totalPool * PAYOUT_NUMERATOR) / PAYOUT_DENOMINATOR;
}

/**
 * 입력 금액을 풀에 더한 가정으로 수령액과 배당률을 구한다 (S15P21A503-319).
 *
 * ## 왜 현재 배당률로는 이 값을 못 만드는가
 *
 * 상세 조회의 `oddsBp`(S15P21A503-317)는 **요청자의 베팅이 반영되기 전** 값이다. 내가 걸면
 * 그 돈이 분모(내 선택지 풀)와 분자(전체 순풀)에 함께 들어가 배당률이 내려간다.
 *
 *     현재 풀 30000 (선택지0 = 20000)  →  oddsBp = 14250
 *     5000 을 걸면 실제로는 35000 / 25000  →  oddsBp = 13300, 수령 6650
 *
 * 현재 값으로 곱하면 7125 가 나와 **항상 실제보다 후하다.** 그 편차를 없애는 것이 이 함수다.
 *
 * ## 확정값이 아니다
 *
 * 뒤에 들어오는 남의 베팅이 풀을 다시 바꾼다. 실제 지급액은 **마감 시점 풀**로 정해진다.
 * 이 함수가 답하는 것은 *"지금 이 판이 그대로 굳는다면"* 이다.
 *
 * @param totalPool 지금까지의 전체 풀 (내 금액을 더하기 전)
 * @param optionPool 지금까지 그 선택지에 걸린 합계 (내 금액을 더하기 전)
 * @param amount 걸려는 금액. 0보다 커야 한다 (호출 전에 `minBet` 검사를 통과한다)
 * @returns 원금을 포함한 수령액과 그때의 배당률
 */
export function quotePayout(
  totalPool: bigint,
  optionPool: bigint,
  amount: bigint,
): PayoutQuote {
  // 내 금액은 두 풀에 동시에 들어간다. 하나만 더하면 실제로 존재할 수 없는 판이 된다.
  const newTotalPool = totalPool + amount;
  const newOptionPool = optionPool + amount;

  const netPool = newTotalPool - rake(newTotalPool, newOptionPool);

  // 곱셈을 먼저 하고 나눗셈은 마지막 한 번만 한다. 비율을 먼저 내리면 대부분 0 이 된다.
  return {
    expectedPayout: (amount * netPool) / newOptionPool,
    oddsBp: (netPool * BASIS_POINT_SCALE) / newOptionPool,
  };
}

/**
 * 서버 산식이 체인보다 후해졌는지 본다 (S15P21A503-319).
 *
 * ## 왜 한 방향만 보는가
 *
 * `totalPool` 은 DB 의 `CONFIRMED` 합이고, 그 상태는 인덱서가 **온체인 로그를 보고서만**
 * 쓴다. 조회 기준 블록은 인덱서가 처리한 블록보다 앞이거나 같으므로 `DB ≤ 체인` 이고,
 * 내림은 단조라 **산식이 같은 한** 아래가 항상 성립한다.
 *
 *     floor(DB 전체풀 × 95/100)  ≤  체인이 답한 netPool
 *
 * 그래서 `>` 는 인덱서 지연으로 설명되지 않는다 — 서버가 체인보다 후하게 계산한다는 뜻이고,
 * 그것이 곧 **화면이 지갑보다 큰 숫자를 약속하는 상태**다. 반대 방향은 지연이므로 통과시킨다.
 * 양방향 일치를 요구하면 베팅이 체결될 때마다 견적이 잠깐 사라진다.
 *
 * ⚠️ **수수료가 낮아지는 방향은 잡지 못한다.** 지연과 구분되지 않기 때문이다. 그때 견적은
 * 실제보다 작게 나온다 — 약속을 어기는 쪽이 아니라 이 비대칭을 받아들인다.
 *
 * @param totalPool DB 집계 전체 풀
 * @param chainNetPool 체인이 답한 순풀
 * @returns 서버 산식이 더 후하면 true
 */
export function overpromisesAgainstChain(
  totalPool: bigint,
  chainNetPool: bigint,
): boolean {
  return totalPool - rake(totalPool, totalPool) > chainNetPool;
}
