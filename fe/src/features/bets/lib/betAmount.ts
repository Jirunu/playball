/**
 * 베팅 금액 검증·표시. 아무것도 import 하지 않는 순수함수만 둔다.
 *
 * `point-charge` 의 `checkAmount` 와 모양이 같지만 **한계값을 인자로 받는다** — 충전은 상수
 * 하한·상한이고, 베팅은 **이벤트마다 다르고 보유 잔액까지 걸린다.**
 */

/** 표시용 천 단위 구분. 검증을 통과한 정수 문자열만 들어온다. */
export function formatPoint(value: string): string {
  return BigInt(value).toLocaleString('ko-KR')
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

  // 숫자만 받는다. 음수 기호·소수점·쉼표를 여기서 함께 걸러낸다. 정규식을 통과한 뒤에만
  // BigInt 를 부르므로 BigInt 가 던지는 경로가 없다.
  if (!/^\d+$/.test(trimmed)) {
    return { kind: 'INVALID', reason: '숫자만 입력해 주세요. 소수점과 쉼표는 쓸 수 없습니다.' }
  }

  const amount = BigInt(trimmed)

  if (amount < BigInt(limits.minBet)) {
    return { kind: 'INVALID', reason: `최소 ${formatPoint(limits.minBet)} P 부터 걸 수 있습니다.` }
  }

  if (amount > BigInt(limits.maxBet)) {
    return {
      kind: 'INVALID',
      reason: `이 경기는 최대 ${formatPoint(limits.maxBet)} P 까지 걸 수 있습니다.`,
    }
  }

  if (amount > BigInt(limits.pointBalance)) {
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
