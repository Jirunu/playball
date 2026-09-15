// 챗봇 대화창의 화면 상태. **서버에 저장되는 것이 하나도 없다** — 전부 이 탭에만 있다.

/** 말풍선 한 개. */
export type ChatMessage = {
  /** 목록 `key` 용. 내용이 같은 질문을 두 번 해도 서로 다른 줄이어야 한다. */
  id: string
  author: 'user' | 'myball'
  text: string
  /**
   * 가드레일이 걸려 정형 응답이 나갔는가. `myball` 줄에만 의미가 있다.
   *
   * **오류가 아니다.** 화면은 이 값으로 "답을 못 한 것" 과 "답하지 않기로 한 것" 을
   * 구분해 보여준다 — 구분이 없으면 사용자가 서비스가 고장 난 줄 안다.
   */
  isGuardrailTriggered?: boolean
}

/**
 * 캐릭터가 지금 어디에 있는가.
 *
 * `hero` 는 **비로그인 랜딩에서만** 나온다. 다른 화면과 로그인 랜딩은 `corner` 뿐이다
 * (로그인 상태에서는 `HeroPrompt` 가 그려지지 않아 앉을 자리 자체가 없다).
 */
export type BallPlacement =
  /** 랜딩 히어로 구간. 아직 자리에 닿지 않아 **그리지 않는다.** */
  | 'hidden'
  /** 말풍선 옆 224px. */
  | 'hero'
  /** 오른쪽 아래 76px. */
  | 'corner'
