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
  /** 펼치기로 높이가 바뀌면 알린다. "맨 아래" 판정을 다시 계산해야 한다 */
  onExpand: () => void
  /** 여닫이 연출. 평상시(폴링으로 붙는 새 댓글)에는 `null` 이라 지연 없이 바로 뜬다 */
  animation: 'in' | 'out' | null
  animationDelayMs: number
}

export default function CommentBubble({
  comment,
  onDelete,
  onExpand,
  animation,
  animationDelayMs,
}: Props) {
  const [collapsed, setCollapsed] = useState(true)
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
      className={`flex ${comment.mine ? 'justify-end' : 'justify-start'} ${
        animation === null ? '' : `ec-bubble-${animation}`
      }`}
      style={animation === null ? undefined : { animationDelay: `${animationDelayMs}ms` }}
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

        <p
          className={`mt-0.5 whitespace-pre-line text-body ${
            comment.mine ? 'text-n-0' : 'text-navy'
          } ${clamped ? 'line-clamp-3' : ''}`}
        >
          {comment.body}
        </p>

        {clamped && (
          /*
            다시 접는 버튼을 두지 않는다 — 같은 말풍선에 상태가 둘이 되고, **접는 순간 아래
            내용이 위로 딸려 올라와** 읽던 자리가 흔들린다. 한 번 펼치면 그대로 둔다.
          */
          <button
            className={`ec-meta block rounded-sm underline outline-none focus-visible:ring-3 ${
              comment.mine
                ? 'text-n-200 hover:text-n-0 focus-visible:ring-lime'
                : 'text-navy-l1 hover:text-navy focus-visible:ring-navy'
            }`}
            onClick={() => {
              setCollapsed(false)
              onExpand()
            }}
            type="button"
          >
            펼치기
          </button>
        )}
      </div>
    </li>
  )
}
