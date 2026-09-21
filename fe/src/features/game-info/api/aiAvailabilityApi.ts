import { apiRequest } from '@/app/api/client'
import type { AiAvailability } from '@/features/game-info/model/types'

const BETTING_EVENTS = '/api/v1/betting-events'

/* ── 응답 검증 ── */
// 목업 어댑터도 이 파서를 거친다. 우회하면 연동 시점에 검증 안 된 채로 붙는다
// (사전 정보·중계·사후 요약 파서와 같은 규칙).

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/**
 * 🔴 **불리언이 아닌 값을 통과시키지 않는다.** `Boolean(value.hasGame)` 으로 눙치면 칸이
 * 빠진 응답이 `false` 가 되어 **경기가 붙어 있는 이벤트에서 고정 질문 창이 열린다** — 화면이
 * 조용히 틀리는 쪽이라, 던져서 드러나게 한다.
 */
export function parseAiAvailability(value: unknown): AiAvailability {
  if (!isRecord(value)) throw new TypeError('경기 연결 여부 응답 형식이 올바르지 않습니다.')

  if (typeof value.hasGame !== 'boolean') {
    throw new TypeError('경기 연결 여부의 hasGame 형식이 올바르지 않습니다.')
  }

  return { hasGame: value.hasGame }
}

/* ── 호출 ── */

/**
 * 이벤트에 KBO 경기가 붙어 있는지 (S15P21A503-814). **조회라서 `AbortSignal` 을 받는다.**
 *
 * 🔴 **로그인한 방문자에게만 부른다.** 상세 화면 자체는 공개지만 이 경로는 인증이다 — 같은
 * 컨트롤러의 AI 4종과 인가 범위를 맞췄다. 비로그인으로 부르면 401 이 `notifyUnauthorized()`
 * 로 가서 **멀쩡한 방문자의 세션이 내려간다**(`client.ts`). 호출 조건은 `ChatbotDock` 이
 * 지킨다 (S15P21A503-799).
 *
 * 🔴 **`anonymousFallback` 을 켜지 않는다** (기본값 꺼짐 그대로). 토큰을 떼고 다시 물어도
 * 401 이라 헛요청만 한 번 더 나간다 — 중계·사후 요약과 같은 판단이다.
 *
 * ⚠️ **경기가 없어도 200 이다.** `hasGame: false` 가 답이라 404 갈래가 아니다. 404 는 그
 * `id` 의 이벤트 자체가 없을 때뿐이다.
 */
export async function fetchAiAvailability(
  eventId: string,
  signal?: AbortSignal,
): Promise<AiAvailability> {
  const response = await apiRequest<unknown>(
    `${BETTING_EVENTS}/${encodeURIComponent(eventId)}/ai-availability`,
    { signal },
  )
  return parseAiAvailability(response)
}
