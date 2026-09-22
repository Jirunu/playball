import { useState } from 'react'

import { formatRelativeTime } from '@/features/event-comments/lib/relativeTime'
import type { EventComment } from '@/features/event-comments/model/types'

/**
 * 댓글 한 줄 (S15P21A503-724).
 *
 * 🔴 **이름·시각·본문이 상자 하나 안에 있다** (2026-09-17 결정). 전에는 이름과 시각이
 * 말풍선 밖에 따로 떠 있었는데, 조각이 셋이면 목록이 어수선하고 **본문을 찾는 눈이 한 번
 * 더 움직인다.**
 *
 * ## 🔴 상자 안 배치 — 머리줄이 위, 본문이 아래 (2026-09-17 변경)
 *
 * ```
 *  ┌──────────────────────────┐
 *  │ 심플          1분 전 · 삭제│  ← 머리줄
 *  │ 엘두 다 모이겠네           │  ← 본문
 *  └──────────────────────────┘
 * ```
 *
 * | | 자리 | 크기 |
 * |---|---|---|
 * | 닉네임 | 머리줄 **왼쪽** | `.ec-meta` (12px) |
 * | 시각 | 머리줄 **오른쪽 끝** | 〃 |
 * | 삭제 | 시각 오른쪽에 `·` 로 이어서 | 〃 — **내 댓글에만** |
 * | 본문 | 그 아래 | `text-body` (16px) |
 *
 * 닉네임과 시각을 **같은 줄의 양 끝**으로 벌린 것이 핵심이다. 붙여 두면 어디까지가
 * 이름이고 어디부터가 시각인지 한 번 읽어야 갈리는데, 양 끝에 있으면 자리만으로 갈린다.
 *
 * 내 댓글에는 닉네임을 그리지 않는다 — 오른쪽 네이비 말풍선이라는 것 자체가 이미 "내 것"
 * 이라 이름을 또 적으면 같은 말을 두 번 한다. 그래서 머리줄이 `1분 전 · 삭제` 만 남는다.
 *
 * ## 🔴 묘비 — 지워진 댓글 (S15P21A503-743)
 *
 * 지워진 댓글은 목록에서 빠지지 않고 **자리를 지킨 채 내용만 비워진다.** 빼면 아래 내용이
 * 위로 딸려 올라와 읽던 자리가 밀린다.
 *
 * 묘비는 `EventComment` 타입상 **본문도 작성자도 없다.** 그래서 아래 코드는 그것들을
 * 그리려 해도 컴파일이 막는다 — 선택 필드(`author?`)로 뒀다면 `undefined` 가 조용히
 * 그려지고 끝났을 자리다.
 *
 * 🔴 **묘비는 원래 말풍선의 좌우·색을 그대로 물려받는다.** 내 댓글을 지우면 오른쪽
 * 네이비에 그대로 남고, 남의 것은 왼쪽 흰색에 남는다. 좌우를 통일하면 지우는 순간
 * 말풍선이 **화면을 가로질러 건너뛴다** — 자리를 지키려고 묘비를 만든 것인데 정작 자리를
 * 옮기는 셈이다.
 *
 * 남이 보는 화면에서는 어차피 전부 왼쪽·흰색이다. 서버가 묘비에 작성자를 싣지 않아
 * `mine` 이 늘 `false` 로 오기 때문이다 — 내 화면에서만 `markDeleted` 가 그 값을 물려준다.
 *
 * | | 자리·색 | 문구 |
 * |---|---|---|
 * | 내가 지운 것 | 오른쪽 · 네이비 | **삭제한 댓글입니다** |
 * | 남이 지운 것 | 왼쪽 · 흰색 | **작성자가 삭제한 댓글입니다** |
 *
 * 문구를 가르는 이유는 **내 행동의 결과인지 남의 것인지**가 다르기 때문이다. 내 묘비에
 * "작성자가" 라고 쓰면 남 얘기처럼 읽힌다.
 *
 * 흐리게 두는 것(`opacity`)이 **살아 있는 댓글과 구분하는 신호**다. 자리는 지키되 읽을
 * 것이 있는 줄보다 먼저 눈에 걸리면 안 된다.
 *
 * ## 🔴 긴 댓글은 접힌다 — 그리고 **다시 접을 수 있다** (S15P21A503-851)
 *
 * `COLLAPSE_THRESHOLD` 를 넘는 본문은 `line-clamp-3` 으로 접히고 아래에 토글이 붙는다.
 * 토글은 `펼치기` ↔ `접기` 를 오가며, 되돌린 판단의 근거는 그 버튼 자리의 주석에 있다.
 *
 * 내 댓글은 오른쪽·네이비, 남의 댓글은 왼쪽·흰색이다. 챗봇 대화창과 같은 언어인데
 * **남의 말풍선만 다르다** — 챗봇은 `bg-n-50`(옅은 회색)을 쓰지만 그건 흰 판 위라서
 * 성립한다. 이 도크는 흰 베일 판이라 회색이 묻혀서 흰색으로 띄운다.
 */

