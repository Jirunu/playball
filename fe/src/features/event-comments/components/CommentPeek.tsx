import type { Ref } from 'react'

import { DOCK_GAP, DOCK_PEEK_WIDTH } from '@/features/event-comments/lib/dockLayout'
import { formatRelativeTime } from '@/features/event-comments/lib/relativeTime'
import type { LiveComment } from '@/features/event-comments/model/types'

/**
 * 닫혀 있을 때 화면 왼쪽 아래에 **상시로 떠 있는** 댓글 카드.
 *
 * ```
 *  ┌──────────────────────────────┐
 *  │ (라) 라온  방금               │  ← 최신 한 줄. 바뀌면 이 줄만 갈린다
 *  │      오늘 선발 누구야?         │
 *  ├──────────────────────────────┤
 *  │ 댓글 24개 모두 보기        →  │  ← 네이비 바가 곧 열기 버튼
 *  └──────────────────────────────┘
 * ```
 *
 * ## 🔴 이 카드가 동그란 버튼을 대신한다
 *
 * 전에는 버튼 하나였는데 **오른쪽 아래 챗봇과 같은 물건으로 읽혔고**, 글자를 붙여도 구석의
 * 작은 알약이라 눈에 걸리지 않았다. 상세 페이지가 제목 → 베팅 → AI 정보로 세로로 흐르는데
 * 댓글만 그 흐름 바깥에 있어서다.
 *
 * 그래서 **진입점이 내용을 들고 있게** 했다. 누가 무슨 말을 했는지가 먼저 보이면 "저기 뭔가
 * 있다" 를 따로 설명할 필요가 없고, 챗봇으로 오해할 여지도 사라진다 — 사람 이름과 실제
 * 문장이 적혀 있는 물건을 챗봇으로 읽지는 않는다.
 *
 * ⚠️ **대가는 화면 점유다.** `DOCK_PEEK_WIDTH` × 약 92px 가 왼쪽 아래를 계속 가리고
 * 스크롤해도 따라온다. 그 자리를 내주고 발견성을 얻는 거래다.
 *
 * ## 🔴 열기는 **네이비 바 하나**다
 *
 * 카드 전체를 버튼으로 만들지 않는다. 위쪽은 읽는 영역이고 아래 바가 유일한 조작부다.
 * 누를 곳이 분명하면 "이걸 눌러도 되나" 를 고민하지 않는다.
 *
 * `<a>` 가 아니라 `<button>` 인 것은 **가는 곳이 없기 때문**이다 — 모달을 여는 조작이라
 * 주소가 바뀌지 않는다.
 *
 * 🔴 **포커스 링이 라임이다.** 바탕이 네이비라 다른 곳에서 쓰는 네이비 링은 보이지 않는다.
 *
 * ## 🔴 상태 셋을 카드 하나가 그린다
 *
 * | | 위쪽 | 바 문구 |
 * |---|---|---|
 * | 불러오는 중 | 회색 뼈대 | `댓글 보기` |
 * | 댓글 있음 | 이름 · 시각 · 본문 | `댓글 N개 모두 보기` |
 * | 0개 / 실패 | 안내 한 줄 | `첫 댓글 남기기` / `댓글 보기` |
 *
 * 🔴 **뼈대를 두는 이유**: 바만 먼저 그리고 응답이 오면 위쪽이 생기게 하면 **카드가 갑자기
 * 커진다.** 처음부터 같은 높이를 잡아 두면 글자만 채워진다.
 */
export default function CommentPeek({
  totalCount,
  latest,
  failed,
  onOpen,
  buttonRef,
}: {
  totalCount: number | null
  latest: LiveComment | null
  failed: boolean
  onOpen: () => void
  buttonRef: Ref<HTMLButtonElement>
}) {
  const loading = totalCount === null && !failed
  const label =
    totalCount === null
      ? '댓글 보기'
      : totalCount === 0
        ? '첫 댓글 남기기'
        : `댓글 ${totalCount}개 모두 보기`

  return (
    <div
      className="ec-peek fixed z-(--z-dropdown) overflow-hidden rounded-md border border-n-100 bg-n-0 shadow-overlay"
      style={{ left: DOCK_GAP, bottom: DOCK_GAP, width: DOCK_PEEK_WIDTH }}
    >
      <div className="flex items-start gap-3 px-4 py-3">
        {loading ? (
          <PeekSkeleton />
        ) : latest === null ? (
          <p className="ec-meta py-2 text-n-400">
            {failed ? '댓글을 불러오지 못했어요' : '아직 댓글이 없어요'}
          </p>
        ) : (
          /* 🔴 `key` 가 바뀌면 다시 마운트되어 등장 연출이 돈다 — 줄이 갈리는 것이 보인다 */
          <PeekLine comment={latest} key={latest.id} />
        )}
      </div>

      <button
        aria-haspopup="dialog"
        className="flex w-full cursor-pointer items-center justify-between gap-2 bg-navy px-4 py-3 text-left outline-none hover:bg-navy-d1 focus-visible:ring-3 focus-visible:ring-lime focus-visible:ring-inset"
        data-ec-toggle=""
        onClick={onOpen}
        ref={buttonRef}
        type="button"
      >
        <span className="text-body-sm font-bold text-n-0 tabular-nums">{label}</span>
        <svg
          aria-hidden="true"
          className="shrink-0 text-lime"
          fill="none"
          height={16}
          stroke="currentColor"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={2}
          viewBox="0 0 24 24"
          width={16}
          xmlns="http://www.w3.org/2000/svg"
        >
          <path d="M9 6l6 6-6 6" />
        </svg>
      </button>
    </div>
  )
}

/**
 * 최신 한 줄.
 *
 * 아바타는 **닉네임 첫 글자**다 — 서버가 프로필 이미지를 주지 않는다. 한글 한 글자가
 * 들어가므로 `[...nickname][0]` 으로 센다: 이모지 닉네임에서 `nickname[0]` 은 서로게이트
 * 반쪽을 잘라 깨진 글자가 나온다.
 */
function PeekLine({ comment }: { comment: LiveComment }) {
  return (
    <>
      <span
        aria-hidden="true"
        className="ec-peek-line ec-meta grid size-8 shrink-0 place-items-center rounded-full bg-navy font-bold text-n-0"
      >
        {[...comment.author.nickname][0] ?? '?'}
      </span>
      <div className="ec-peek-line min-w-0 flex-1">
        <div className="ec-meta flex items-baseline gap-1">
          <span className="min-w-0 truncate font-bold text-n-400">{comment.author.nickname}</span>
          <span className="shrink-0 text-n-300">{formatRelativeTime(comment.createdAt)}</span>
        </div>
        <p className="truncate text-body-sm font-medium text-navy">{comment.body}</p>
      </div>
    </>
  )
}

/** 첫 응답 전의 뼈대. 높이를 잡아 두는 것이 일이라 글자가 없다 */
function PeekSkeleton() {
  return (
    <>
      <span aria-hidden="true" className="size-8 shrink-0 rounded-full bg-n-50" />
      <div aria-hidden="true" className="min-w-0 flex-1 pt-1">
        <div className="h-2 w-1/3 rounded-sm bg-n-50" />
        <div className="mt-2 h-3 w-2/3 rounded-sm bg-n-50" />
      </div>
    </>
  )
}
