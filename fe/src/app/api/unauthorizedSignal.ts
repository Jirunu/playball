// 401 을 받았다는 사실과 서버가 준 코드를 그대로 알린다. 도메인을 모르는 transport
// 관심사라 authToken.ts 와 같이 app/api/ 에 둔다.
//
// **코드를 싣되 해석하지 않는다.** 어떤 코드가 "세션이 끝났다" 인지 아는 것은 인증
// 도메인이고, 판정은 AuthProvider 가 한다 (S15P21A503-517). 이 파일이나 client.ts 가
// 코드를 보고 분기하면 공용 HTTP 계층이 인증을 알게 되어 fe/AGENTS.md 를 어긴다.

const target = new EventTarget()

const EVENT_NAME = 'unauthorized'

/**
 * 서버가 401 로 답했다. 부르는 쪽은 client.ts 하나다.
 *
 * `code` 는 **없을 수 있다.** 게이트웨이 오류처럼 서버가 응답 봉투를 만들지 못한 401 이
 * 그렇다. 그때 무엇으로 볼지도 인증 도메인의 판단이라 여기서 채워 넣지 않는다.
 */
export function notifyUnauthorized(code: string | undefined): void {
  target.dispatchEvent(new CustomEvent(EVENT_NAME, { detail: code }))
}

/** 구독한다. 돌려받은 함수를 부르면 해제된다 (effect cleanup 에 그대로 넘길 수 있다). */
export function onUnauthorized(listener: (code: string | undefined) => void): () => void {
  const handle = (event: Event) => {
    listener((event as CustomEvent<string | undefined>).detail)
  }

  target.addEventListener(EVENT_NAME, handle)
  return () => target.removeEventListener(EVENT_NAME, handle)
}
