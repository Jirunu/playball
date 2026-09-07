// 상세 응답의 풀 3종(`pool` · `poolShareBp` · `oddsBp`)을 화면 문자열로 바꾼다.
// 아무것도 import 하지 않는다.
//
// **읽을 수 없는 값에 던지지 않고 null 을 돌려준다.** 파서(publicBettingEventsApi.ts)는 이
// 필드들을 `typeof === 'string'` / `'number'` 까지만 보고 숫자로 읽히는지는 확인하지 않는다.
// fe/src 에 에러 바운더리가 없어서 여기서 던지면 상세 화면이 통째로 백지가 된다. 목록 카드가
// 잘못된 시각에 '확인 필요' 를 그리는 것과 같은 방식으로, 그 칸만 알려주고 화면은 살린다.

/** 기준점(basis point) 배율. 10000 = 1.00배 = 100%. */
const BASIS_POINT_SCALE = 10_000n

/** 기준점을 소수 두 자리로 자를 때 쓰는 나눗수. 10000 → 100 단위가 소수 둘째 자리다. */
const CENTI_SCALE = 100n

/**
 * 표시 단위 정수 문자열만 받는다.
 *
 * 백엔드는 금액·배당률을 부호 없는 정수 문자열로만 내린다. 소수점·부호·공백이 섞여 오면
 * 화면에 숫자로 쓸 수 없는 값이므로 계산하지 않고 "값 없음" 으로 넘긴다.
 */
const UNSIGNED_INTEGER = /^\d+$/

/**
 * 참여가 한 건이라도 있는가.
 *
 * 전체 풀이 0이면 어느 선택지도 배당을 산정할 수 없다(분모가 0). 화면이 선택지마다 센티널을
 * 확인하는 대신 이 값 하나로 빈 상태를 가른다.
 */
export function hasAnyPool(totalPool: string): boolean {
  return UNSIGNED_INTEGER.test(totalPool) && BigInt(totalPool) > 0n
}

/**
 * 풀 지분을 백분율 문자열로 바꾼다. `6666` → `'66.66%'`.
 *
 * ⚠️ 이것은 **승리 확률이 아니라 돈이 몰린 비율**이다. 화면 문구가 그렇게 읽히지 않게 한다.
 *
 * @param bp 기준점 정수. 10000 이 100% 다
 * @returns 백분율 문자열, 또는 읽을 수 없으면 `null`
 */
export function formatPoolShare(bp: number): string | null {
  if (!Number.isInteger(bp) || bp < 0) return null

  const whole = Math.trunc(bp / 100)
  const fraction = bp % 100

  return `${whole}.${String(fraction).padStart(2, '0')}%`
}

/**
 * 배당률 표시 결과.
 *
 * **`unavailable` 과 `unreadable` 을 합치지 않는다.** 백엔드가 필드를 빼는 대신 센티널을 둔
 * 이유가 "값이 없음" 과 "서버가 이상함" 을 화면이 구분할 수 있게 하기 위해서다. 하나로 뭉치면
 * 그 구분이 여기서 사라진다.
 */
export type OddsDisplay =
  | { kind: 'value'; text: string }
  /** 센티널. 산정할 배당이 없다 — 아무도 걸지 않았거나 수수료를 떼면 남는 것이 없다. */
  | { kind: 'unavailable' }
  /** 숫자로 읽을 수 없다. 계약 위반이므로 화면이 그 사실을 드러낸다. */
  | { kind: 'unreadable' }

/**
 * 배당률을 배율 문자열로 바꾼다. `14250` → `'1.42배'`.
 *
 * **`BigInt` 로 계산한다.** 한쪽에 최소 베팅만 있고 반대쪽에 큰돈이 몰리면 number 안전 범위를
 * 넘어서, `Number()` 로 바꾸는 순간 값이 조용히 틀어진다 — 백엔드가 이 필드만 문자열로
 * 내리는 이유가 그것이다.
 *
 * **소수점은 버린다.** 반올림하면 `14250` 이 `1.43배` 가 되어 실제보다 크게 보인다. 서버의
 * 파생 계산도 `floor` 이고, 배당은 크게 보여주는 쪽으로 틀리면 안 되는 값이다.
 *
 * @param oddsBp 기준점 정수 문자열. 10000 이 1.00배다
 */
export function formatOdds(oddsBp: string): OddsDisplay {
  if (!UNSIGNED_INTEGER.test(oddsBp)) return { kind: 'unreadable' }

  const bp = BigInt(oddsBp)

  // 센티널(`ODDS_UNAVAILABLE`). "0배" 가 아니라 "산정할 배당이 없다" 는 뜻이다 — 배당률은
  // 원금을 포함하고 수수료 5% 만 빠지므로 정상값의 하한이 9500 이고 0 이 나올 방법이 없다.
  if (bp === 0n) return { kind: 'unavailable' }

  const whole = bp / BASIS_POINT_SCALE
  const fraction = (bp % BASIS_POINT_SCALE) / CENTI_SCALE

  return { kind: 'value', text: `${whole}.${fraction.toString().padStart(2, '0')}배` }
}

/**
 * 금액을 자릿수 구분 문자열로 바꾼다. `'20000'` → `'20,000'`.
 *
 * 문자열을 그대로 `BigInt` 로 넘긴다. 금액은 체인 값이라 number 범위를 넘을 수 있다.
 *
 * @param pool 표시 단위 정수 문자열
 * @returns 자릿수를 끊은 문자열, 또는 읽을 수 없으면 `null`
 */
export function formatPool(pool: string): string | null {
  if (!UNSIGNED_INTEGER.test(pool)) return null

  return BigInt(pool).toLocaleString('ko-KR')
}
