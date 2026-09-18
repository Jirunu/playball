// 챗봇 대화창의 화면 상태. **서버에 저장되는 것이 하나도 없다** — 전부 이 탭에만 있다.

import type { ChatbotLinkKind } from '@app/shared'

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

/* ── 고정 질문 (경기 상세 밖) — S15P21A503-681 ── */

/**
 * 고정 질문 한 줄. **답변은 실리지 않는다** — 목록은 라벨만 준다.
 *
 * 🔴 **개수도 순서도 서버가 정한다** (`GET /chatbot/questions`). 화면은 받은 순서대로
 * 그리고, 다섯이라는 것에 기대지 않는다 — `-676` 이 둘에서 다섯으로 늘린 자리다.
 */
export type FixedQuestion = { id: string; label: string }

/** 목록 화면으로 가는 종류. `id` 를 갖지 않는다. */
type ListLinkKind = Exclude<ChatbotLinkKind, DetailLinkKind>

/** 상세 화면으로 가는 종류. **`id` 가 반드시 있다.** */
type DetailLinkKind = Extract<ChatbotLinkKind, 'eventDetail' | 'raffleDetail'>

/**
 * 답변 아래에 붙는 이동 버튼.
 *
 * **서버는 경로를 주지 않는다** (S15P21A503-733). *"어느 화면인가"* 만 말하고, 주소는
 * 라우트 정본(`routePaths.ts`)을 가진 이쪽이 만든다 — `lib/linkPath.ts`.
 * 전에는 서버가 `to: '/events/58'` 처럼 경로를 베껴 줬고, 그래서 라우트를 바꾸면 서버가
 * 모른 채 죽은 링크를 서빙했다(`-729` 가 `/me` → `/account` 로 바꾼 전례).
 *
 * 🔴 **`id` 유무를 타입으로 가른다.** 하나의 `id?: string` 으로 두면 상세로 가는 링크에
 * `id` 가 없어도 컴파일이 통과하고, 경로 조합이 런타임에야 깨진다.
 *
 * ⚠️ **종류 목록을 손으로 적지 않는다.** `ChatbotLinkKind`(`@app/shared`)에서 파생하므로,
 * 서버가 종류를 늘리면 그것이 `ListLinkKind` 로 들어오고 `chatbotLinkPath` 의 switch 가
 * 갈래 하나를 잃어 **타입체크가 깨진다.** 조용히 안 그려지는 버튼이 생기지 않는다.
 *
 * `label` 은 **서버가 30자에서 잘라서** 준다. 화면이 다시 자르지 않는다.
 */
export type ChatbotLink =
  | { label: string; kind: ListLinkKind }
  | { label: string; kind: DetailLinkKind; id: string }

/**
 * 고정 질문 하나의 답변.
 *
 * 🔴 **`links` 개수를 가정하지 않는다** (S15P21A503-676). 안내형은 1개지만 *"지금 열린 경기"* ·
 * *"응모할 수 있는 거"* 는 **항목마다 하나**가 붙어 최대 6개다(마감 임박순 5 + 전체 보기).
 * **첫 원소만 그리면 나머지를 조용히 버린다.**
 *
 * `answer` 는 **문장이 완성된 채로** 온다 — 숫자 포맷까지 서버가 끝낸다. 화면은 말풍선에
 * 그대로 넣는다.
 */
export type ChatbotAnswer = { answer: string; links: ChatbotLink[] }
