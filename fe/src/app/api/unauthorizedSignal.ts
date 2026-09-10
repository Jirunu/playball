// 401 을 받았다는 사실만 알린다. 도메인을 모르는 transport 관심사라 authToken.ts 와 같이
// app/api/ 에 둔다.
//
// 이것을 "로그아웃" 으로 해석하는 것은 AuthProvider 다. client.ts 가 직접 인증 상태를
// 건드리면 공용 HTTP 계층이 인증 도메인을 알게 되고, fe/AGENTS.md 가 금지하는 모양이 된다.

const target = new EventTarget()

const EVENT_NAME = 'unauthorized'

/** 서버가 401 로 답했다. 부르는 쪽은 client.ts 하나다. */
export function notifyUnauthorized(): void {
  target.dispatchEvent(new Event(EVENT_NAME))
}

/** 구독한다. 돌려받은 함수를 부르면 해제된다 (effect cleanup 에 그대로 넘길 수 있다). */
export function onUnauthorized(listener: () => void): () => void {
  target.addEventListener(EVENT_NAME, listener)
  return () => target.removeEventListener(EVENT_NAME, listener)
}
