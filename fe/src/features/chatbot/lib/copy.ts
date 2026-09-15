// 챗봇이 쓰는 문구. 아무것도 import 하지 않는 순수 상수다.

/** 캐릭터 이름. 대화창 제목·접근성 이름·인사말이 같은 값을 본다. */
export const MYBALL_NAME = '마이볼'

/** 창을 열면 먼저 있는 인사. */
export const GREETING = `안녕하세요! ${MYBALL_NAME}이에요.\n언제든 저에게 궁금한 점을 물어보세요!`

/**
 * 예시 질문.
 *
 * 🔴 **이 목록이 곧 가드레일이다.** 여기에 "오늘 누가 이겨?" 를 한 줄 넣는 순간, AI 는
 * 정보 제공만 한다는 서비스 원칙(루트 `CLAUDE.md` §7)이 **화면에서** 깨진다. 실제로는
 * AI 가 거절하겠지만, 사용자는 서비스가 예측을 해 준다고 읽은 뒤 거절당한다.
 *
 * 전부 **사실 조회이거나 이용 안내**다. 늘릴 때도 그 둘 중 하나여야 한다.
 */
export const EXAMPLE_QUESTIONS = [
  '오늘 경기 일정 알려줘',
  '두 팀 최근 전적이 어때?',
  '오늘 선발투수는 누구야?',
  '포인트는 어떻게 충전해?',
  '마일리지는 어디에 써?',
] as const

/**
 * 캐릭터 옆에 뜨는 말풍선.
 *
 * **세 번 띄우고 그만둔다** (`TEASER_LIMIT`). 무한 반복은 WCAG 2.2.2(자동으로 갱신되는
 * 콘텐츠를 멈출 수단)에 걸리고, 무엇보다 거슬린다. 창을 한 번 열면 역할이 끝났으므로
 * 즉시 멈춘다.
 */
export const TEASER_LINES = [
  '궁금한 점을 물어보세요',
  '오늘 경기 일정도 알려드려요',
  '포인트가 궁금하면 눌러보세요',
] as const

export const TEASER_LIMIT = TEASER_LINES.length
/** 처음 뜨기까지 · 떠 있는 동안 · 다음 것까지. */
export const TEASER_FIRST_DELAY_MS = 2600
export const TEASER_VISIBLE_MS = 3800
export const TEASER_GAP_MS = 6000

/** 비로그인이 캐릭터를 눌렀을 때. 대화창을 열지 않고 이 안내를 띄운다. */
export const LOGIN_REQUIRED_TITLE = '로그인하면 물어볼 수 있어요'
export const LOGIN_REQUIRED_BODY =
  '경기 일정, 팀 순위, 선발투수 같은 정보를 알려드려요. 로그인하고 마이볼에게 물어보세요.'

/** 질의 실패. 502 `AI_UNAVAILABLE` 은 재시도 가능이라 버튼과 함께 쓴다. */
export const ASK_FAILED_FALLBACK = '답변을 받지 못했습니다. 잠시 후 다시 시도해 주세요.'
