import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router'

import { ApiError } from '@/app/api/client'
import { toErrorView, type ErrorView } from '@/app/api/errorView'
import { formatDateTime, remainingTime } from '@/app/datetime'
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
 * 응모권 칸을 **아예 그리지 않는다** — `?? 0` 으로 덮으면 화면이 "0장 넣었다" 고 말한다.
 */
export default function RaffleDetailPage() {
  const { id } = useParams<{ id: string }>()
  const [loaded, setLoaded] = useState<Loaded | null>(null)

  /*
    단계 판정과 마감 카운트다운이 함께 쓰는 시각 (S15P21A503-697).

    렌더 중에 `Date.now()` 를 부르지 않는다 — 매 렌더 값이 달라져 판정이 흔들리고
    린터(react/purity)도 그것을 잡는다. 상태로 들고 1초마다 갱신한다.

    🔴 **1초마다 갱신해도 단계는 흔들리지 않는다.** `resolveRaffleStage` 가 `now` 를 쓰는
    곳은 `BEFORE_OPEN` 과 `OPEN` 을 가르는 한 줄뿐이고, 마감은 서버 값을 그대로 따른다
    (그 파일이 이유를 적어 두었다 — 응모의 `CLOSED` 는 조회 시점 파생값이라 지연이 없다).
    그래서 이 타이머가 뒤집을 수 있는 것은 **시작 시각이 되는 순간 잠긴 버튼이 열리는 것**
    하나뿐이고, 그건 뒤집혀야 맞다.
  */
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])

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
            error: toErrorView(cause, '응모 이벤트를 불러오지 못했어요.'),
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

      {state.kind === 'ready' && <DetailBody event={state.event} now={now} />}
    </section>
  )
}

/** 없는 이벤트. **빈 화면을 남기지 않는다** — 돌아갈 길을 준다. */
function MissingEvent() {
  return (
    <div className={`${CARD} text-center`}>
      <h1 className="text-h2 text-navy" id="raffle-detail-title">
        이벤트를 찾을 수 없어요
      </h1>
      <p className="mt-2 break-keep text-body-sm text-n-400">
        주소가 잘못됐거나 더 이상 제공하지 않는 이벤트예요.
      </p>
      <Link className={`${SECONDARY_ACTION} mt-4`} to={ROUTE_PATHS.raffles}>
        응모 목록으로
      </Link>
    </div>
  )
}

/** 남은 시간이 12시간 미만일 때의 글자색. 글자로도 급함이 드러나므로 색만으로 전달하지 않는다. */
const URGENT_TEXT = 'text-failed'

/**
 * 마감까지 남은 시간 한 줄 (S15P21A503-697). 목록 카드와 같은 문구·같은 기준이다.
 *
 * ⚠️ **카운트다운이 0이 되어도 단계를 뒤집지 않는다.** 서버가 아직 `OPEN` 을 주고 있으면
 * 화면도 `OPEN` 이다(`resolveRaffleStage` 주석). 이 줄이 `마감 시각이 지났어요` 로 바뀌는
 * 동안에도 응모 버튼은 살아 있고, 정말 지났다면 서버가 409 로 막는다.
 *
 * 읽을 수 없는 시각에는 아무것도 쓰지 않는다 — 바로 위 `응모 기간` 이 원본을 이미 보여준다.
 */
function ClosingCountdown({ event, now }: { event: RaffleEvent; now: number }) {
  if (event.status !== 'OPEN') return null

  const left = remainingTime(event.closesAt, now)
  if (left.kind === 'unreadable') return null

  const urgent = left.kind === 'remaining' && left.urgent

  return (
    <p
      className={`mt-1 break-keep text-body-sm tabular-nums ${urgent ? URGENT_TEXT : 'text-n-500'}`}
    >
      {left.kind === 'closed' ? '응모 마감 시각이 지났어요' : `응모 마감까지 ${left.duration}`}
    </p>
  )
}

