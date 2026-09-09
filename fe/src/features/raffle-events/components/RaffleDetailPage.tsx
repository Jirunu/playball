import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router'

import { ApiError } from '@/app/api/client'
import { toErrorView, type ErrorView } from '@/app/api/errorView'
import { raffleEntryPath, raffleResultPath, ROUTE_PATHS } from '@/app/routePaths'
import { raffleEventsAdapter } from '@/features/raffle-events/adapters/raffleEventsAdapter'
import { formatMileage } from '@/features/raffle-events/lib/formatMileage'
import { resolveRaffleStage, type RaffleStage } from '@/features/raffle-events/lib/raffleStage'
import {
  BANNER,
  CARD,
  PRIMARY_CTA,
  READ_WIDTH,
  SECONDARY_ACTION,
} from '@/features/raffle-events/lib/styles'
import type { RaffleEvent } from '@/features/raffle-events/model/types'

import RaffleStatusChip from './RaffleStatusChip'

const DATE_FORMATTER = new Intl.DateTimeFormat('ko-KR', {
  dateStyle: 'medium',
  timeStyle: 'short',
})

/** 목록 카드와 같은 방식. 읽을 수 없는 값에 화면을 죽이지 않는다. */
function formatDate(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '확인 필요' : DATE_FORMATTER.format(date)
}

type LoadState =
  | { kind: 'loading' }
  /** 그런 이벤트가 없다. 오류와 갈라 둔다 — 사용자가 할 행동이 다르다. */
  | { kind: 'missing' }
  | { kind: 'error'; error: ErrorView }
  | { kind: 'ready'; event: RaffleEvent }

/** 조회가 끝난 결과와 **그것이 어느 id 에 대한 답인지**. */
type Loaded = { id: string; state: Exclude<LoadState, { kind: 'loading' }> }

/**
 * 응모 이벤트 상세 (S15P21A503-376).
 *
 * ## 이 화면이 하는 일은 갈림길을 만드는 것이다
 *
 * 상품과 규모를 보여주는 것보다 **다음에 어디로 가는지**가 이 화면의 핵심이다. 응모 흐름은
 * 여기서 셋으로 갈린다 — 투입하러 가거나, 추첨을 기다리거나, 결과를 보거나.
 *
 * 🔴 **진입점을 단계마다 하나만 낸다.** 둘을 함께 내면(예: 마감된 이벤트에 투입 버튼과
 * 결과 링크를 같이) 사용자는 눌러 봐야 무엇이 되는지 알게 된다. 단계 판정은
 * `resolveRaffleStage` 한 곳에 있고 이 파일은 그 결과로 분기만 한다.
 *
 * ## 가드를 씌우지 않는다
 *
 * 비로그인도 200 이다. 로그인 여부는 `myEntries` 가 `null` 인지로 드러나고, 그때는 내
 * 엔트리 칸을 **아예 그리지 않는다** — `?? 0` 으로 덮으면 화면이 "0개 넣었다" 고 말한다.
 */
export default function RaffleDetailPage() {
  const { id } = useParams<{ id: string }>()
  const [loaded, setLoaded] = useState<Loaded | null>(null)

  /*
    단계 판정 기준 시각을 화면을 여는 순간에 한 번 잡는다. 렌더 중에 `Date.now()` 를 부르면
    매 렌더 값이 달라져 판정이 흔들리고, 린터(react/purity)도 그것을 잡는다.
    카운트다운은 요청받지 않았다.
  */
  const [openedAt] = useState(() => Date.now())

  useEffect(() => {
    if (id === undefined) return

    const controller = new AbortController()

    void raffleEventsAdapter
      .getOne(id, controller.signal)
      .then((event) => {
        setLoaded({ id, state: { kind: 'ready', event } })
      })
      .catch((cause: unknown) => {
        if (cause instanceof DOMException && cause.name === 'AbortError') return
        // 404 는 오류 화면이 아니라 안내다. 주소를 잘못 눌렀거나 지워진 이벤트다.
        if (cause instanceof ApiError && cause.status === 404) {
          setLoaded({ id, state: { kind: 'missing' } })
          return
        }
        setLoaded({
          id,
          state: {
            kind: 'error',
            error: toErrorView(cause, '응모 이벤트를 불러오지 못했습니다.'),
          },
        })
      })

    return () => {
      controller.abort()
    }
  }, [id])

  /*
    `loading` 과 `missing`(주소에 id 가 없는 경우)을 **렌더 중에 파생한다.** effect 안에서
    `setState` 로 만들면 렌더가 연쇄되고(린터의 `react(set-state-in-effect)`), 다른 이벤트로
    이동한 순간과 상태가 바뀌는 순간 사이에 **이전 이벤트가 한 프레임 남는 틈**이 생긴다.
    답에 id 를 붙여 두고 지금 id 와 대조하면 그 틈이 사라진다 (S15P21A503-419 와 같은 방법).
  */
  const state: LoadState =
    id === undefined
      ? { kind: 'missing' }
      : loaded === null || loaded.id !== id
        ? { kind: 'loading' }
        : loaded.state

  return (
    <section aria-labelledby="raffle-detail-title" aria-live="polite">
      {state.kind === 'loading' && (
        <p className="py-12 text-center text-body-sm text-n-400">불러오는 중…</p>
      )}

      {state.kind === 'missing' && <MissingEvent />}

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

      {state.kind === 'ready' && <DetailBody event={state.event} now={openedAt} />}
    </section>
  )
}

