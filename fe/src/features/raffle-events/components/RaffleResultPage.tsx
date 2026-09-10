import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router'

import { ApiError } from '@/app/api/client'
import { toErrorView, type ErrorView } from '@/app/api/errorView'
import { raffleDetailPath, ROUTE_PATHS } from '@/app/routePaths'
import { raffleEventsAdapter } from '@/features/raffle-events/adapters/raffleEventsAdapter'
import { BANNER, CARD, READ_WIDTH, SECONDARY_ACTION } from '@/features/raffle-events/lib/styles'
import type { MyRaffleResult, RaffleResult } from '@/features/raffle-events/model/types'

import RaffleStatusChip from './RaffleStatusChip'

const DATE_FORMATTER = new Intl.DateTimeFormat('ko-KR', {
  dateStyle: 'medium',
  timeStyle: 'short',
})

function formatDate(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '확인 필요' : DATE_FORMATTER.format(date)
}

type LoadState =
  | { kind: 'loading' }
  | { kind: 'missing' }
  /** 아직 추첨 전이다(409). **오류가 아니라 안내다.** */
  | { kind: 'notDrawn' }
  | { kind: 'error'; error: ErrorView }
  | { kind: 'ready'; result: RaffleResult }

type Loaded = { id: string; state: Exclude<LoadState, { kind: 'loading' }> }

/**
 * 추첨 결과 화면 (S15P21A503-380).
 *
 * ## 가드를 씌우지 않는다
 *
 * **비로그인도 공개 명단을 본다.** 로그인 여부는 `myResult` 가 `null` 인지로 드러나고,
 * 그때는 개인 결과 영역을 **아예 그리지 않는다** — "미참여" 로 표시하면 로그인한 미참여자와
 * 구분되지 않는다.
 *
 * ## 개인 결과는 네 갈래다
 *
 * | 경우 | `myResult` | 화면 |
 * |---|---|---|
 * | 당첨 | `isWinner: true` | 상품명 + success 칩 |
 * | 낙첨 | `isEntered: true`, `isWinner: false` | 중립. **빨강을 쓰지 않는다** |
 * | 미참여 | `isEntered: false` | 참여하지 않았다는 사실만 |
 * | 비로그인 | `null` | **영역 자체가 없다** |
 *
 * ## 지어내지 않는다
 *
 * 낙첨·미참여자에게 `prize` 를 그리지 않는다. 서버가 `null` 로 주므로 화면이 임의로 채우지
 * 않는다. 당첨자 명단에는 **등수와 닉네임만** 있다 — `userId`·지갑 주소를 기대하는 코드를
 * 쓰지 않는다(서버가 공개 응답에서 지운다).
 */
export default function RaffleResultPage() {
  const { id } = useParams<{ id: string }>()
  const [loaded, setLoaded] = useState<Loaded | null>(null)

  useEffect(() => {
    if (id === undefined) return

    const controller = new AbortController()

    void raffleEventsAdapter
      .getResult(id, controller.signal)
      .then((result) => {
        setLoaded({ id, state: { kind: 'ready', result } })
      })
      .catch((cause: unknown) => {
        if (cause instanceof DOMException && cause.name === 'AbortError') return
        if (cause instanceof ApiError && cause.status === 404) {
          setLoaded({ id, state: { kind: 'missing' } })
          return
        }
        /*
          409 는 **추첨 전**이라는 뜻이다(포트 주석). 오류 화면으로 보이게 하지 않는다 —
          사용자가 잘못한 것이 없고, 기다리면 되는 상태다.
        */
        if (cause instanceof ApiError && cause.status === 409) {
          setLoaded({ id, state: { kind: 'notDrawn' } })
          return
        }
        setLoaded({
          id,
          state: { kind: 'error', error: toErrorView(cause, '추첨 결과를 불러오지 못했습니다.') },
        })
      })

    return () => {
      controller.abort()
    }
  }, [id])

  // 렌더 중 파생. effect 로 만들면 렌더가 연쇄되고, 이동 직후 이전 결과가 한 프레임 남는다.
  const state: LoadState =
    id === undefined
      ? { kind: 'missing' }
      : loaded === null || loaded.id !== id
        ? { kind: 'loading' }
        : loaded.state

  return (
    <section aria-labelledby="raffle-result-title" aria-live="polite">
      <p className="text-body-sm font-medium text-n-400">응모 이벤트</p>
      <h1 className="mt-1 text-h1" id="raffle-result-title">
        추첨 결과
      </h1>

      <div className="mt-6">
        {state.kind === 'loading' && (
          <p className="py-12 text-center text-body-sm text-n-400">불러오는 중…</p>
        )}

        {state.kind === 'missing' && (
          <div className={`${CARD} text-center`}>
            <p className="text-body-sm font-medium text-n-500">이벤트를 찾을 수 없습니다.</p>
            <Link className={`${SECONDARY_ACTION} mt-4`} to={ROUTE_PATHS.raffles}>
              응모 목록으로
            </Link>
          </div>
        )}

        {state.kind === 'notDrawn' && id !== undefined && (
          <div className={CARD}>
            <p className={BANNER.neutral}>
              아직 추첨이 진행되지 않았습니다. 추첨이 끝나면 이 화면에서 결과를 확인할 수 있습니다.
            </p>
            <Link className={`${SECONDARY_ACTION} mt-4`} to={raffleDetailPath(id)}>
              이벤트 상세로
            </Link>
          </div>
        )}

        {state.kind === 'error' && (
          <div className={`${CARD} text-center`}>
            <p className="break-words text-body-sm text-failed">{state.error.message}</p>
            {state.error.requestId === undefined ? null : (
              <p className="mt-1 break-all text-body-sm text-failed">
                오류 번호: {state.error.requestId}
              </p>
            )}
            <Link className={`${SECONDARY_ACTION} mt-4`} to={ROUTE_PATHS.raffles}>
              응모 목록으로
            </Link>
          </div>
        )}

        {state.kind === 'ready' && <ResultBody result={state.result} />}
      </div>
    </section>
  )
}