/**
 * 이 글자 수를 넘으면 접는다.
 *
 * 🔴 **`line-clamp` 는 잘렸는지를 JS 에 알려 주지 않는다.** 측정하려면 말풍선마다 ref +
 * `useLayoutEffect` 가 붙고 폰트 로딩·리사이즈마다 다시 재야 하는데, **이 목록은 1초마다
 * 바뀐다.** 글자 수로 근사하면 렌더 없이 정해진다.
 *
 * 경계에서 어긋나도 대가가 *"접힐 뻔한 게 안 접혔다"* 뿐이라 사용자가 알아채지 못한다.
 *
 * ⚠️ **90 은 재 보지 않은 추정이다.** 실물에서 한 번 세어 보고 고친다.
 */
const COLLAPSE_THRESHOLD = 90

type Props = {
  comment: EventComment
  onDelete: (commentId: string) => void
  /** 펼치기·접기로 높이가 바뀌면 알린다. "맨 아래" 판정을 다시 계산해야 한다 */
  onHeightChange: () => void
  /** 여닫이 연출. 평상시(폴링으로 붙는 새 댓글)에는 `null` 이라 지연 없이 바로 뜬다 */
  animation: 'in' | 'out' | null
  animationDelayMs: number
}

export default function CommentBubble({
  comment,
  onDelete,
  onHeightChange,
  animation,
  animationDelayMs,
}: Props) {
  const [collapsed, setCollapsed] = useState(true)

  const animationClass = animation === null ? '' : `ec-bubble-${animation}`
  const animationStyle =
    animation === null ? undefined : { animationDelay: `${animationDelayMs}ms` }

  if (comment.deleted) {
    const tone = comment.mine ? 'text-n-200' : 'text-n-400'
    return (
      <li
        className={`flex ${comment.mine ? 'justify-end' : 'justify-start'} ${animationClass}`}
        style={animationStyle}
      >
        {/*
          🔴 **흐림(`opacity-60`)은 안쪽 상자에 있어야 한다** (S15P21A503-769).

          바깥 `<li>` 에 두면 **등장 애니메이션과 같은 요소**가 되는데, `ec-bubble-in` 의
          키프레임이 `opacity: 0 → 1` 이고 **애니메이션 값이 클래스 값을 이긴다.**
          `fill-mode: both` 라 끝난 뒤에도 `1` 로 남아 있다가, 도크 등장이 끝나 애니메이션
          클래스가 떨어지는 순간 그제야 `0.6` 이 먹는다 — **원색으로 떴다가 갑자기
          반투명해졌다.**

          안쪽에 두면 두 값이 **곱해진다.** 등장 중에는 `애니메이션(0→1) × 0.6`, 끝나면
          `0.6` 이다. 처음부터 반투명이고 튀지 않는다.
        */}
        <div
          className={`ec-raised max-w-[86%] rounded-md px-3.5 py-2 opacity-60 ${
            comment.mine ? 'rounded-br-sm bg-navy' : 'rounded-bl-sm bg-n-0'
          }`}
        >
          <div className={`ec-meta flex items-baseline gap-2 ${tone}`}>
            <time dateTime={comment.createdAt}>{formatRelativeTime(comment.createdAt)}</time>
          </div>
          {/* 기울임으로 **댓글이 아니라 안내문**임을 보인다 */}
          <p className={`mt-0.5 text-body-sm italic ${tone}`}>
            {comment.mine ? '삭제한 댓글이에요' : '작성자가 삭제한 댓글이에요'}
          </p>
        </div>
      </li>
    )
  }

  const long = comment.body.length > COLLAPSE_THRESHOLD
  const clamped = long && collapsed

  /*
    🔴 부가 정보 색은 **면에 따라 다르다.** 한 값으로 통일하면 한쪽이 안 읽힌다 —
    `n-300` 은 네이비 위에서 4.62:1 로 쓸 만하지만 **흰 말풍선 위에서는 2.65:1** 이다.
    작은 글씨라 더 불리하다.
  */
  const metaTone = comment.mine ? 'text-n-200' : 'text-n-400'

  return (
    <li
      className={`flex ${comment.mine ? 'justify-end' : 'justify-start'} ${animationClass}`}
      style={animationStyle}
    >
      <div
        className={`ec-raised max-w-[86%] rounded-md px-3.5 py-2 ${
          comment.mine ? 'rounded-br-sm bg-navy' : 'rounded-bl-sm bg-n-0'
        }`}
      >
        {/*
          머리줄. 닉네임은 왼쪽에서 시작하고, 시각·삭제는 `ml-auto` 로 오른쪽 끝에 붙는다.
          내 댓글은 닉네임이 없어서 `ml-auto` 만 남고 머리줄 전체가 오른쪽에 모인다.
        */}
        <div className={`flex items-baseline gap-2 ec-meta ${metaTone}`}>
          {!comment.mine && <span className="min-w-0 truncate">{comment.author.nickname}</span>}

          <span className="ml-auto flex shrink-0 items-baseline gap-1">
            <time dateTime={comment.createdAt}>{formatRelativeTime(comment.createdAt)}</time>
            {comment.mine && (
              <>
                <span aria-hidden="true">·</span>
                <button
                  className="rounded-sm underline outline-none hover:text-n-0 focus-visible:ring-3 focus-visible:ring-lime"
                  onClick={() => onDelete(comment.id)}
                  type="button"
                >
                  삭제
                </button>
              </>
            )}
          </span>
        </div>

        {/*
          🔴 **`break-keep wrap-anywhere` 는 한 벌이다** (S15P21A503-818).

          댓글은 **한국어 문장과 공백 없는 문자열이 같이 오는** 자리다 — `엘두 다 모이겠네`
          바로 다음 줄에 지갑 주소나 긴 URL 이 붙는다. 저장소의 다른 곳은 둘 중 하나로
          갈려 있지만(한글 문단은 `break-keep`, 주소·해시는 `break-all`) 여기는 못 가른다.

          | | 한국어 | 공백 없는 문자열 |
          |---|---|---|
          | `break-all` | 🔴 `말풍선이 넘` / `친다` 로 어절이 쪼개짐 | 끊음 |
          | `break-keep` 단독 | 어절 단위 | 🔴 안 끊김 — 애초의 버그 |
          | **`break-keep` + `wrap-anywhere`** | 어절 단위 | 끊음 |

          둘은 싸우지 않는다. `word-break` 는 **평상시** 끊을 자리를, `overflow-wrap` 은
          **그래도 넘칠 때** 비상으로 끊을 자리를 정한다. 그래서 한글은 공백에서만 끊기고
          끊을 공백이 없는 토큰만 글자 단위로 접힌다.

          ⚠️ **`break-words`(`overflow-wrap: break-word`)로는 이 버그가 안 고쳐진다.**
          말풍선은 `<li class="flex">` 의 flex item 이라 `min-width: auto` = min-content 이고,
          그 `min-width` 가 `max-w-[86%]` 를 이겨서 상자가 부푼다. CSS Text 3 은 `break-word`
          가 만든 줄바꿈 기회를 **intrinsic size 계산에서 무시하라고** 정의한다 — min-content
          가 안 줄어든다. `anywhere` 만 줄인다.

          `whitespace-pre-line` 은 그대로 둔다. 줄바꿈 보존은 기존 동작이다.
        */}
        <p
          className={`mt-0.5 break-keep wrap-anywhere whitespace-pre-line text-body ${
            comment.mine ? 'text-n-0' : 'text-navy'
          } ${clamped ? 'line-clamp-3' : ''}`}
        >
          {comment.body}
        </p>

        {/*
          🔴 **접기를 되돌렸다** (S15P21A503-851). 원래는 `펼치기` 만 두고 다시 접는 길을
          막아 뒀었다. 그때 근거는 이랬고, **그 현상 자체는 지금도 일어난다**:

          > 같은 말풍선에 상태가 둘이 되고, **접는 순간 아래 내용이 위로 딸려 올라와**
          > 읽던 자리가 흔들린다.

          그럼에도 뒤집는다. 판 높이가 `min(70vh, 560px)` 로 **고정**인데 200자짜리
          말풍선은 그 절반을 먹는다. 실수로 눌렀거나 다 읽은 뒤에는 그 댓글이 목록을
          계속 가로막는데, **흔들림은 한 번이고 가로막힘은 계속이다.**

          걱정했던 *"상태가 둘"* 은 감추는 대신 **드러내서** 푼다 — 글자가 `펼치기` ↔
          `접기` 로 바뀌고 `aria-expanded` 가 같은 사실을 스크린리더에 전한다. 글자만
          바뀌면 이게 토글이라는 것 자체가 소리로 전해지지 않는다.

          🔴 렌더 조건이 `clamped`(= `long && collapsed`)가 아니라 **`long`** 이다.
          펼친 뒤에도 버튼이 남아야 되돌아올 수 있다. `clamped` 는 위 `line-clamp-3` 을
          붙이는 데 그대로 쓴다.
        */}
        {long && (
          <button
            aria-expanded={!collapsed}
            className={`ec-meta block rounded-sm underline outline-none focus-visible:ring-3 ${
              comment.mine
                ? 'text-n-200 hover:text-n-0 focus-visible:ring-lime'
                : 'text-navy-l1 hover:text-navy focus-visible:ring-navy'
            }`}
            onClick={() => {
              setCollapsed((value) => !value)
              /*
                접을 때도 부른다 — 목록이 짧아지면 "맨 아래" 판정이 바뀌고, 안 알리면
                폴링으로 온 새 댓글이 더 이상 따라 내려오지 않는다.
              */
              onHeightChange()
            }}
            type="button"
          >
            {collapsed ? '펼치기' : '접기'}
          </button>
        )}
      </div>
    </li>
  )
}