/** 없는 이벤트. **빈 화면을 남기지 않는다** — 돌아갈 길을 준다. */
function MissingEvent() {
  return (
    <div className={`${CARD} text-center`}>
      <h1 className="text-h2 text-navy" id="raffle-detail-title">
        이벤트를 찾을 수 없습니다
      </h1>
      <p className="mt-2 text-body-sm text-n-400">
        주소가 잘못되었거나 더 이상 제공되지 않는 이벤트입니다.
      </p>
      <Link className={`${SECONDARY_ACTION} mt-4`} to={ROUTE_PATHS.raffles}>
        응모 목록으로
      </Link>
    </div>
  )
}

function DetailBody({ event, now }: { event: RaffleEvent; now: number }) {
  const stage = resolveRaffleStage(event, now)

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-body-sm font-medium text-n-400">응모 이벤트</p>
          <h1 className="mt-1 break-words text-h1" id="raffle-detail-title">
            {event.title}
          </h1>
        </div>
        <RaffleStatusChip status={event.status} />
      </div>

      <div className={`${CARD} mt-6`}>
        <h2 className="break-words text-h2 text-navy">{event.prize.name}</h2>
        <p className="mt-2 text-body-sm text-n-400">
          당첨 <span className="text-metric-sm tabular-nums text-navy">{event.prize.quantity}</span>
          명
        </p>
        {/*
          설명은 길어질 수 있어 읽기 폭으로 좁힌다. 없으면 문단 자체를 그리지 않는다 —
          빈 자리를 남기면 "설명이 실패했나" 로 읽힌다.
        */}
        {event.prize.description !== null && (
          <p className={`${READ_WIDTH} mt-4 break-words text-body text-n-500`}>
            {event.prize.description}
          </p>
        )}
        {/*
          이미지가 없는 이벤트가 기본이다(목업 4종이 전부 null). 있을 때만 그려서 빈 상자나
          깨진 아이콘이 남지 않게 한다.
        */}
        {event.prize.imageUrl !== null && (
          <img
            alt=""
            className="mt-4 max-h-80 w-full rounded-md object-cover"
            src={event.prize.imageUrl}
          />
        )}
      </div>

      <dl className={`${CARD} mt-4 grid grid-cols-2 gap-4`}>
        <div>
          <dt className="text-body-sm text-n-400">1엔트리</dt>
          <dd className="mt-1 text-metric-sm tabular-nums text-navy">
            {formatMileage(event.entryPrice)} M
          </dd>
        </div>
        <div>
          <dt className="text-body-sm text-n-400">총 엔트리</dt>
          <dd className="mt-1 text-metric-md tabular-nums text-navy">{event.totalEntries}</dd>
        </div>
        {/* null(비로그인)과 0(로그인·미참여)을 뭉개지 않는다. 모르면 그리지 않는다. */}
        {event.myEntries !== null && (
          <div>
            <dt className="text-body-sm text-n-400">내 엔트리</dt>
            <dd className="mt-1 text-metric-sm tabular-nums text-navy">{event.myEntries}</dd>
          </div>
        )}
        <div>
          <dt className="text-body-sm text-n-400">응모 기간</dt>
          <dd className="mt-1 break-words text-body-sm font-medium">
            {formatDate(event.opensAt)} ~ {formatDate(event.closesAt)}
          </dd>
        </div>
      </dl>

      <div className="mt-6">
        <StageAction event={event} stage={stage} />
      </div>
    </>
  )
}

/**
 * 단계별 진입점. **하나만 낸다.**
 *
 * `switch` 로 남기는 것은 단계가 늘었을 때 여기를 반드시 지나가게 하려는 것이다. 조건문을
 * 늘어놓으면 새 단계가 조용히 아무 진입점도 없이 지나간다.
 */
function StageAction({ event, stage }: { event: RaffleEvent; stage: RaffleStage }) {
  switch (stage) {
    case 'BEFORE_OPEN':
      return (
        <>
          {/* 버튼을 감추지 않고 잠근다. 없으면 "이 이벤트는 응모가 안 되나" 로 읽힌다. */}
          <button className={PRIMARY_CTA} disabled type="button">
            응모하기
          </button>
          <p className="mt-2 text-body-sm text-n-400">
            {formatDate(event.opensAt)}부터 응모할 수 있습니다.
          </p>
        </>
      )

    case 'OPEN':
      return (
        <Link className={PRIMARY_CTA} to={raffleEntryPath(event.id)}>
          응모하기
        </Link>
      )

    case 'CLOSED':
      /*
        결과 링크를 주지 않는다. 추첨 전에는 결과 조회가 409 라, 링크를 걸면 사용자를
        오류로 보내게 된다.
      */
      return (
        <p className={BANNER.neutral}>
          응모가 마감되었습니다. 추첨이 끝나면 결과를 확인할 수 있습니다.
        </p>
      )

    case 'DRAWN':
      return (
        <Link className={PRIMARY_CTA} to={raffleResultPath(event.id)}>
          추첨 결과 확인
        </Link>
      )
  }
}