function ResultBody({ result }: { result: RaffleResult }) {
  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h2 className="break-words text-h2 text-navy">{result.title}</h2>
        <RaffleStatusChip status={result.status} />
      </div>

      {/* 개인 결과. 비로그인이면 영역 자체가 없다. */}
      {result.myResult !== null && <MyResultCard myResult={result.myResult} />}

      <div className={`${CARD} mt-4`}>
        <h3 className="text-h4">당첨자</h3>
        <p className="mt-1 text-body-sm text-n-400">
          상품 <span className="font-medium text-n-500">{result.prize.name}</span> · 당첨{' '}
          <span className="text-metric-sm tabular-nums text-navy">{result.totalWinners}</span>명 ·
          총 엔트리{' '}
          <span className="text-metric-sm tabular-nums text-navy">{result.totalEntries}</span>
        </p>

        {/*
          닉네임만 공개된다. userId·지갑 주소는 서버가 지운다 — 그 값을 기대하는 코드를
          쓰지 않는다.
        */}
        {result.winners.length === 0 ? (
          <p className={`${BANNER.neutral} mt-4`}>당첨자가 없습니다.</p>
        ) : (
          <ul className="mt-4 space-y-3">
            {result.winners.map((winner, index) => (
              <li
                className="flex items-baseline justify-between gap-2 border-b border-n-100 pb-3 last:border-b-0 last:pb-0"
                key={`${winner.rank}-${winner.nickname}-${index}`}
              >
                <span className="break-words text-body-sm font-medium">{winner.nickname}</span>
                <span className="text-body-sm text-n-400">{winner.rank}등</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <AuditLog result={result} />
    </>
  )
}

/**
 * 내 결과.
 *
 * 🔴 **낙첨에 빨강을 쓰지 않는다.** 낙첨은 오류가 아니라 정상 결과다
 * (`design-system.md` §7-19 와 같은 규칙 — 예측 미적중에도 `failed` 를 쓰지 않는다).
 *
 * 🔴 **상품명은 `metric` 이 아니라 heading 이다.** 숫자가 아니기 때문이다 (§7-15).
 */
function MyResultCard({ myResult }: { myResult: MyRaffleResult }) {
  if (!myResult.isEntered) {
    return (
      <div className={`${CARD} mt-4`}>
        <p className={BANNER.neutral}>이 이벤트에는 응모하지 않으셨습니다.</p>
      </div>
    )
  }

  if (myResult.isWinner) {
    return (
      <div className={`${CARD} mt-4 text-center`} role="status">
        <span className="inline-block rounded-full bg-success-bg px-3 py-1 text-body-sm font-medium text-success">
          ✓ 당첨
        </span>
        {/*
          서버가 준 상품만 그린다. `prize` 가 없으면 이름을 지어내지 않는다 — 응답이
          어긋났을 때 없는 상품을 약속하는 것보다 비워 두는 편이 낫다.
        */}
        {myResult.prize !== null && (
          <h3 className="mt-3 break-words text-h2 text-navy">{myResult.prize.name}</h3>
        )}
        <p className="mt-2 text-body-sm text-n-400">
          내 엔트리{' '}
          <span className="text-metric-sm tabular-nums text-navy">{myResult.myEntries}</span>
        </p>
      </div>
    )
  }

  return (
    <div className={`${CARD} mt-4`}>
      <p className={BANNER.neutral}>아쉽지만 이번에는 당첨되지 않았습니다.</p>
      <p className="mt-3 text-body-sm text-n-400">
        내 엔트리{' '}
        <span className="text-metric-sm tabular-nums text-navy">{myResult.myEntries}</span>
      </p>
    </div>
  )
}

/**
 * 추첨 감사 로그.
 *
 * 추첨을 온체인으로 하지 않는 대신 **시드와 계산식을 공개해** 누구나 같은 계산을 다시 돌려
 * 확인할 수 있게 한다. 기본은 접어 둔다 — 대부분의 사용자에게는 과한 정보이고, 필요한
 * 사람만 펴 보면 된다.
 */
function AuditLog({ result }: { result: RaffleResult }) {
  return (
    <details className={`${CARD} mt-4`}>
      <summary className="cursor-pointer text-body-sm font-medium text-n-500 outline-none focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2">
        추첨 근거 보기
      </summary>

      <dl className={`${READ_WIDTH} mt-4 space-y-3 text-body-sm text-n-400`}>
        <div>
          <dt className="font-medium text-n-500">추첨 시각</dt>
          <dd className="mt-1">{formatDate(result.drawnAt)}</dd>
        </div>
        <div>
          <dt className="font-medium text-n-500">추첨 시드</dt>
          {/* 66자 hex 라 줄바꿈을 허용한다. 안 하면 카드 밖으로 넘친다. */}
          <dd className="mt-1 break-all">{result.randomValue}</dd>
        </div>
        <div>
          <dt className="font-medium text-n-500">계산식</dt>
          <dd className="mt-1 break-words">{result.formula}</dd>
        </div>
      </dl>
    </details>
  )
}
