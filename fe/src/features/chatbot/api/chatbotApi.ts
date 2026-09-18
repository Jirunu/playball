import { CHATBOT_LINK_KINDS, type ChatbotLinkKind } from '@app/shared'

import { apiRequest } from '@/app/api/client'
import type { ChatbotAnswer, ChatbotLink, FixedQuestion } from '@/features/chatbot/model/types'

/**
 * 경기 상세 **밖** 챗봇이 쓰는 두 경로 (S15P21A503-675 · -676).
 *
 * 🔴 **AI 를 부르지 않는다.** 자유 질의응답(`POST /betting-events/{id}/ai-questions`)과 달리
 * 이쪽은 LLM 이 관여하지 않아 빠르고, `isGuardrailTriggered` 같은 필드도 없다. 이름이
 * 챗봇이라 헷갈리기 쉬운 지점이다.
 *
 * **둘 다 로그인이 필요하다.** 목록만 공개로 열면 화면이 목록은 받고 답변에서 401 을
 * 만나는데, 그 401 을 `client.ts` 가 세션 만료로 해석해 `dropSession()` 까지 간다
 * (S15P21A503-602). 그래서 **비로그인 화면에서는 아예 부르지 않는다** — `ChatbotDock` 이
 * 비로그인에 `LoginInvitePanel` 을 그려 이 경로에 닿지 않게 막는다.
 */
const CHATBOT_QUESTIONS = '/api/v1/chatbot/questions'

/* ── 응답 검증 ── */
// 목업 어댑터도 이 파서를 거친다. 우회하면 연동 시점에 검증 안 된 채로 붙는다.

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isLinkKind(value: unknown): value is ChatbotLinkKind {
  return CHATBOT_LINK_KINDS.some((kind) => kind === value)
}

/**
 * 이동 버튼 하나를 읽는다. **못 쓰는 버튼은 `null` 로 떨군다.**
 *
 * 🔴 **버리기와 throw 를 가르는 기준** — 모양이 깨진 것(`label` 없음)은 서버가 고장 난
 * 것이라 throw 해서 오류 갈래로 보낸다. 반면 **모르는 종류**는 서버가 종류를 늘리고 화면이
 * 아직 안 받은 창에서 **정상적으로 생길 수 있는 값**이다. 그것 때문에 답변 전체를 오류로
 * 만들면, 나머지 멀쩡한 버튼까지 사라진다.
 *
 * `-675` 때는 이 자리가 `to === ''` 를 throw 했다. 그 목적("눌러도 아무 일이 없는 버튼을
 * 막는다")은 **버리기로도 그대로 달성된다** — 죽은 버튼이 안 그려지는 것은 같고, 답변이
 * 살아남는 것만 다르다.
 */
function parseLink(value: unknown): ChatbotLink | null {
  if (!isRecord(value)) throw new TypeError('답변 응답 형식이 올바르지 않습니다.')
  if (typeof value.label !== 'string' || value.label === '') {
    throw new TypeError('답변 응답 형식이 올바르지 않습니다.')
  }
  if (!isLinkKind(value.kind)) return null

  if (value.kind === 'eventDetail' || value.kind === 'raffleDetail') {
    // 상세로 가려면 id 가 있어야 경로가 만들어진다. 없으면 눌러도 갈 곳이 없다.
    if (typeof value.id !== 'string' || value.id === '') return null

    return { label: value.label, kind: value.kind, id: value.id }
  }

  return { label: value.label, kind: value.kind }
}

export function parseFixedQuestions(value: unknown): FixedQuestion[] {
  if (!isRecord(value) || !Array.isArray(value.questions)) {
    throw new TypeError('질문 목록 응답 형식이 올바르지 않습니다.')
  }

  return value.questions.map((question: unknown) => {
    if (!isRecord(question)) throw new TypeError('질문 목록 응답 형식이 올바르지 않습니다.')
    if (typeof question.id !== 'string' || question.id === '') {
      throw new TypeError('질문 목록 응답 형식이 올바르지 않습니다.')
    }
    if (typeof question.label !== 'string' || question.label === '') {
      throw new TypeError('질문 목록 응답 형식이 올바르지 않습니다.')
    }

    return { id: question.id, label: question.label }
  })
}

export function parseChatbotAnswer(value: unknown): ChatbotAnswer {
  if (!isRecord(value)) throw new TypeError('답변 응답 형식이 올바르지 않습니다.')

  /*
    `answer` 가 항상 채워져 온다는 것이 계약이다. 그래도 빈 문자열을 막는 것은, 빈 값이 오면
    화면에 **말풍선만 덩그러니** 뜨고 사용자가 원인을 알 수 없기 때문이다. 여기서 던지면
    오류 갈래로 가 재시도 버튼이라도 보인다.
  */
  if (typeof value.answer !== 'string' || value.answer === '') {
    throw new TypeError('답변 응답 형식이 올바르지 않습니다.')
  }
  /*
    🔴 **비어 있는 배열은 허용한다.** 서버는 항상 하나 이상을 주지만(답을 들은 사람이 갈 곳은
    늘 있다), 화면이 그 약속에 기대면 버튼 영역이 깨지는 날 통째로 오류가 된다. 빈 배열은
    "버튼을 그리지 않는다" 로 다루면 그만이다.
  */
  if (!Array.isArray(value.links)) throw new TypeError('답변 응답 형식이 올바르지 않습니다.')

  /*
    `parseLink` 가 떨군 것(모르는 종류·id 없는 상세)을 여기서 걷어 낸다. 남은 것이 0개가 돼도
    오류로 보지 않는다 — 위 주석대로 빈 배열은 "버튼을 그리지 않는다" 로 다루면 그만이다.
  */
  const links = value.links
    .map(parseLink)
    .filter((link): link is ChatbotLink => link !== null)

  return { answer: value.answer, links }
}

/* ── 호출 ── */

/**
 * 고정 질문 목록.
 *
 * **`AbortSignal` 을 받지 않는다.** 이 요청을 끊고 싶어지는 자리가 없다 — 대화창을 닫아도
 * 훅은 `ChatbotDock` 에 살아 있고(창을 닫았다 열면 목록이 그대로 있어야 한다), 화면 이동도
 * 이 목록을 무효로 만들지 않는다.
 */
export async function fetchFixedQuestions(): Promise<FixedQuestion[]> {
  return parseFixedQuestions(await apiRequest<unknown>(CHATBOT_QUESTIONS))
}

/**
 * 고정 질문 하나의 답변.
 *
 * ⚠️ **목록 밖의 `id` 는 404 가 아니라 400** 이다 (`VALIDATION_FAILED`). 질문은 서버 상수라
 * 있다가 없어지는 상태가 없어서다. 화면은 목록에서 받은 id 만 쓰므로 정상 경로에서는 나지
 * 않는다.
 *
 * **응답은 `Cache-Control: private, no-store` 로 온다** — 같은 URL 이 사용자마다 다른 답을
 * 준다. 화면이 답변을 캐시하지 않는 이유이기도 하다.
 */
export async function fetchChatbotAnswer(questionId: string): Promise<ChatbotAnswer> {
  const path = `${CHATBOT_QUESTIONS}/${encodeURIComponent(questionId)}`

  return parseChatbotAnswer(await apiRequest<unknown>(path))
}
