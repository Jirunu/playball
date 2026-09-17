import type { BettingEventStatus } from '@/features/betting-events'
import type { CSSProperties } from 'react'
import { AI_PANELS, type AiPanelKey } from '@/features/game-info/lib/aiPanelVisibility'

/**
 * 베팅 자리와 AI 정보 영역을 잇는 링크 (S15P21A503-706).
 *
 * 상세 화면에 들어온 사용자가 **무엇을 근거로 고를지** 화면이 말해 주지 않았다. AI 정보는
 * 아래에 있지만 스크롤해서 발견해야 했고, `-656` 이후로는 상태에 따라 접혀 있기까지 하다.
 */

/** 베팅 선택지 카드가 달고 있는 id. 돌아오는 링크가 이걸 찾는다. */
export const BETTING_OPTIONS_ID = 'betting-options'

/**
 * 상태마다 **다른 말을 건다** (2026-09-16 지영님 지시).
 *
 * 같은 문구를 네 상태에 돌려 쓰면 어느 상태에서는 거짓말이 된다 — 마감된 경기에 *"어느 팀을
 * 고를지"* 라고 물을 수 없다.
 *
 * 🔴 **어느 팀을 고르라고 말하지 않는다** (`ai/CLAUDE.md`). 여기 있는 것은 *"고민될 땐 정보를
 * 보라"* 와 *"같이 지켜보자"* 이지 승부 예측·확률·추천이 아니다.
 *
 * 🔴 **`null` 인 상태에는 링크를 그리지 않는다.**
 * - `SETTLED` — 결과 요약이 이미 펼쳐져 있고 그 위가 비어 바로 보인다. 안내가 필요 없다
 * - `CANCELLED` — 고를 것이 없고, 취소 안내가 이미 왜 비었는지 말한다
 *
 * 🔴 **접힌 패널로는 링크를 그리지 않는다.** 접힌 것까지 열어 주려면 `-656` 이 `InfoPanel`
 * 안에 둔 펼침 상태를 밖으로 꺼내야 하는데, 그 상태가 거기 있는 이유가 **닫혀 있는 동안
 * 조회를 막는 것**이다 (비로그인 401 이 세션을 내린다, `-602`). 여기 있는 둘은 각 상태에서
 * 이미 펼쳐져 있는 패널이다 (`lib/aiPanelVisibility.ts`).
 */
const WAYFINDING: Record<BettingEventStatus, { message: string; panel: AiPanelKey } | null> = {
  OPEN: { message: '어느 팀을 고를지 고민될 땐?', panel: 'pregame' },
  CLOSED: { message: '누가 이길지 같이 지켜봐요!', panel: 'relay' },
  SETTLED: null,
  CANCELLED: null,
}

/**
 * 링크가 데려가는 방법.
 *
 * 🔴 **`prefers-reduced-motion` 이면 즉시 이동한다.** 매 클릭마다 읽는다 — 사용자가 설정을
 * 바꾸는 순간이 렌더 사이일 수 있다.
 *
 * 도착 지점의 여백은 `scroll-mt-20` 이 만든다 (`InfoPanel` · 선택지 카드). `AppHeader` 가
 * `sticky` 라, 없으면 도착했는데 제목이 헤더 뒤에 가려 **아무 데도 안 간 것처럼 보인다.**
 */
/**
 * 고정 헤더(64px) 아래로 얼마나 더 띄울지 (S15P21A503-721).
 *
 * 🔴 `scrollIntoView({ block: 'start' })` 만으로는 부족했다. 제목이 화면 맨 위에 붙어서
 * **헤더가 카드 머리를 덮었고**, 제목은 카드 안쪽 여백(`p-6`) 아래에 있어 카드 윗변은 아예
 * 화면 밖으로 나갔다. 96 - 24(카드 여백) = 72px 이라 카드 윗변이 헤더 바로 아래 8px 에 선다.
 *
 * `block: 'center'` 로 두지 않는다 — 경기 정보 카드는 화면보다 길어서, 가운데 맞추면 위쪽
 * 절반이 화면 밖으로 밀려난다.
 */
const HEADER_CLEARANCE = 96

