// 논스 만료 판정과 표시. 서명 단계와 제출 단계가 같은 규칙을 봐야 해서 한 곳에 둔다.
//
// 두 곳이 각자 판정하면 "읽을 수 없는 값을 만료로 볼지" 같은 결정이 갈릴 수 있다.
// 한쪽은 제출을 막고 다른 쪽은 허용하면 서버에서야 거절되고 원인이 화면에 안 남는다.

/** 만료까지 남은 밀리초. 읽을 수 없는 값이면 만료로 본다 — 못 쓰는 서명이기는 마찬가지다. */
export function msUntilExpiry(expiresAt: string): number {
  const time = new Date(expiresAt).getTime()
  return Number.isNaN(time) ? 0 : time - Date.now()
}

/**
 * 사람이 읽는 만료 시각. 읽을 수 없으면 null 이라 호출자가 표시를 생략한다.
 *
 * 서명 문구 안의 만료 시각은 서버가 UTC 로 넣어 보내고 그 문구는 글자 하나도 바꿀 수 없다.
 * 반면 응답의 expiresAt 은 화면 안내용이라 브라우저 시간대로 바꿔도 된다 —
 * 사용자가 실제로 사는 시간대가 기준이어야 한다.
 */
export function formatExpiry(expiresAt: string): string | null {
  const time = new Date(expiresAt)
  if (Number.isNaN(time.getTime())) return null
  return new Intl.DateTimeFormat('ko-KR', { timeStyle: 'short' }).format(time)
}
