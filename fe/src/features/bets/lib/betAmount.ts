/**
 * 베팅 금액 검증·표시. 아무것도 import 하지 않는 순수함수만 둔다.
 *
 * `point-charge` 의 `checkAmount` 와 모양이 같지만 **한계값을 인자로 받는다** — 충전은 상수
 * 하한·상한이고, 베팅은 **이벤트마다 다르고 보유 잔액까지 걸린다.**
 */

/**
 * 표시용 천 단위 구분.
 *
 * 검증을 통과한 값만 들어오는 자리도 있지만 **서버가 준 값이 그대로 오는 자리도 있다**
 * (`MyBetsPage`·`PublicEventDetail` 의 금액 칸). 파서는 `typeof === 'string'` 까지만 보고 숫자로
 * 읽히는지는 확인하지 않으므로, 여기서 던지면 그 화면이 통째로 폴백으로 바뀐다.
 * 읽을 수 없으면 **원본을 그대로 보여준다** — 금액을 못 읽었다고 화면을 죽이는 것보다
 * 서버가 준 값을 보여주는 편이 사용자에게도 문의에도 낫다(`auth/MyProfilePage` 와 같은 판단).
 */
export function formatPoint(value: string): string {
  try {
    return BigInt(value).toLocaleString('ko-KR')
  } catch {
    return value
  }
}

/**
 * 서버가 준 한계값을 읽는다. 정수 문자열이 아니면 `null` 이다.
 *
 * try/catch 로는 모자라다 — `BigInt('')` 는 던지지 않고 `0n` 이고, `BigInt('0x10')` 은 `16n`
 * 이다. **한계값은 표시가 아니라 판정에 쓰이므로** 조용히 다른 수가 되면 안 된다.
 * 아래 입력 검증과 같은 정규식을 쓴다(`odds.ts` 의 `UNSIGNED_INTEGER` 와 같은 판단).
 */
function toLimit(value: string): bigint | null {
  return /^\d+$/.test(value) ? BigInt(value) : null
}

/** 이벤트가 정한 한계와 내 잔액. 셋 다 정수 문자열이다. */
export type BetLimits = {
  minBet: string
  maxBet: string
  pointBalance: string
}

export type BetAmountCheck = { kind: 'VALID'; amount: string } | { kind: 'INVALID'; reason: string }

/**
 * 걸 금액이 쓸 만한 값인지 본다.
 *
 * 검사 순서가 곧 안내 문구의 우선순위다 — 잔액을 먼저 보면 "100 P 부터" 를 알려줄 기회 없이
 * "포인트가 부족합니다" 가 먼저 나온다. **이벤트 규칙(범위)을 먼저, 내 사정(잔액)을 나중에.**
 *
 * 비교는 전부 `BigInt` 다. 포인트는 체인 값이라 자바스크립트 안전 정수를 넘을 수 있고,
 * `Number()` 를 한 번 거치면 조용히 값이 틀어진다.
 */
export function checkBetAmount(raw: string, limits: BetLimits): BetAmountCheck {
  const trimmed = raw.trim()

  if (trimmed === '') {
    return { kind: 'INVALID', reason: '걸 포인트를 입력해 주세요.' }
  }

  // 숫자만 받는다. 음수 기호·소수점·쉼표를 여기서 함께 걸러낸다. 입력값은 정규식을 통과한
  // 뒤에만 BigInt 로 넘어간다.
  if (!/^\d+$/.test(trimmed)) {
    return { kind: 'INVALID', reason: '숫자만 입력해 주세요. 소수점과 쉼표는 쓸 수 없습니다.' }
  }

  const amount = BigInt(trimmed)

  /*
    ⚠️ **한계값 셋은 서버에서 온다.** 입력값과 달리 이 함수가 검증한 적이 없다 — 이전 주석은
    "BigInt 가 던지는 경로가 없다" 고 적었지만 사실이 아니었다. 셋 중 하나라도 읽을 수 없으면
    비교가 성립하지 않으므로 **통과시키지 않는다.** 여기서 VALID 를 내주면 화면이 "걸 수 있다"
    고 안내한 뒤 서버가 거절한다.
  */
  const minBet = toLimit(limits.minBet)
  const maxBet = toLimit(limits.maxBet)
  const pointBalance = toLimit(limits.pointBalance)

  if (minBet === null || maxBet === null || pointBalance === null) {
    return {
      kind: 'INVALID',
      reason: '베팅 한도를 확인할 수 없습니다. 새로고침 후 다시 시도해 주세요.',
    }
  }

  if (amount < minBet) {
    return { kind: 'INVALID', reason: `최소 ${formatPoint(limits.minBet)} P 부터 걸 수 있습니다.` }
  }

  if (amount > maxBet) {
    return {
      kind: 'INVALID',
      reason: `이 경기는 최대 ${formatPoint(limits.maxBet)} P 까지 걸 수 있습니다.`,
    }
  }

  if (amount > pointBalance) {
    return {
      kind: 'INVALID',
      reason: `보유 포인트가 ${formatPoint(limits.pointBalance)} P 입니다. 충전 후 다시 시도해 주세요.`,
    }
  }

  // 문자열로 되돌린다. "01000" 을 "1000" 으로 정규화해 서명·요청에 실리는 값과 화면 표시를
  // 맞춘다. 백엔드도 앞자리 0 을 400 으로 막는다(`/^[1-9]\d*$/`).
  return { kind: 'VALID', amount: amount.toString() }
}

export type BetGate = { kind: 'OPEN' } | { kind: 'BLOCKED'; reason: string }

/**
 * 지금 이 경기에 걸 수 있는지 본다.
 *
 * **`status` 를 1차 기준으로 쓴다**(코드 규칙 6). 프론트가 자기 시계로 상태를 뒤집지 않는다.
 * 다만 마감 잡이 폴링 주기만큼 늦게 돌아서 **표시 마감이 지났는데 `status` 가 아직 `OPEN`**
 * 인 구간이 있어, 그 구간만 시각으로 보완한다 — 백엔드 `assertOpen` 이 하는 것과 같다.
 *
 * 🔴 판정 기준은 `displayClosesAt` 이다. `closesAt`(온체인 마감)까지 열어두면 막판 베팅이
 * 배치가 체인에 도착하기 전에 마감을 넘겨 **접수는 되고 온체인에서 전부 거절된다.**
 */
export function resolveBetGate(
  event: { status: string; displayClosesAt: string },
  now: number,
): BetGate {
  if (event.status === 'CLOSED') return { kind: 'BLOCKED', reason: '베팅이 마감된 경기입니다.' }
  if (event.status === 'SETTLED') return { kind: 'BLOCKED', reason: '정산이 끝난 경기입니다.' }
  if (event.status === 'CANCELLED') return { kind: 'BLOCKED', reason: '취소된 경기입니다.' }
  if (event.status !== 'OPEN') {
    return { kind: 'BLOCKED', reason: '지금은 베팅할 수 없는 경기입니다.' }
  }

  const displayClosesAt = Date.parse(event.displayClosesAt)
  // 파싱이 안 되면 시각으로 판단하지 않는다. status 가 OPEN 인데 화면이 스스로 막으면
  // 서버가 받는 베팅을 프론트만 거부하는 상태가 된다.
  if (Number.isFinite(displayClosesAt) && now >= displayClosesAt) {
    return { kind: 'BLOCKED', reason: '베팅이 마감된 경기입니다.' }
  }

  return { kind: 'OPEN' }
}