function DetailBody({ event, now }: { event: RaffleEvent; now: number }) {
  const stage = resolveRaffleStage(event, now)

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        {/*
          눈썹 문구(`응모 이벤트`)를 뺐다 (S15P21A503-697). 목록에서 같은 이유로 지웠다 —
          바로 아래 제목과 상품 카드가 이미 그 말을 한다.
        */}
        <h1 className="break-words text-h1" id="raffle-detail-title">
          {event.title}
        </h1>
        {/*
          응모 기간과 마감이 **제목 오른쪽**에 온다 (S15P21A503-697). 상태 칩이 카드 모서리로
          내려가면서 비는 자리이고, 베팅 상세도 제목 오른쪽에 마감·시작 시각을 둔다.

          좁은 화면에서는 제목 아래로 내려오므로 그때는 왼쪽 정렬이다 — 오른쪽으로 붙여 두면
          제목과 축이 어긋난다.
        */}
        <div className="sm:text-right">
          <p className="text-body-sm text-n-400">응모 기간</p>
          <p className="mt-1 break-words text-body-sm font-medium tabular-nums">
            {formatDateTime(event.opensAt)} ~ {formatDateTime(event.closesAt)}
          </p>
          <ClosingCountdown event={event} now={now} />
        </div>
      </div>

      {/*
        `relative overflow-hidden` 이 있어야 모서리 뱃지가 카드의 둥근 모서리 안에 들어온다
        (목록 카드와 같은 조건).
      */}
      <div className={`${CARD} relative mt-6 overflow-hidden`}>
        {/*
          🔴 **시작 전이면 `오픈 예정` 이다** (S15P21A503-697). 서버 `status` 판정에 `opensAt`
          이 들어가지 않아 시작 전 이벤트도 `OPEN` 으로 온다 — 그대로 그리면 아래에서는
          "9월 18일부터 응모할 수 있어요" 라고 말하면서 칩은 `진행 중` 이라고 말한다.
          판정은 이 화면이 이미 하고 있다(`resolveRaffleStage`).

          라임(`openAsAccent`)은 켜지 않는다. 이 화면의 accent 는 `응모하기` 버튼 하나다 (§6).
          목록은 버튼이 없어서 칩이 그 자리를 맡았다.
        */}
        <RaffleStatusChip
          status={event.status}
          beforeOpen={stage === 'BEFORE_OPEN'}
          variant="corner"
        />
        {/*
          당첨 인원을 상품 이름 **옆**에 붙인다 (S15P21A503-697). 아랫줄로 떨어져 있으면
          "무엇을" 과 "몇 명에게" 가 갈라져 확률이 안 읽힌다 — 목록 카드가
          `상품명 · 당첨 3명` 을 한 덩어리로 읽히게 한 것과 같다.
        */}
        {/*
          🔴 **오른쪽에 뱃지만큼 자리를 비운다** (`pr-24`). 모서리 뱃지는 흐름 밖(`absolute`)
          이라 제목을 밀어내지 않는다 — 375px 에서 `추첨 완료` 뱃지가 `· 당첨 3명` 위를
          덮는 것을 확인했다.
        */}
        <h2 className="break-keep pr-24 text-h2 text-navy">
          {event.prize.name}
          <span className="font-normal text-n-400">
            {' · '}당첨 {event.prize.quantity}명
          </span>
        </h2>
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

      {/*
        🔴 **화면에 `엔트리` 라는 말을 쓰지 않는다** (S15P21A503-697). BE 용어라 사용자가
        모른다. `장` 이라는 수량 단위가 **여러 번 넣을 수 있다**는 이 도메인의 핵심 규칙을
        저절로 설명한다. 필드명(`totalEntries`·`entryPrice`·`myEntries`)은 그대로 둔다 —
        목록(S15P21A503-692)과 같은 판단이다.
      */}
      {/*
        🔴 **이 카드에는 견줄 값 둘만 둔다** (S15P21A503-708). 단가는 성격이 다르다 —
        쌓인 것과 내가 넣은 것은 **이 이벤트의 형편**이고 단가는 **가격표**다. 셋을 한 카드에
        담으면 눈이 어느 숫자끼리 견줘야 하는지 한 번 더 판단해야 한다. 단가는 버튼 위로
        내려보냈다.

        **두 값의 크기를 같게 둔다.** 한쪽만 크면 견주는 값이 아니라 주·부로 읽힌다.
      */}
      <dl className={`${CARD} mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3`}>
        <div>
          <dt className="text-body-sm text-n-400">총 쌓인 응모권</dt>
          {/* 자리 구분을 붙인다. 그냥 찍으면 `1240` 이라 자릿수를 눈으로 세야 한다. */}
          <dd className="mt-1 text-metric-md tabular-nums text-navy">
            {event.totalEntries.toLocaleString('ko-KR')}
            <span className="text-body-sm font-normal text-n-500">장</span>
          </dd>
        </div>
        {/* null(비로그인)과 0(로그인·미참여)을 뭉개지 않는다. 모르면 그리지 않는다. */}
        {event.myEntries !== null && (
          <div>
            <dt className="text-body-sm text-n-400">내가 넣은 응모권</dt>
            <dd className="mt-1 text-metric-md tabular-nums text-navy">
              {event.myEntries.toLocaleString('ko-KR')}
              <span className="text-body-sm font-normal text-n-500">장</span>
            </dd>
          </div>
        )}
        {/*
          단가도 이 카드 안이다 (S15P21A503-708). 앞의 둘과 함께 **이 응모의 숫자 셋**이고,
          `내가 넣은 응모권` 오른쪽에 있어야 "내 몫 × 단가" 가 눈앞에서 이어진다.
        */}
        <div>
          <dt className="text-body-sm text-n-400">응모권 1장</dt>
          <dd className="mt-1 text-metric-md tabular-nums text-navy">
            {formatMileage(event.entryPrice)}
            <span className="text-body-sm font-normal text-n-500"> M</span>
          </dd>
        </div>
      </dl>

      {/*
        ⚠️ **진입점을 한 덩어리로 감싼다.** `StageAction` 은 단계에 따라 버튼 하나가 아니라
        버튼 + 안내 문구를 함께 낸다(시작 전). 감싸지 않으면 그 문구가 흐름에서 갈라진다.

        카드에 넣지 않는다 — 카드는 **읽을 것**이고 이 줄은 **할 일**이다.
      */}
      <div className="mt-6 flex flex-col items-start gap-1">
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
          {/* 여백은 감싸는 쪽이 `gap` 으로 준다 — 여기서 `mt-2` 를 또 주면 두 번 벌어진다. */}
          <p className="break-keep text-body-sm text-n-400">
            {formatDateTime(event.opensAt)}부터 응모할 수 있어요.
          </p>
        </>
      )

    case 'OPEN':
      /*
        🔴 **이미 넣은 사람에게는 `추가 응모하기` 다** (S15P21A503-697). 여러 번 넣을 수
        있다는 것이 이 도메인에서 가장 안 알려진 규칙이라, 한 번 넣어 본 사람이 그 말을
        들을 자리에 있다. 목록 카드도 같은 자리에서 같은 말을 한다.

        `null`(비로그인)과 `0`(안 넣음)은 `응모하기` 그대로다 — `추가` 는 **앞서 넣었다는
        주장**이라 모르는 사람에게 쓸 수 없다.
      */
      return (
        <Link className={PRIMARY_CTA} to={raffleEntryPath(event.id)}>
          {event.myEntries !== null && event.myEntries > 0 ? '추가 응모하기' : '응모하기'}
        </Link>
      )

    case 'CLOSED':
      /*
        결과 링크를 주지 않는다. 추첨 전에는 결과 조회가 409 라, 링크를 걸면 사용자를
        오류로 보내게 된다.
      */
      return (
        <p className={`${BANNER.neutral} break-keep`}>
          응모가 마감됐어요. 추첨이 끝나면 결과를 확인할 수 있어요.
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
