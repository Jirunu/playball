/**
 * 버튼 클래스. design-system.md §6 의 대비 표에서 그대로 나온 값이다.
 *
 * 같은 문자열이 가입 4단계·로그인·내 정보에 복제되어 있었다. 디자인이 한 번 바뀌면
 * 일곱 곳을 고쳐야 하고, 한 곳을 빠뜨리면 화면마다 버튼이 달라진다.
 *
 * **컴포넌트를 만들지는 않는다.** §6 이 버튼 높이·hit target 같은 규격을 "컴포넌트
 * 티켓에서 정한다" 고 미뤄 두었다. 여기서는 확정된 토큰이 도출하는 색·테두리만 모은다.
 */

const BASE =
  'rounded-md px-4 py-3 font-medium outline-none focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60'

/**
 * 주 액션. 라임 면에 navy 글자다 — 흰 글자는 대비 1.17 로 읽히지 않는다 (§7-14).
 *
 * **화면당 하나뿐이다** (§6). 두 번째 액션은 secondary 로 내린다. 라임은 신호이고,
 * 한 화면에 신호가 둘이면 둘 다 신호가 아니게 된다.
 */
export const ACCENT_BUTTON = `${BASE} bg-lime text-navy hover:bg-lime-d1`

/** 채워진 액션인데 라임을 이미 쓴 화면에서 쓴다. navy 면에 n-0 글자 (12.27). */
export const PRIMARY_BUTTON = `${BASE} bg-navy text-n-0 hover:bg-navy-d1`

/**
 * 보조 액션. 테두리가 n-400 인 이유는 그 경계가 버튼의 유일한 식별 수단이라
 * 3:1 이 필요해서다 — n-100(1.29)·n-200(1.62)·n-300(2.65)은 전부 미달이다 (§6).
 */
export const SECONDARY_BUTTON = `${BASE} border border-n-400 bg-n-0 hover:bg-n-50`

/**
 * 입력창 옆에 붙는 보조 버튼(중복 확인). 여백이 입력창과 같아야 높이가 맞는다 —
 * 버튼만 크면 한 줄 안에서 위아래로 삐져나와 보인다.
 */
export const FIELD_BUTTON =
  'shrink-0 rounded-md border border-n-400 bg-n-0 px-3 py-2 font-medium whitespace-nowrap outline-none hover:bg-n-50 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60'
