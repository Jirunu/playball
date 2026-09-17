// 응모 화면들이 함께 쓰는 클래스 문자열.
//
// 저장소 관행은 **파일마다 `const CARD = '...'`** 다(`WithdrawPage` 의 `SUBMIT_BUTTON`,
// `PublicEventDetail` 의 `AMOUNT_INPUT`). 여기만 공용으로 두는 이유는 2.x 응모 화면이
// **다섯 개 이상**이고 전부 같은 토큰을 쓰기 때문이다 — 상세·투입·결과·관리 목록·등록.
// 흩어 두면 토큰 해석이 틀렸을 때 다섯 곳을 고쳐야 한다 (S15P21A503-376 계획서 §6-2).
//
// **두 화면 이상이 쓰는 것만 둔다.** 한 화면에만 있는 클래스는 그 파일에 남긴다.

/** 본문 카드. 상세의 상품 카드, 투입 폼, 결과 명단이 같은 모양이다. */
export const CARD = 'rounded-lg border border-n-100 bg-n-0 p-6 shadow-raised'

/*
  아래 두 상수는 `features/auth/components/buttonStyles.ts` 의 `ACCENT_BUTTON` ·
  `SECONDARY_BUTTON` 과 **같은 값을 쓴다.** 그 파일을 import 하지 않는 것은 feature 를 넘어
  가져오지 않기로 한 판단 때문이다 — `formatMileage` 를 복제한 것과 같은 이유다. 값이 갈리면
  안 되므로 출처를 여기 적어 둔다.

  ⚠️ **한 곳만 다르다: 비활성 처리.** `buttonStyles.ts` 는 `disabled:opacity-60` 인데
  S15P21A503-376 티켓이 *"비활성 CTA 는 `disabled:bg-n-50 disabled:text-n-300`"* 이라고
  명시했다. 티켓 지시를 따랐다. 라임에 투명도만 주면 흐린 라임이라 여전히 "누를 수 있는 것"
  으로 읽히는데, 중립 회색은 그렇지 않다 — 응모 상세의 *시작 전* 버튼이 그 구분을 필요로
  한다. **두 관용이 저장소에 공존하게 되므로 팀 확인이 필요하다** (결과 문서에 남긴다).
*/

/** 주 CTA. **화면당 하나만 쓴다** — 라임은 신호이고, 신호가 둘이면 둘 다 신호가 아니다. */
export const PRIMARY_CTA =
  'inline-block rounded-md bg-lime px-4 py-3 font-medium text-navy outline-none hover:bg-lime-d1 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:bg-n-50 disabled:text-n-300'

/**
 * 보조 액션. 되돌아가기·다시 시도처럼 주 CTA 와 함께 놓이는 것.
 *
 * 테두리가 `n-400` 인 이유는 그 경계가 버튼의 유일한 식별 수단이라 3:1 이 필요해서다 —
 * `n-100`(1.29)·`n-200`(1.62)·`n-300`(2.65)은 전부 미달이다 (design-system.md §6).
 *
 * 관리자의 되돌릴 수 없는 액션(추첨 실행)은 이것도 라임도 아닌 navy 채움을 쓴다
 * (S15P21A503-383). 톤이 달라야 하는 자리라 여기 두지 않는다.
 */
export const SECONDARY_ACTION =
  'inline-block rounded-md border border-n-400 bg-n-0 px-4 py-3 font-medium outline-none hover:bg-n-50 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2'

/**
 * 안내 배너 3종. **색만으로 알리지 않는다** — 쓰는 쪽이 문구를 반드시 함께 낸다.
 *
 * 🔴 `neutral` 과 `failed` 를 섞지 않는다. 마감·추첨 완료는 **정상 결과**이지 오류가
 * 아니다. 빨강은 시스템 오류 전용이다 (S15P21A503-379 가 명시한 규칙).
 */
export const BANNER = {
  /** 마감·추첨 대기처럼 조치가 필요 없는 상태. */
  neutral: 'rounded-md bg-n-50 p-4 text-body-sm text-n-500',
  /** 잔액 부족처럼 **사용자가 할 일이 있는** 상태. */
  pending: 'rounded-md bg-pending-bg p-4 text-body-sm text-pending',
  /** 서버 오류·네트워크 오류. */
  failed: 'rounded-md bg-failed-bg p-4 text-body-sm text-failed',
} as const

/** 읽는 화면의 본문 폭. 설명문이 한 줄로 길어지지 않게 한다. */
export const READ_WIDTH = 'max-w-read'

/** 숫자 입력. 테두리는 n-400 이다 — n-200 은 대비가 모자란다(WCAG 1.4.11). */
export const NUMBER_INPUT =
  'w-full rounded-md border border-n-400 bg-n-0 px-3 py-2 tabular-nums outline-none focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2 aria-invalid:border-failed'
