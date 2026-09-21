import { Link } from 'react-router'

import { formatDateTime } from '@/app/datetime'
import { raffleResultPath } from '@/app/routePaths'
import {
  DRAW_FIXED_NOTE,
  DRAW_INTRO_NOTE,
  DRAW_SEED_NOTE,
} from '@/features/raffle-events/lib/drawAuditText'
import { BANNER, CARD, READ_WIDTH, SECONDARY_ACTION } from '@/features/raffle-events/lib/styles'
import type { RaffleDrawResult } from '@/features/raffle-events/model/types'

/**
 * 추첨 실행 결과 (S15P21A503-383).
 *
 * ## 감사 로그를 접지 않는다
 *
 * 공개 결과 화면(`-380`)은 `<details>` 로 접었지만 **여기서는 편다.** 관리자가 조작 의혹에
 * 답할 근거이고, 실행 직후가 그것을 확인할 유일한 순간이다 — 접어 두면 아무도 안 본다.
 *
 * ## 공개 응답과 다른 값이 둘 있다
 *
 * `totalParticipants`(고유 참여자 수)와 당첨자의 `userId` 는 **관리자 응답에만** 있다.
 * 공개 결과는 닉네임만 준다. 화면도 그 차이를 그대로 드러낸다.
 */
export default function AdminRaffleDrawResult({
  onClose,
  result,
}: {
  onClose: () => void
  result: RaffleDrawResult
}) {
  return (
    <section aria-labelledby="draw-result-title" aria-live="polite" className={READ_WIDTH}>
      <p className="text-body-sm font-medium text-n-400">추첨 완료</p>
      <h1 className="mt-1 break-words text-h1" id="draw-result-title">
        {result.title}
      </h1>

      {/* 되돌릴 수 없다는 사실을 결과 화면에서도 한 번 더 말한다. */}
      <p className={`${BANNER.neutral} mt-4`}>
        {formatDateTime(result.drawnAt)}에 추첨이 확정되었습니다. 다시 돌릴 수 없습니다.
      </p>

      <dl className={`${CARD} mt-4 grid grid-cols-2 gap-4`}>
        <div>
          <dt className="text-body-sm text-n-400">당첨자</dt>
          <dd className="mt-1 text-metric-md tabular-nums text-navy">{result.totalWinners}</dd>
        </div>
        <div>
          <dt className="text-body-sm text-n-400">상품 정원</dt>
          <dd className="mt-1 text-metric-sm tabular-nums text-navy">{result.prize.quantity}</dd>
        </div>
        <div>
          {/* 엔트리 수와 다르다 — 한 사람이 여러 장 넣을 수 있다. */}
          <dt className="text-body-sm text-n-400">참여자</dt>
          <dd className="mt-1 text-metric-sm tabular-nums text-navy">{result.totalParticipants}</dd>
        </div>
        <div>
          <dt className="text-body-sm text-n-400">총 엔트리</dt>
          <dd className="mt-1 text-metric-sm tabular-nums text-navy">{result.totalEntries}</dd>
        </div>
      </dl>

      {/*
        참여자가 정원보다 적으면 당첨자가 정원보다 적다. 오류가 아니라 정상이라
        중립 톤으로 알린다 — 안 적으면 관리자가 실패로 오해한다.
      */}
      {result.totalWinners < result.prize.quantity && (
        <p className={`${BANNER.neutral} mt-4`}>
          참여자가 정원보다 적어 {result.totalWinners}명만 선발되었습니다.
        </p>
      )}

      <div className={`${CARD} mt-4`}>
        <h2 className="text-h4">당첨자 명단</h2>
        {result.winners.length === 0 ? (
          <p className={`${BANNER.neutral} mt-4`}>당첨자가 없습니다.</p>
        ) : (
          <ul className="mt-4 space-y-3">
            {result.winners.map((winner) => (
              <li
                className="flex flex-wrap items-baseline justify-between gap-2 border-b border-n-100 pb-3 last:border-b-0 last:pb-0"
                key={winner.userId}
              >
                <span className="break-words text-body-sm font-medium">{winner.nickname}</span>
                {/* 관리자 응답에만 있는 값이다. 공개 결과는 닉네임만 준다. */}
                <span className="text-body-sm text-n-400">
                  {winner.rank}등 · 회원 {winner.userId}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/*
        🔴 조작 의혹을 막는 근거다. 공개 화면과 달리 **접지 않는다.**
        시드는 66자 hex 라 줄바꿈을 허용한다.
      */}
      <div className={`${CARD} mt-4`}>
        <h2 className="text-h4">추첨 근거</h2>
        {/* 공개 화면과 같은 순서다 — 설명이 값보다 먼저 온다 (S15P21A503-846). */}
        <p className="mt-2 text-body-sm break-words text-n-400">{DRAW_INTRO_NOTE}</p>
        <dl className="mt-3 space-y-3 text-body-sm text-n-400">
          <div>
            <dt className="font-medium text-n-500">추첨 시각</dt>
            <dd className="mt-1">{formatDateTime(result.drawnAt)}</dd>
          </div>
          <div>
            <dt className="font-medium text-n-500">추첨 시드</dt>
            <dd className="mt-1">
              {/* 값에만 `break-all` 을 건다 — 칸에 걸면 설명까지 글자 단위로 끊긴다. */}
              <span className="break-all">{result.randomValue}</span>
              <span className="mt-1 block break-words">{DRAW_SEED_NOTE}</span>
            </dd>
          </div>
          <div>
            <dt className="font-medium text-n-500">계산식</dt>
            <dd className="mt-1 break-words">{result.formula}</dd>
          </div>
        </dl>

        {/* 공개 화면과 **같은 문구를 쓴다** — 두 화면이 같은 추첨을 두고 다른 말을 하면 안 된다. */}
        <p className="mt-3 text-body-sm break-words text-n-400">{DRAW_FIXED_NOTE}</p>
      </div>

      <div className="mt-6 flex flex-wrap gap-2">
        <button className={SECONDARY_ACTION} onClick={onClose} type="button">
          목록으로
        </button>
        <Link className={SECONDARY_ACTION} to={raffleResultPath(result.id)}>
          공개 결과 화면 보기
        </Link>
      </div>
    </section>
  )
}
