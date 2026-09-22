import { useCallback, useEffect, useRef, useState } from 'react'

import { formatDateTime } from '@/app/datetime'
import { formatBalance } from '@/features/auth'

import { formatSignedPoint, percent } from '../lib/formatMetric'
import { getTeamColor, getTeamFullName, getTeamLogo } from '../lib/teamInfo'
import type { RankingRow } from '../model/types'
import { MemberCard } from './MemberCard'
import { RecentForm } from './RecentForm'

/** 구단을 모를 때의 테두리 색. 색을 지어내지 않고 잉크색으로 둔다. */
const FALLBACK_RING = '#1F3355'

/**
 * 카드가 화면 밖으로 내려가는 시간(ms).
 *
 * ⚠️ `index.css` 의 `.sheet-sink` 길이와 **같아야 한다.** 짧으면 다 내려가기 전에
 * 언마운트돼 카드가 중간에서 사라지고, 길면 빈 화면을 그만큼 붙들고 있는다.
 */
const LEAVE_MS = 260

/**
 * 순위표에서 한 명을 눌렀을 때 뜨는 **선수 카드**.
 *
 * ## 왜 필요한가
 *
 * 순위표는 지금 선택한 지표 하나만 보여 준다. 그래서 *"이 사람은 어떤 사람인가"* 에는 답하지
 * 못했다 — 적중률 1위가 **많이 걸어서 얻은 것인지 적게 걸고 잘한 것인지**, 요즘 오르는
 * 중인지 식은 중인지 알 수 없었다.
 *
 * ## 🔴 나열하지 않는다 — **층을 나눈다**
 *
 * 처음엔 9칸짜리 격자에 값을 죽 늘어놓았다. 정보는 다 있는데 **어디부터 봐야 하는지가 없어서**
 * 표를 하나 더 만든 것과 같았다. 게임의 선수 카드가 그렇게 생기지 않은 데는 이유가 있다 —
 * 능력치에 **등급**이 있고, 그 등급이 크기와 자리로 먼저 보인다.
 *
 * 네 층으로 갈랐다.
 *
 * | 층 | 담는 것 | 왜 이 자리 |
 * |---|---|---|
 * | 머리 | 아바타 · 이름 · 순위 · 구단 · 최근 폼 | 누구인지가 먼저다. 한 줄에 모아 첫눈에 읽힌다 |
 * | 주 능력치 | 적중률(게이지) · 수익률 | **이 둘로 평가받는다.** 가장 크고, 각자 상자를 갖는다 |
 * | 규모 | 순수익 · 투입 · 평균 베팅 | 성적을 해석하는 배경. 한 줄로 묶어 주 능력치와 층을 가른다 |
 * | 이력 | 가입 | 곁들이는 값. 가장 작고 맨 아래 |
 *
 * 적중률에만 게이지를 단다. **0~100% 로 끝이 정해진 유일한 값**이라 막대가 뜻을 갖는다 —
 * 수익률은 위가 열려 있어(141.7% 도 나온다) 막대 길이가 아무것도 말하지 못한다.
 *
 * ## 껍데기는 `RewardDialog` 와 같은 방식이다
 *
 * `<dialog>` 엘리먼트 대신 `role="dialog"` 를 쓴 div 다. 저장소에 이미 그 방식이 있고
 * (`features/landing/components/RewardDialog.tsx`), 한 저장소에 두 가지 모달 구현을 두지
 * 않는다. 닫기는 **Esc · 바깥 클릭 · 오른쪽 위 ×** 셋 다 된다.
 *
 * ## 🔴 닫는 길이 셋인데 **모션은 하나**여야 한다
 *
 * 부모가 `selected` 를 지우면 이 컴포넌트는 그 자리에서 언마운트된다 — 나가는 모션을 걸
 * 틈이 없다. 그래서 **닫기 요청을 이 안에서 한 번 받는다**: `closing` 을 세워 카드를
 * 내려보내고, 다 내려간 뒤에 `onClose` 를 부른다.
 *
 * 셋 다 `requestClose` 하나를 거치므로, ×로 닫든 바깥을 누르든 Esc 를 누르든 같은 모션이
 * 나온다. 길이 늘어도 분기가 늘지 않는다.
 */
