import { apiRequest } from '@/app/api/client'
import type { AiAnswer, AskQuestionParams } from '@/features/game-info/model/types'

const BETTING_EVENTS = '/api/v1/betting-events'

/**
 * 이벤트에 묶이지 않은 질의 경로.
 *
 * 🔴 **BE 에 아직 없다.** `fe/docs/api/ai-questions-global-endpoint.md` 로 요청해 둔 상태다.
 * 회신 전까지 이 경로는 404 이므로 **`VITE_GAME_INFO_ADAPTER=http` 로 켜고 경기 상세 밖에서
 * 질문하면 실패한다.** 기본값이 `mock` 인 동안에는 여기까지 오지 않는다.
 */
const AI_QUESTIONS = '/api/v1/ai-questions'

/* ── 응답 검증 ── */
// 목업 어댑터도 이 파서를 거친다. 우회하면 연동 시점에 검증 안 된 채로 붙는다.

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

export function parseAiAnswer(value: unknown): AiAnswer {
  if (!isRecord(value)) throw new TypeError('답변 응답 형식이 올바르지 않습니다.')

  /*
    `answer` 는 항상 채워져 온다는 것이 계약이다(§2-2). 그래도 빈 문자열을 막는 것은,
    빈 값이 오면 화면에 **말풍선만 덩그러니** 뜨고 사용자가 원인을 알 수 없기 때문이다.
    여기서 던지면 오류 갈래로 가 재시도 버튼이라도 보인다.
  */
  if (typeof value.answer !== 'string' || value.answer === '') {
    throw new TypeError('답변 응답 형식이 올바르지 않습니다.')
  }
  if (typeof value.isGuardrailTriggered !== 'boolean') {
    throw new TypeError('답변 응답 형식이 올바르지 않습니다.')
  }

  return { answer: value.answer, isGuardrailTriggered: value.isGuardrailTriggered }
}

/* ── 호출 ── */

/**
 * 질문 하나를 보낸다.
 *
 * 🔴 **`AbortSignal` 을 받지 않는다** (`coding.md` 규칙 9 — 생성은 받지 않는다). 중간에
 * 끊어도 LLM 호출과 그 요금은 이미 나갔고, 화면만 결과를 못 받는 상태가 된다. 대신 요청이
 * 끝날 때까지 화면이 전송을 잠근다.
 *
 * ⚠️ **느리다** — 보통 5초 안팎이고 서버 타임아웃이 15초다. 부르는 쪽은 로딩을 반드시
 * 보여준다.
 */
export async function askAiQuestion(params: AskQuestionParams): Promise<AiAnswer> {
  const path =
    params.eventId === undefined
      ? AI_QUESTIONS
      : `${BETTING_EVENTS}/${encodeURIComponent(params.eventId)}/ai-questions`

  /*
    본문은 `question` **하나**다. `eventId` 는 경로에만 쓴다.

    🔴 **`sessionId` 를 되살리지 않는다.** BE 가 세션 키를 `userId`+`eventId` 로 직접 만들면서
    요청 DTO 에서 그 필드를 지웠고(S15P21A503-674), `forbidNonWhitelisted` 때문에 **정의되지
    않은 필드를 보내면 무시가 아니라 400** 이다. `eventId` 를 본문에 넣는 것도 같은 이유로 막힌다.
  */
  const response = await apiRequest<unknown>(path, {
    method: 'POST',
    body: { question: params.question },
  })

  return parseAiAnswer(response)
}
