import { apiRequest } from '@/app/api/client'
import type { ResultSummary } from '@/features/game-info/model/types'

const BETTING_EVENTS = '/api/v1/betting-events'

/* ── 응답 검증 ── */
// 목업 어댑터도 이 파서를 거친다. 우회하면 연동 시점에 검증 안 된 채로 붙는다
// (사전 정보·중계 파서와 같은 규칙).

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function requiredString(value: unknown, field: string): string {
  if (typeof value !== 'string') {
    throw new TypeError(`경기 결과 요약의 ${field} 형식이 올바르지 않습니다.`)
  }
  return value
}

export function parseResultSummary(value: unknown): ResultSummary {
  if (!isRecord(value)) throw new TypeError('경기 결과 요약 응답 형식이 올바르지 않습니다.')

  return {
    // 🔴 `gameId` 가 아니다. 사전 정보와 키가 다르다 (`model/types.ts` 주석).
    eventId: requiredString(value.eventId, 'eventId'),
    generatedAt: requiredString(value.generatedAt, 'generatedAt'),
    summary: requiredString(value.summary, 'summary'),
  }
}

/* ── 호출 ── */

/**
 * 경기 종료 후 요약. **조회라서 `AbortSignal` 을 받는다.**
 *
 * 🔴 **로그인한 방문자에게만 부른다.** 상세 화면 자체는 공개지만 이 경로는 인증이다 — AI
 * 산출물을 한 규칙으로 묶는다(컨트롤러 주석). 비로그인으로 부르면 401 이
 * `notifyUnauthorized()` 로 가서 **멀쩡한 방문자의 세션이 내려간다**(`client.ts`).
 * 호출 조건은 `components/ResultSummaryPanel.tsx` 의 `AuthGate` 가 지킨다.
 *
 * 🔴 **`anonymousFallback` 을 켜지 않는다** (기본값 꺼짐 그대로). 토큰을 떼고 다시 물어도
 * 401 이라 헛요청만 한 번 더 나간다 — 중계와 같은 판단이다.
 *
 * ⚠️ **폴링하지 않는다.** 하루에 한 번(경기 다음 날 자정) 생기는 값이라 화면을 열어 둔 채
 * 기다릴 이유가 없다.
 */
export async function fetchResultSummary(
  eventId: string,
  signal?: AbortSignal,
): Promise<ResultSummary> {
  const response = await apiRequest<unknown>(
    `${BETTING_EVENTS}/${encodeURIComponent(eventId)}/result-summary`,
    { signal },
  )
  return parseResultSummary(response)
}