export function MemberDetailDialog({ row, onClose }: { row: RankingRow; onClose: () => void }) {
  const [closing, setClosing] = useState(false)
  const requestClose = useCallback(() => setClosing(true), [])

  /*
    🔴 `onClose` 는 부모가 렌더마다 새로 만드는 화살표 함수라 타이머 효과의 의존성에 넣을
    수 없다 — 그 사이 부모가 한 번만 다시 그려도 타이머가 처음부터 다시 시작해, 카드가
    내려간 자리에 빈 막만 남는다. 거울에 담아 두고 타이머에서 읽는다.
  */
  const latestClose = useRef(onClose)
  useEffect(() => {
    latestClose.current = onClose
  })

  useEffect(() => {
    if (!closing) return

    const timer = setTimeout(() => latestClose.current(), LEAVE_MS)
    return () => clearTimeout(timer)
  }, [closing])

  // Esc 로 닫는다. 열려 있는 동안만 듣는다.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') requestClose()
    }
    addEventListener('keydown', onKeyDown)
    return () => removeEventListener('keydown', onKeyDown)
  }, [requestClose])

  const teamColor = getTeamColor(row.supportedTeam) ?? FALLBACK_RING
  const logo = getTeamLogo(row.supportedTeam)

  return (
    <div
      aria-labelledby="member-detail-title"
      aria-modal="true"
      className={`fixed inset-0 z-(--z-modal) flex items-center justify-center bg-navy/40 p-4 ${
        closing ? 'scrim-out' : 'scrim-in'
      }`}
      onClick={requestClose}
      role="dialog"
    >
      {/* 바깥 클릭으로 닫으므로 안쪽 클릭은 막는다. 안 막으면 내용을 누를 때마다 닫힌다. */}
      <div
        className={`relative w-full max-w-read overflow-hidden rounded-xl bg-n-0 shadow-overlay ${
          closing ? 'sheet-sink' : 'sheet-rise'
        }`}
        onClick={(event) => {
          event.stopPropagation()
        }}
      >
        {/*
          닫기 — **오른쪽 위 ×**.

          카드 맨 아래 `닫기` 버튼이던 때는, 스크롤이 필요한 높이에서 닫으려면 끝까지
          내려가야 했다. 모달을 닫는 일은 내용과 상관없으므로 **내용 밖 고정 자리**에 있어야
          한다.

          흰 바탕 위라 글리프만 두면 된다 — 저장소의 다른 닫기와 같은 모양이다
          (`LoginInvitePanel`).
        */}
        <button
          aria-label="닫기"
          className="absolute top-3 right-4 z-10 rounded-sm px-2 text-h4 leading-none text-n-300 outline-none hover:text-navy focus-visible:ring-3 focus-visible:ring-navy"
          onClick={requestClose}
          type="button"
        >
          <span aria-hidden="true">×</span>
        </button>

        <div className="px-8 pt-8 pb-8">
          {/*
            머리 — **아바타를 왼쪽에 두고 이름·순위·구단을 그 옆에** 세운다.

            🔴 구단 색 배너를 걷어냈다. 카드 꼭대기를 가로지르는 색 띠는 이 카드에서 가장 큰
            면인데, **그 면이 말하는 것은 소속 하나뿐**이었다. 제일 큰 자리를 가장 작은
            정보가 차지하고 있었던 셈이고, 그 아래 진짜 내용(적중률·수익률)은 띠에 밀려
            아래로 내려가 있었다.

            소속은 **아바타 테두리와 로고**가 말한다. 색이 필요한 만큼만 남고, 아낀 높이는
            능력치가 가져간다.

            한 줄에 모으면 *"누구"* 가 한 덩어리로 읽힌다 — 아바타·이름·등수·구단이 세로로
            흩어져 있던 때는 눈이 네 번 멈췄다.
          */}
          <div className="flex items-center gap-5">
            {/*
              🔴 **선수 카드다** (S15P21A503-858). 동그란 아바타였던 자리인데, 카드 NFT 를
              원으로 자르면 프로필 사진 한 장으로 읽혀 *"내 선수 카드"* 라는 성격이 사라진다.

              위 주석의 *"소속은 아바타 테두리와 로고가 말한다"* 는 그대로다 — 테두리가
              카드 **밑단 선**으로 옮겨졌을 뿐이고, 로고는 카드 안과 이름 옆에 그대로 있다.
            */}
            <MemberCard
              cardImageCid={row.cardImageCid}
              nickname={row.nickname}
              size="lg"
              team={row.supportedTeam}
            />

            <div className="min-w-0 flex-1">
              <h2 className="truncate text-h2 text-navy" id="member-detail-title">
                {row.nickname}
              </h2>
              <p className="mt-1 flex items-center gap-1.5 text-body-sm text-n-400">
                {/*
                  순위 배지는 **네이비**다. 구단 색으로 칠하면 흰 글자 대비가 팀마다
                  3.37(한화)에서 21(KT)까지 벌어져, 어떤 팀에서는 등수가 안 읽힌다.
                */}
                <span className="rounded-sm bg-navy px-1.5 py-0.5 text-n-0 tabular-nums">
                  {row.rank}위
                </span>
                {row.supportedTeam !== null && (
                  <>
                    {/*
                      🔴 `object-contain` 을 빼면 로고가 눌린다. 정사각은 두산 하나뿐이고
                      SSG 는 1.69:1 이라 41% 찌그러진다.
                    */}
                    {logo !== undefined && (
                      <img alt="" className="h-4 w-4 object-contain" src={logo} />
                    )}
                    <span className="truncate">{getTeamFullName(row.supportedTeam)}</span>
                  </>
                )}
              </p>
            </div>

            {/*
              🔴 최근 폼을 **이 줄 오른쪽**에 둔다. 전에는 카드 맨 아래 가입일 옆이었는데,
              거기는 곁들이는 값들의 자리라 *"요즘 어떤가"* 라는 물음이 이력 속에 묻혔다.
              누구인지 말하는 줄에 붙여 두면 이름·순위·구단과 함께 **한눈에** 들어온다.

              닫기 ×와 세로로 겹치지 않게 **아래쪽에 붙인다**(`self-end`). 가운데 정렬이면
              80px 아바타의 중간 높이라 ×의 바로 아래에 걸린다.
            */}
            <span className="flex shrink-0 items-center gap-2 self-end text-body-sm text-n-400">
              최근 5경기
              <RecentForm form={row.recentForm} />
            </span>
          </div>

          {/* 주 능력치 — 이 둘로 평가받는다. 각자 상자를 갖고 가장 크다. */}
          <div className="mt-6 grid grid-cols-2 gap-4">
            <div className="rounded-lg bg-n-25 p-5">
              <p className="text-body-sm text-n-400">적중률</p>
              <p className="mt-1 text-metric-lg tabular-nums text-navy">{percent(row.hitRate)}</p>
              <HitGauge color={teamColor} rate={row.hitRate} />
              <p className="mt-2 text-body-sm tabular-nums text-n-400">
                {row.hitBets} / {row.settledBets}건 적중
              </p>
            </div>

            <div className="rounded-lg bg-n-25 p-5">
              <p className="text-body-sm text-n-400">수익률</p>
              <p className="mt-1 text-metric-lg tabular-nums text-navy">{percent(row.roi)}</p>
              {/*
                게이지를 달지 않는다. 수익률은 위가 열려 있어(141.7% 도 나온다) 막대 길이가
                아무 뜻이 없다. 대신 그 결과인 순수익을 같은 상자에 둔다.
              */}
              <p className="mt-4 text-body-sm text-n-400">순수익</p>
              <p className="text-metric-sm tabular-nums text-navy">
                {formatSignedPoint(row.netProfitPoint)}
              </p>
            </div>
          </div>

          {/* 규모 — 성적을 해석하는 배경. 한 줄로 묶어 위와 층을 가른다. */}
          <dl className="mt-4 grid grid-cols-3 gap-4 rounded-lg border border-n-100 px-5 py-4">
            <Field label="투입" value={`${formatBalance(row.stakedPoint)}P`} />
            <Field label="평균 베팅" value={`${formatBalance(row.avgStakePoint)}P`} />
            <Field label="연속 적중" value={row.streak === 0 ? '없음' : `${row.streak}연속`} />
          </dl>

          {/* 이력 — 곁들이는 값. 가장 작고 맨 아래다. */}
          <p className="mt-4 text-right text-body-sm tabular-nums text-n-400">
            {formatDateTime(row.joinedAt)} 가입
          </p>
        </div>
      </div>
    </div>
  )
}

/**
 * 적중률 막대.
 *
 * 🔴 **`null` 이면 그리지 않는다.** `null` 은 "판정할 것이 없다" 이고 `0` 은 "다 틀렸다" 다.
 * 빈 막대를 그리면 둘이 같아 보인다 — 서버가 두 값을 나눠 주는 이유를 화면에서 지우는 셈이다.
 */
function HitGauge({ rate, color }: { rate: number | null; color: string }) {
  if (rate === null) return null

  return (
    <span aria-hidden="true" className="mt-3 block h-2 rounded-full bg-n-100">
      <span
        className="block h-2 rounded-full"
        style={{ width: `${Math.round(rate * 100)}%`, backgroundColor: color }}
      />
    </span>
  )
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-body-sm text-n-400">{label}</dt>
      <dd className="mt-0.5 text-metric-sm tabular-nums text-navy">{value}</dd>
    </div>
  )
}
