/**
 * @file ai_contents.type 값
 * @description AI 산출물 한 줄이 무엇인지 가리키는 구분값. 쓰는 쪽과 읽는 쪽이 서로 다른 모듈이라 공용 자리에 둔다.
 */

/**
 * `ai_contents.type` — 경기 전 사전 정보. **`gameId` 로 매달린다** (S15P21A503-486).
 *
 * 쓰는 쪽은 `modules/kbo-games` 의 수집 잡이고 읽는 쪽은 `modules/betting-events` 의
 * 조회 API 라, **모듈 둘이 같은 값을 본다.** depcruise `no-cross-module-import` 가 모듈 간
 * 직접 import 를 막으므로 한쪽에 두면 다른 쪽이 문자열을 다시 적어야 한다 — 그러면 두 곳이
 * 어긋날 자리가 생긴다. 그래서 `common` 으로 뺐다.
 */
export const PRE_INFO_TYPE = 'PRE_INFO';
