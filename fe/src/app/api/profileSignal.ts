// 내 프로필 사진이 바뀌었다는 사실만 알린다 (S15P21A503-831). 무엇으로 바뀌었는지는 싣지
// 않는다 — 듣는 쪽이 정본(`GET /users/:userId`)을 다시 읽으면 되고, 여기서 CID 를 나르기
// 시작하면 이 파일이 도메인을 알게 된다. balanceSignal.ts 와 같은 이유로 app/api/ 에 둔다.
//
// ## 🔴 왜 balanceSignal 에 얹지 않았나
//
// 그쪽이 *"잔액을 바꾸는 어댑터는 이 함수를 반드시 부른다"* 로 의미를 못 박고 호출처 목록까지
// 주석에 들고 있다. 프로필 사진 변경을 거기 태우면 **그 목록이 거짓이 된다.** 반대로 두
// 신호를 하나로 합치는 것(“내 정보가 바뀌었다”)은 멀쩡한 호출처 다섯을 고치는 일이라
// 하지 않았다 (CLAUDE.md §2-3).
//
// 듣는 쪽이 하는 일은 양쪽이 같다 — 프로필을 다시 읽는다. 그래서 `AppHeader` 는 둘 다 듣고
// 같은 `load()` 를 건다.
//
// ## 보내는 곳은 한 곳이다
//
// `features/nft-cards/hooks/useProfileImage.ts` 의 저장 성공 자리. **어댑터가 아니라 훅에서
// 보낸다** — `authAdapter` 는 메서드가 열이라 하나를 감싸자고 열 줄짜리 위임 객체를 만들게
// 되고, 그 대가가 이 신호 하나보다 크다. `setProfileImage` 를 부르는 곳이 그 훅 하나뿐이라
// 성립하는 선택이고, 두 번째 호출처가 생기면 `betsAdapter` 처럼 어댑터로 내려야 한다.
//
// 한 탭 안에서만 동작한다 (EventTarget). 다른 탭에는 알리지 않는다 — balanceSignal 과 같다.

const target = new EventTarget()

const EVENT_NAME = 'profile-image-changed'

/** 프로필 사진이 바뀌었다고 알린다. 저장이 **성공한 뒤에** 부른다. */
export function notifyProfileImageChanged(): void {
  target.dispatchEvent(new Event(EVENT_NAME))
}

/** 구독한다. 돌려받은 함수를 부르면 해제된다 (effect cleanup 에 그대로 넘길 수 있다). */
export function onProfileImageChanged(listener: () => void): () => void {
  target.addEventListener(EVENT_NAME, listener)
  return () => target.removeEventListener(EVENT_NAME, listener)
}
