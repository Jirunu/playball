// 가입 시 받는 동의 항목. `user_consents.type` 이 이 목록의 값을 저장한다
// (S15P21A503-722).
//
// `statuses.ts` 가 아니라 별도 파일인 이유는 `teams.ts` 와 같다 — 그 파일은 머리말이
// 자기 자격을 "상태머신의 상태값" 으로 못 박아 두었다. 동의 항목은 저장 방식(VarChar +
// 입구 검증)만 같고 성격이 다르다.

/**
 * 동의 항목 코드. **둘 다 필수 동의다** — 선택 동의(마케팅 수신 등)는 이 목록에 없다.
 *
 * `role` · `supportedTeam` 과 마찬가지로 DB 에 FK 도 CHECK 도 없다. 오타를 막는 곳은
 * 입구(`SignUpRequestDto`)뿐이다.
 */
export const CONSENT_TYPES = [
  'TERMS_OF_SERVICE',
  'PRIVACY_COLLECTION',
] as const;

export type ConsentType = (typeof CONSENT_TYPES)[number];

/**
 * 현재 유효한 약관 버전. **날짜 문자열이다** — `'v1'` 보다 "언제 것인지" 가 바로 보이고
 * 사전순 정렬이 시간순과 같다.
 *
 * 🔴 **FE 의 약관 본문을 고치면 이 값을 같은 MR 에서 함께 올려야 한다.** 본문만 바뀌고
 * 이 값이 그대로면 DB 에는 *"2026-09-17 판에 동의"* 라고 남는데 그 판의 글이 이미 다른
 * 글이다 — **기록이 조용히 거짓말을 한다.** 오류도 경고도 나지 않는다.
 *
 * 값을 올리면 그 순간부터 **구버전을 보낸 가입 요청이 400 이 된다**(`@IsIn` 이 현재 버전
 * 하나만 허용한다). 구버전 약관을 띄운 채 배포된 FE 를 그 자리에서 드러내려는 것이다.
 */
export const CONSENT_VERSIONS = {
  TERMS_OF_SERVICE: '2026-09-17',
  PRIVACY_COLLECTION: '2026-09-17',
} as const satisfies Record<ConsentType, string>;
