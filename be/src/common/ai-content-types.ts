/**
 * @file ai_contents.type 값
 * @description AI 산출물 한 줄이 무엇인지 가리키는 구분값. 쓰는 쪽과 읽는 쪽이 서로 다른 모듈이라 공용 자리에 둔다.
 */

import { z } from 'zod';

/**
 * `ai_contents.type` — 경기 전 사전 정보. **`gameId` 로 매달린다** (S15P21A503-486).
 *
 * 쓰는 쪽은 `modules/kbo-games` 의 수집 잡이고 읽는 쪽은 `modules/betting-events` 의
 * 조회 API 라, **모듈 둘이 같은 값을 본다.** depcruise `no-cross-module-import` 가 모듈 간
 * 직접 import 를 막으므로 한쪽에 두면 다른 쪽이 문자열을 다시 적어야 한다 — 그러면 두 곳이
 * 어긋날 자리가 생긴다. 그래서 `common` 으로 뺐다.
 */
export const PRE_INFO_TYPE = 'PRE_INFO';

/**
 * `ai_contents.type` — **경기 종료 후** 복기. **`eventId` 로 매달린다** (S15P21A503-486 · -494).
 *
 * 사전 정보와 **키가 다르다.** 사전 정보는 경기마다 하나라 `gameId` 지만, 복기는 이벤트마다
 * 하나다 — `gameId` 는 NULL 이고 파생 키는 `eventKey = eventId` · `gameKey = 0` 이다.
 *
 * ⚠️ **정산과 무관하다** (2026-09-11 트리거 변경). 원래는 관리자가 결과를 확정할 때 만들었지만
 * 지금은 **경기 다음 날 자정 일괄**이라, `betting_events.status` 가 `SETTLED` 가 아닌
 * 이벤트에도 이 줄이 있다.
 */
export const RESULT_SUMMARY_TYPE = 'RESULT_SUMMARY';

/**
 * `RESULT_SUMMARY` 줄의 `content` 모양.
 *
 * AI 의 `POST /api/recap` 응답(`{ "summary": ... }`)을 그대로 직렬화한 값이다.
 *
 * ## 왜 읽는 쪽이 아니라 여기 있나
 *
 * **쓰는 쪽(워커 S15P21A503-494)과 읽는 쪽(조회 API S15P21A503-492)이 다른 모듈이다.**
 * depcruise `no-cross-module-import` 가 모듈 간 직접 import 를 막으므로 한쪽에 두면 다른
 * 쪽이 형식을 다시 적어야 하고, 그러면 두 곳이 어긋날 자리가 생긴다. `PRE_INFO_TYPE` 이
 * 여기 있는 이유와 같다.
 *
 * ## 왜 문단 문자열을 날것으로 넣지 않나
 *
 * 1. **`content` 는 타입 구분이 없는 `String` 칸이다.** `PRE_INFO` 가 JSON 인데 이쪽만
 *    날문자열이면 읽는 쪽이 `type` 을 보고 파싱 방식을 갈라야 한다.
 * 2. **그 줄은 한 번 쓰이고 끝난다.** `UNIQUE(type, eventKey, gameKey)` 와 워커의 "이미
 *    있으면 건너뛴다" 때문에 덮어쓰기도 마이그레이션도 없다 — 날문자열은 나중에 필드를
 *    늘릴 방법이 없다.
 * 3. `JSON.parse` 의 반환 타입은 `any` 다. `as` 로 눌러 담으면 값이 어긋나도 아무도 막지
 *    않고 `undefined` 가 그대로 응답에 실려 나간다.
 */
export const resultSummaryContentSchema = z.object({
  summary: z.string(),
});

/** 저장된 `RESULT_SUMMARY` 한 줄의 `content` 를 파싱한 모양. */
export type ResultSummaryContent = z.infer<typeof resultSummaryContentSchema>;
