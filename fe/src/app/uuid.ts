/**
 * UUID v4 를 만드는 한 자리.
 *
 * 🔴 **`crypto.randomUUID()` 는 보안 컨텍스트 전용이다.** 평문 `http` 페이지에서는 그
 * 메서드가 `crypto` 에 **존재하지 않는다** — 부르면 `TypeError` 다.
 *
 * 0.1.0 공개 주소가 `http://j15a503.p.ssafy.io:8000` 이다. 평문이고 `localhost` 도 아니라
 * 보안 컨텍스트가 아니다. 로컬 개발은 `http://localhost:5173` 이고 localhost 는 예외라
 * **개발 중에는 절대 재현되지 않고 배포된 화면에서만 터진다** (S15P21A503-551).
 *
 * 반면 `crypto.getRandomValues()` 는 **보안 컨텍스트 제한이 없다.** 그걸로 16바이트를 받아
 * 직접 조립한다. `uuid` 같은 의존성을 추가하지 않는다.
 */

const toHex = (byte: number) => byte.toString(16).padStart(2, '0')

/**
 * 멱등키로 쓸 UUID v4 한 개.
 *
 * `crypto.randomUUID` 가 있으면 그걸 쓴다 — 보안 컨텍스트에서의 동작은 그대로다.
 *
 * `crypto` 객체 자체가 없는 환경은 고려하지 않는다. 지원 대상 브라우저에는 항상 있다.
 */
export function randomUuid(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()

  const bytes = crypto.getRandomValues(new Uint8Array(16))

  /*
    RFC 4122 §4.4. 난수 16바이트 중 여섯 비트는 고정 값이다.

      byte 6 상위 4비트 → 0100  버전 4
      byte 8 상위 2비트 →   10  variant (RFC 4122)

    `noUncheckedIndexedAccess` 때문에 `bytes[6]` 은 `number | undefined` 다. `!` 로
    우회하지 않고 `Array.from` 의 콜백을 쓴다 — 매개변수가 `number` 로 온다.
  */
  const hex = Array.from(bytes, (byte, index) => {
    if (index === 6) return toHex((byte & 0x0f) | 0x40)
    if (index === 8) return toHex((byte & 0x3f) | 0x80)
    return toHex(byte)
  }).join('')

  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}