function scrollToHeading(headingId: string): void {
  const target = document.getElementById(headingId)
  if (target === null) return

  const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  window.scrollTo({
    top: window.scrollY + target.getBoundingClientRect().top - HEADER_CLEARANCE,
    behavior: prefersReduced ? 'auto' : 'smooth',
  })
}

const LINK =
  'rounded-md text-body-sm font-medium text-navy-l1 underline underline-offset-4 outline-none focus-visible:ring-3 focus-visible:ring-navy'

/**
 * 길잡이 버튼 — **라임 면 + 네이비 글씨** (2026-09-16 지영님 지시).
 *
 * 값은 `베팅하기`(`BET_CTA`)와 같은 조합이다. ⚠️ 그래서 **이 화면에 accent 버튼이 둘**이 된다
 * — 처음에는 테두리만 있는 2차 버튼으로 뒀는데 *"너무 작아 안 보인다"* 는 지적을 받았다.
 * 배경이 네이비라 둘이 나란히 놓이지 않고, 길잡이는 선택지 카드 안·베팅 버튼은 금액 카드
 * 안이라 **한눈에 같이 들어오지 않는다.**
 *
 * `focus-visible` 링은 네이비 면 위라 `ring-offset` 을 네이비로 맞춘다. 흰 테두리가 뜨면
 * 면 위에 흰 띠가 생긴다.
 */
// 면이 흰 카드가 되면서 포커스 링도 바뀐다 — 네이비 면 위에서 쓰던 흰 링은 흰 면에서 안 보인다.
const WAYFINDING_BUTTON =
  'shrink-0 rounded-md bg-lime px-4 py-2 text-body font-medium text-navy outline-none hover:bg-lime-d1 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2 focus-visible:ring-offset-n-0'

/**
 * 선택지 카드 아래에 붙는 길잡이.
 *
 * 🔴 **면을 깔아 따로 분리한다** (2026-09-16 지영님 지시). 처음에는 `※` 주석 아래 작은 글씨
 * 한 줄이었는데 **주석에 묻혀 안 보였다.** 이건 주석이 아니라 다음 행동이라, 숫자 설명과 같은
 * 무게로 두면 안 된다.
 *
 * `game` 이 없으면 AI 영역 자체가 없으므로 부르는 쪽이 걸러 준다 (`-580`).
 */
export function AiInfoLink({ status }: { status: BettingEventStatus }) {
  const wayfinding = WAYFINDING[status]
  if (wayfinding === null) return null

  const { title, headingId } = AI_PANELS[wayfinding.panel]

  return (
    /*
      **단독 카드다** (S15P21A503-721). 전에는 배당 카드 안에 면을 깔아 두었는데, 배당·선택지와
      한 상자에 있으면 "숫자 설명의 연장" 처럼 읽혔다. 이건 다음 행동이라 자기 상자를 가진다.

      가운데로 모으는 것은 그대로 둔다 (2026-09-16 지영님 지시) — 묻는 말과 그 답이라 붙어
      있어야 한다.
    */
    <div className="relative mt-4 overflow-hidden rounded-lg border border-n-100 bg-n-0 p-6">
      {/*
        점 무늬. **그라데이션 면이 아니다** — 디자인 시스템 §7-11 이 막는 것은 색이 번지는 면이고
        이건 `radial-gradient` 로 그린 **반복 패턴**이다. 면 색은 `n-0` 단색 그대로다.

        점은 `navy` 를 옅게 깐다. 흰 면 위라 라임 점은 1.17 대비로 아예 안 보인다.
        `dot-drift` 로 천천히 옆으로 흐른다 (키프레임은 `index.css`).

        🔴 무늬를 **따로 깐 층**에 둔다. 카드에 직접 `mask-image` 를 걸면 글자와 버튼까지 같이
        흐려진다. 층을 나누면 무늬만 오른쪽으로 갈수록 사라진다.

        `aria-hidden` + `pointer-events-none` — 장식이라 읽히거나 눌릴 이유가 없다.
      */}
      <div
        aria-hidden="true"
        className="dot-drift pointer-events-none absolute inset-0 opacity-15"
        style={{
          backgroundImage: 'radial-gradient(var(--color-navy) 1.5px, transparent 1.6px)',
          backgroundSize: '10px 10px',
          maskImage: 'linear-gradient(to right, black, transparent 72%)',
          WebkitMaskImage: 'linear-gradient(to right, black, transparent 72%)',
        }}
      />
      {/*
        물음표 둘. **카드 밖으로 나가 잘린다** (`overflow-hidden`) — 다 보이면 그림이 되고,
        잘리면 무늬가 된다. 둘 다 **문구 앞쪽(왼쪽)** 에 둔다 — 가운데로 모인 글자 앞에서 큰 것은 아래, 작은 것은 위로
        엇갈리게 놓는다.

        둘 다 장식이라 `aria-hidden`(`BlockQuestionMark` 안) + `pointer-events-none` 이다.
      */}
      <BlockQuestionMark
        className="pointer-events-none absolute -bottom-12 left-4 h-40 opacity-15"
        style={{ transform: 'rotate(-12deg)' }}
      />
      <BlockQuestionMark
        className="pointer-events-none absolute -top-5 left-40 h-20 opacity-15"
        style={{ transform: 'rotate(14deg)' }}
      />
      <div className="relative flex flex-wrap items-center justify-center gap-3">
        <p className="min-w-0 text-center text-body font-medium text-navy">{wayfinding.message}</p>
        <button
          className={WAYFINDING_BUTTON}
          onClick={() => scrollToHeading(headingId)}
          type="button"
        >
          {title} 보기 ↓
        </button>
      </div>
    </div>
  )
}

/*
  각진 물음표 하나. 획을 **두 번 긋는다** — 굵게 한 번(테두리), 그 위에 가늘게 한 번(속).
  도형을 두 개 그리는 것보다 좌표가 하나라 모양이 어긋날 일이 없다.

  `stroke-linejoin="miter"` 라 꺾이는 데가 둥글지 않고 각져서, 유니폼 등번호 같은 느낌이 난다.
  `vectorEffect` 는 쓰지 않는다 — 크기를 바꿀 때 획도 같이 굵어져야 한다.
*/
function BlockQuestionMark({ className, style }: { className?: string; style?: CSSProperties }) {
  const stroke = 'M20 42 V28 L34 12 H66 L84 30 V54 L54 84 V104'

  return (
    <svg
      aria-hidden="true"
      className={className}
      fill="none"
      style={style}
      viewBox="0 0 104 140"
      xmlns="http://www.w3.org/2000/svg"
    >
      <g strokeLinecap="butt" strokeLinejoin="miter">
        <path d={stroke} stroke="var(--color-lime)" strokeWidth={36} />
        <path d={stroke} stroke="var(--color-navy)" strokeWidth={22} />
      </g>
      {/* 아래 점. 획과 같은 두 겹이라 같은 규칙으로 읽힌다. */}
      <path d="M44 122 H76" stroke="var(--color-lime)" strokeWidth={30} />
      <path d="M46 122 H74" stroke="var(--color-navy)" strokeWidth={16} />
    </svg>
  )
}

/**
 * AI 정보 끝에서 베팅 자리로 돌아오는 링크.
 *
 * **왕복이 닫히지 않으면 위 링크가 사용자를 아래로 버리는 장치가 된다.** 마지막 패널 아래에
 * 한 번만 둔다 — 패널마다 두면 화면이 시끄럽다.
 *
 * 🔴 **내려보내는 링크가 없는 상태에서는 이것도 안 그린다.** 돌아올 이유가 없는 자리에 돌아가는
 * 길만 두면 화면이 한 줄 더 시끄러워질 뿐이다.
 */
export function BackToBettingLink({ status }: { status: BettingEventStatus }) {
  if (WAYFINDING[status] === null) return null

  return (
    // 가운데로 둔다 (2026-09-16 지영님 지시) — 왼쪽 끝에 붙어 있으면 본문의 끝자락처럼 읽힌다.
    <p className="mt-4 text-center text-body-sm text-n-400">
      <button className={LINK} onClick={() => scrollToHeading(BETTING_OPTIONS_ID)} type="button">
        베팅하러 돌아가기 ↑
      </button>
    </p>
  )
}
