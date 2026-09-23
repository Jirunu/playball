import { useEffect, useRef, useState } from 'react'

import { CARD_IMAGE_WIDTH } from '@/features/nft-cards'

import { getTeamColor, getTeamFullName, getTeamLogo } from '../lib/teamInfo'
import type { RankingRow, RankingStats, UiTabType } from '../model/types'
import { MemberAvatar } from './MemberAvatar'

/**
 * 시상 3색 — **금 · 은 · 동**.
 *
 * 🔴 **디자인 토큰이 아니다.** `@theme` 에 올리지 않고 이 파일 상수로 둔다. 브랜드 팔레트는
 * 네이비(잉크) + 라임(신호)이고, 시상 색은 구단 색과 같은 성격 — *우리가 고르는 색이 아니라
 * 이미 뜻이 정해져 있는 색* — 이라 팔레트를 늘릴 이유가 없다 (`teamColor.ts` 가 구단 색을
 * 토큰에서 뺀 것과 같은 근거).
 *
 * ## 🔴 처음 값은 **흰 바탕에서 안 보였다**
 *
 * 은을 `#BFC7D1` 로 잡았는데 그게 `n-200`(#DDE3EA) 과 거의 같은 회색이라, 카드 위에서
 * 고리가 있는지조차 알기 어려웠다. 금도 `#E8B647` 로 옅어 위계가 서지 않았다.
 *
 * 지금 값은 **흰 바탕 기준으로 다시 잡았다.** 셋을 나란히 놓았을 때 색상(노랑–회청–주황)과
 * 명도가 모두 갈린다. 면에 글자를 얹지 않으므로(리본을 없앴다) 대비 하한에 매이지 않고
 * 진하게 갈 수 있다.
 *
 * `glow` 는 후광 전용이라 **`face` 보다 훨씬 밝게** 잡았다. 고리와 같은 색을 쓰면 빛이
 * 아니라 두꺼운 테두리로 보인다 — 빛은 원래 물체보다 밝다. 투명도를 붙이지 않은 `r, g, b`
 * 문자열인 이유는, 후광이 한 색이 아니라 **여러 단계로 옅어지는 그라데이션**이라 같은 색에
 * 서로 다른 투명도를 여러 번 얹어야 하기 때문이다.
 */
const MEDALS = {
  1: { face: '#E3A81E', edge: '#9C7208', hi: '#FFF0B8', glow: '255, 224, 130', peak: 0.8 },
  2: { face: '#9AA6B4', edge: '#5E6975', hi: '#F4F7FA', glow: '214, 226, 238', peak: 0.5 },
  3: { face: '#C0733A', edge: '#7A4318', hi: '#F2C79C', glow: '245, 186, 130', peak: 0.5 },
} as const

/**
 * 메달 고리의 **유광**.
 *
 * 🔴 `box-shadow` 로는 못 만든다. 그림자는 단색만 받으므로 아무리 겹쳐도 **납작한 띠**다.
 * 그래서 고리를 그림자가 아니라 **실제 요소**로 바꾸고, 원뿔 그라데이션(`conic-gradient`)을
 * 깔아 그 위에 아바타를 얹는다 — 고리의 padding 만큼이 테두리로 보인다.
 *
 * 원뿔인 이유는 금속의 광택이 **각도에 따라** 달라지기 때문이다. 선형 그라데이션은 한
 * 방향으로만 밝아져 원형 테두리에서는 위아래만 빛나고 좌우가 죽는다. 어두움–바탕–하이라이트를
 * 한 바퀴에 **두 번** 반복해 두 군데서 반짝이게 했다 — 한 번이면 반쪽만 빛나 기울어 보인다.
 */
function sheen(medal: (typeof MEDALS)[1 | 2 | 3]): string {
  const { face, edge, hi } = medal
  return `conic-gradient(from 212deg, ${edge} 0deg, ${face} 38deg, ${hi} 76deg, ${face} 124deg, ${edge} 172deg, ${face} 214deg, ${hi} 268deg, ${face} 314deg, ${edge} 360deg)`
}

/**
 * 메달 후광의 그라데이션.
 *
 * ## 🔴 **평평한 구간을 두지 않는다**
 *
 * 처음에는 *"고리 끝까지 꽉 찬 색, 거기서부터 투명"* 이었다. 정지 상태에서는 맞았는데,
 * 맥박으로 **면이 커지면 그 꽉 찬 구간이 고리 밖으로 밀려 나와** 뿌리에 짙은 띠가 생겼다.
 * 빛이 숨쉬는 것이 아니라 노란 고리가 하나 더 생겼다 사라지는 꼴이었다.
 *
 * 중심에서 바깥까지 **쉬지 않고 옅어지게** 하면 어느 배율에서든 고리 끝에 오는 값이
 * 완만하게만 달라진다. 안쪽은 어차피 메달에 가려 보이지 않으므로 낭비도 아니다.
 *
 * @param rgb 투명도 없는 `r, g, b` 문자열
 * @param peak 중심의 진하기. 2·3등은 낮춰 은은하게 둔다
 */
function halo(rgb: string, peak: number): string {
  return [
    `radial-gradient(closest-side`,
    `rgba(${rgb}, ${peak}) 0%`,
    `rgba(${rgb}, ${(peak * 0.62).toFixed(2)}) 48%`,
    `rgba(${rgb}, ${(peak * 0.28).toFixed(2)}) 74%`,
    `rgba(${rgb}, 0) 100%)`,
  ].join(', ')
}

/**
 * 값 글자를 두르는 **흰 후광**.
 *
 * ## 🔴 `backdrop-filter` 를 버린 이유 — 조상의 `opacity` 가 흐림을 죽인다
 *
 * 전에는 글자 뒤에 `backdrop-blur` 를 깐 면을 뒀다. 그런데 시상대가 들어오는 동안
 * **처음엔 흐림 없이 그려졌다가 끝나는 순간 짙어졌다.**
 *
 * 조건을 하나씩 떼어 재현했다. 조상에 `transform` 만 주면 흐림이 살아 있고, **`opacity`
 * 를 1 미만으로 주는 순간 죽는다.** `opacity < 1` 이 Backdrop Root 를 만들기 때문이다 —
 * 그 안에서는 `backdrop-filter` 가 걸러 낼 배경이 사라진다. 들어오는 모션이 투명도를
 * 0 → 1 로 올리므로, 모션이 끝나 `opacity` 가 1 이 되는 순간 흐림이 되살아나 툭 짙어진다.
 *
 * 조상 투명도를 건드리는 한 어떤 구조로도 못 피한다. 흐림을 쓰지 않는 것이 답이다.
 *
 * ## 후광이 오히려 낫다
 *
 * 면으로 덮던 때는 **고리 아랫부분과 월계수 잎까지 같이 지웠다** — 고리가 바닥에서 잘려
 * 보였다. 후광은 글자 모양을 따라가므로 가릴 것만 정확히 가린다. 무엇보다 순수한 칠이라
 * 합성 단계와 무관하고, 어느 프레임에서나 똑같이 그려진다.
 *
 * 다섯 겹인 것은 **한 겹으로는 경계가 보이기** 때문이다. 반경을 4 → 30 으로 벌려 겹치면
 * 글자에 붙을수록 짙고 멀어질수록 옅은 자연스러운 감쇠가 된다.
 */
const VALUE_GLOW = [4, 8, 14, 22, 30].map((radius) => `0 0 ${radius}px var(--color-n-0)`).join(', ')

/**
 * 1등 후광이 고리 밖으로 뻗는 거리(px)와, 맥박이 그것을 키우는 최대 배율.
 *
 * ⚠️ `HALO_PEAK` 는 `index.css` 의 `@keyframes podium-halo` 최대 배율과 **같아야 한다.**
 * 한쪽만 고치면 아래 `CARD_TOP` 계산이 틀어져 빛이 카드를 뚫는다.
 */
const HALO_REACH_FIRST = 56
const HALO_PEAK = 1.2

/**
 * 카드 위 여백(px).
 *
 * 🔴 **빛이 카드를 뚫지 않을 만큼 벌어야 한다.** `pt-8`(32px)이던 때는 정지 상태에서도
 * 8px, 맥박 최대에서는 34px 이 카드 위로 삐져나왔다.
 *
 * 필요한 값은 `56 × 1.2 ≈ 68px` 이다. 자리 버튼(`pt-2`)과 메달 묶음(`mt-2`)이 16px 를
 * 벌어 주므로 카드는 나머지를 대면 된다 — 여유를 4px 붙여 56 으로 둔다.
 */
const CARD_TOP = Math.ceil(HALO_REACH_FIRST * HALO_PEAK) - 16 + 4

/**
 * 옛 시상대가 빠져나가는 시간(ms).
 *
 * ⚠️ `index.css` 의 `.podium-drop-leave` · `.podium-flip-leave` 길이와 **같아야 한다.**
 * 여기가 짧으면 나가는 중에 내용이 바뀌고, 길면 빈 자리가 그만큼 남는다.
 */
const EXIT_MS = 260

/** 구단을 모를 때의 밑단 색. 색을 지어내지 않고 중립 선으로 둔다. */
const FALLBACK_LINE = 'var(--color-n-200)'

/**
 * 상위 3인 시상대.
 *
 * ## 세 가지가 동시에 순위를 말한다
 *
 * | 수단 | 어떻게 |
 * |---|---|
 * | 메달 색 | 고리가 금·은·동으로 갈린다 |
 * | 크기와 높이 | 1등만 크고 위에 있다 |
 * | 월계관 | **1등에게만** 두른다 — 이 화면에서 단 한 번 쓰는 표식이다 |
 *
 * 🔴 **2등과 3등은 완전히 같은 높이**다. 어긋난 자리가 하나뿐이라야 "1등이 올라가 있다" 로
 * 읽힌다 — 셋이 제각각이면 그냥 정렬이 틀린 것으로 보인다.
 *
 * ## 구단은 밑단의 선이 말한다
 *
 * 한때 고리를 메달색·구단색 두 겹으로 둘렀는데, 두 색이 붙어 있으니 **어느 쪽이 순위고
 * 어느 쪽이 소속인지** 알 수 없었고 메달 위계도 그만큼 묻혔다. 소속은 아래로 내렸다 —
 * 위(고리)는 순위, 아래(선)는 소속으로 층을 나눈다.
 *
 * ## 라임을 쓰지 않는다
 *
 * *라임 면적 5~8% · 화면당 라임 면 1개* (`design-system.md`) 인데 이 화면에는 라임을 원하는
 * 자리가 둘이다 — **1등**과 **나**. 둘 다 칠하면 같은 색이 두 가지를 뜻하게 된다. 라임은
 * `MyStandingCard` 가 가져간다. 1등은 여기서 이미 네 번 말하지만, **100행 중 내 자리는
 * 다른 단서가 없기** 때문이다.
 */
export function Podium({
  items,
  metric,
  swapKey,
  formatMetric,
  metricLabel,
  onSelect,
}: {
  items: RankingRow[]
  metric: UiTabType
  /**
   * 지금 그리는 판의 딱지(`지표|기간`).
   *
   * 🔴 **지표만으로는 부족하다.** 이 값이 바뀔 때 시상대가 들고 나는데, 판은 지표뿐 아니라
   * **기간으로도 갈린다** — 일간↔주간을 옮기면 사람도 숫자도 다른 판인데 지표는 그대로다.
   * 한때 `metric` 을 그대로 썼다가 기간 전환에서만 숫자가 툭 바뀌었다.
   */
  swapKey: string
  formatMetric: (row: RankingStats) => string
  metricLabel: string
  /** 자리를 누르면 그 회원을 넘긴다 — 화면이 간략 프로필을 띄운다 */
  onSelect: (row: RankingRow) => void
}) {
  /*
    🔴 **탭이 바뀌면 옛 것을 먼저 내보낸다.**

    목록은 FLIP 으로 부드럽게 바뀌는데 시상대만 뚝 갈렸다. 화면에서 가장 큰 덩어리가
    순간이동하니 전환 전체가 끊긴 것처럼 보였다.

    `shown` 은 **지금 그리고 있는 판**이다. 들어온 `swapKey` 와 다르면 `leaving` 이 되어
    옛 판이 빠져나가고, 다 빠진 뒤에야 갈아 끼운다 — 그때 `key` 가 바뀌어 들어오는 모션이
    처음부터 재생된다.

    ## 🔴 판은 **한 묶음**이다

    처음엔 `metric` 과 `items` 만 붙들고 `formatMetric` · `metricLabel` 은 들어온 prop 을
    그대로 썼다. 그래서 **나가는 고리에 새 탭의 숫자가 찍혔다** — 행은 옛것인데 서식만
    새것이라, 탭을 누른 순간 숫자가 한 번 바뀌고 200ms 뒤 교체되며 또 바뀌었다. 한 번의
    전환에 값이 두 번 갈리니 어느 쪽이 진짜인지 알 수 없었다.

    네 값을 **한 객체로 묶어** 통째로 갈아 끼운다. 섞일 조합 자체가 없어진다.

    갱신은 **타이머 안에서만** 한다. 효과에서 곧바로 `setState` 하면 렌더가 연달아 돌고
    (`react(set-state-in-effect)`), 렌더 중에 ref 를 읽으면 `react(refs)` 에 걸린다 —
    둘 다 피하려면 상태를 한 번, 그것도 비동기로만 건드려야 한다.

    같은 탭 안에서 값만 갱신될 때는 들어온 prop 을 그대로 그리므로 모션이 없다. 30초마다
    시상대가 내려앉으면 가만히 두라고 만든 기능이 오히려 방해가 된다.

    ⚠️ 나가는 `EXIT_MS` 동안 보여 주는 것은 **이 탭에 들어올 때 받은 값**이다. 머무는
    사이 갱신이 있었다면 그 순간만 옛 숫자다 — 떠나는 화면이라 그 복잡함을 떠안지 않았다.
  */
  const [shown, setShown] = useState({ swapKey, metric, items, formatMetric, metricLabel })
  const leaving = shown.swapKey !== swapKey

  /*
    🔴 최신 prop 을 담아 두는 거울.

    `formatMetric` 은 부모가 렌더마다 새로 만드는 함수라 효과의 의존성에 넣을 수 없다 —
    넣으면 렌더가 한 번 더 돌 때마다 타이머가 처음부터 다시 시작해, 나가는 모션이 끝나도
    교체가 일어나지 않는다. 거울은 **효과에서 쓰고 타이머에서 읽을** 뿐 렌더 중에는
    건드리지 않는다.
  */
  const latest = useRef({ swapKey, metric, items, formatMetric, metricLabel })
  useEffect(() => {
    latest.current = { swapKey, metric, items, formatMetric, metricLabel }
  })

  /*
    🔴 의존성에 **`swapKey` 도 있어야 한다.**

    `leaving` 하나만 보면, 그것이 true 를 유지한 채 `swapKey` 만 바뀌는 전환(A→B 로 나가는
    도중에 C 로 옮기는 경우)에서 **새 타이머가 걸리지 않는다.** 그 사이 기존 타이머가 한 박자
    옛 값으로 갱신하면 `leaving` 이 true 인 채로 굳고, `.podium-drop-leave` 는 `forwards` 라
    **시상대가 투명한 채 영영 안 돌아온다.**

    `swapKey` 를 넣으면 목표가 바뀔 때마다 타이머가 다시 걸려 그 막다른 길이 사라진다.
  */
  useEffect(() => {
    if (!leaving) return

    // 🔴 `setTimeout` 안이라 동기 setState 가 아니다 — 렌더가 연달아 돌지 않는다.
    const timer = setTimeout(() => setShown(latest.current), EXIT_MS)
    return () => clearTimeout(timer)
  }, [leaving, swapKey])

  // 나가는 중에는 **들어올 때 받은 판**을, 아니면 지금 들어온 그대로를 그린다.
  const view = leaving ? shown : { swapKey, metric, items, formatMetric, metricLabel }

  const [first, second, third] = view.items

  if (first === undefined) return null

  return (
    <section
      aria-labelledby="podium-heading"
      className="rounded-lg border border-n-100 bg-n-0 px-6 pb-8 shadow-raised"
      style={{ paddingTop: CARD_TOP }}
    >
      {/*
        제목을 **화면에는** 두지 않는다. 지금 어느 지표인지는 바로 위 탭이 눌린 상태로
        말하고 있고, 값 아래에 이름·순위·구단이 이어져 무엇을 보는 판인지 모를 수가 없다.

        🔴 `sr-only` 로는 남긴다. 랜드마크에 이름이 없으면 스크린리더에서 그냥 "구역" 이라
        불려, 건너뛸지 들어갈지 판단할 근거가 사라진다.
      */}
      <h2 className="sr-only" id="podium-heading">
        {view.metricLabel} 상위 {view.items.length}명
      </h2>

      {/*
        🔴 `items-stretch` 다. 세 자리의 **바닥이 한 줄에 맞아야** 밑단 선이 같은 높이에
        선다. `items-start` 였을 때는 2·3등이 `mt-16` 만큼 내려가 있어 선도 그만큼 내려갔다.

        늘어난 높이는 각 자리 안에서 **이름 위**가 흡수한다(`PodiumSeat` 의 `mt-auto`).
        그래야 이름·구단·보조 지표·밑단 선이 세 자리에서 같은 간격으로 서고, 어긋나는 것은
        아바타 높이뿐이 된다.
      */}
      {/*
        🔴 **줄 자체는 움직이지 않는다.** 한때 이 `div` 에 모션을 걸어 세 자리를 통째로
        내렸는데, 그러면 밑단 선까지 따라 출렁여 카드가 헐거워 보였다. 움직임은 부위별로
        자리 안에서 일어난다 (`PodiumSeat` 참고).

        `key` 가 바뀌면 안쪽 모션이 처음부터 다시 재생된다.
      */}
      <div className="flex items-stretch justify-center gap-4" key={view.swapKey}>
        {second !== undefined && (
          <PodiumSeat
            leaving={leaving}
            metric={view.metric}
            metricLabel={view.metricLabel}
            onSelect={onSelect}
            place={2}
            row={second}
            value={view.formatMetric(second)}
          />
        )}
        <PodiumSeat
          leaving={leaving}
          metric={view.metric}
          metricLabel={view.metricLabel}
          onSelect={onSelect}
          place={1}
          row={first}
          value={view.formatMetric(first)}
        />
        {third !== undefined && (
          <PodiumSeat
            leaving={leaving}
            metric={view.metric}
            metricLabel={view.metricLabel}
            onSelect={onSelect}
            place={3}
            row={third}
            value={view.formatMetric(third)}
          />
        )}
      </div>
    </section>
  )
}

/**
 * 시상대 한 자리 — (월계관) · 아바타 · 값 · 이름 · 구단 선.
 *
 * 글줄은 전부 고정 높이 칸이다. 이름이 길거나 구단이 없어도 칸이 자리를 지켜 **2등과 3등의
 * 줄이 정확히 같은 높이**에 선다.
 *
 * ## 🔴 탭이 바뀔 때 **부위마다 다르게** 움직인다
 *
 * | 부위 | 어떻게 |
 * |---|---|
 * | 메달 묶음 (고리 · 월계관 · 값) · 이름 줄 · 보조 지표 | 아래로 빠져 사라지고, 새것이 위에서 내려온다 |
 * | 밑단 선 | 제자리에서 뒤집히며 구단 색이 갈린다 |
 *
 * **사람을 가리키는 것은 전부 같이 움직인다.** 고리·값·이름·기록은 한 사람을 말하는 한
 * 덩어리라, 하나만 다르게 움직이면 갈라져 보인다. 제자리에서 도는 것은 **소속만** 말하는
 * 밑단 선 하나뿐이다 — 그 칸은 자리가 고정이고 안의 색만 갈리므로 회전이 맞다.
 */
function PodiumSeat({
  row,
  place,
  value,
  metricLabel,
  metric,
  leaving,
  onSelect,
}: {
  row: RankingRow
  place: 1 | 2 | 3
  value: string
  metricLabel: string
  metric: UiTabType
  /** 이 판이 빠져나가는 중인가 — 들고 남의 방향을 가른다 */
  leaving: boolean
  onSelect: (row: RankingRow) => void
}) {
  const isFirst = place === 1
  const medal = MEDALS[place]
  const drop = leaving ? 'podium-drop-leave' : 'podium-drop-enter'
  const flip = leaving ? 'podium-flip-leave' : 'podium-flip-enter'

  /*
    🔴 **치수를 한 곳에 모은다.** Tailwind 클래스로 아바타 크기를 따로 적어 두면, 고리
    두께나 후광 범위를 고칠 때 한쪽만 바뀌어 빛이 고리에서 떠 버린다 — 실제로 그렇게
    벌어져 있었다.
  */
  const avatarSize = isFirst ? 128 : 96
  const ringWidth = isFirst ? 8 : 6
  /*
    빛이 고리 밖으로 뻗는 거리(px).

    🔴 **이 값이 곧 "빛의 길이" 다.** 맥박의 배율만 키우면 짧은 빛이 빠르게 커졌다 작아져
    번쩍이는 것으로 보인다. 길이 자체를 늘려야 퍼져 나가는 것으로 읽힌다.

    1등은 34 → 56 으로 늘렸다. 덤으로 고리 끝에 오는 색이 진해진다 — 같은 그라데이션이라도
    면이 크면 고리 끝이 더 안쪽(중심 쪽) 비율에 놓이기 때문이다. 투명도를 안 건드리고도
    밝아지는 이유다.
  */
  const haloReach = isFirst ? HALO_REACH_FIRST : 14

  /** 구단 색은 **밑단 선에만** 쓴다 (고리에서 뺀 이유는 아래 주석 참고). */
  const teamLine = getTeamColor(row.supportedTeam) ?? FALLBACK_LINE
  const logo = getTeamLogo(row.supportedTeam)
  const teamName = getTeamFullName(row.supportedTeam)

  return (
    /*
      🔴 1등만 제자리, 2·3등은 같은 값만큼 내린다. 어긋난 자리가 하나라야 의도로 읽힌다.

      **자리 전체가 버튼이다** — 목록의 행과 같은 규칙이다. 이름에만 걸면 표적이 작고,
      무엇보다 눌러 볼 수 있다는 것 자체가 안 보인다.
    */
    <button
      className={`podium-seat flex w-64 flex-col items-center rounded-lg px-2 pt-2 outline-none focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2 ${
        isFirst ? '' : 'mt-16'
      }`}
      onClick={() => onSelect(row)}
      type="button"
    >
      {/*
        🔴 등수를 **여기에** 싣는다. 화면에서는 자리와 메달이 등수를 말하지만 그건 눈으로만
        읽히는 정보라, 지우고 나면 스크린리더에는 아무 단서가 남지 않는다.
      */}
      <span className="sr-only">
        {place}위 {row.nickname} 상세 보기
      </span>

      {/*
        🔴 들고 나는 층을 **호버로 떠오르는 층과 분리한다.**

        둘 다 `transform` 을 쓰는데 한 요소에 애니메이션을 두 개 걸 수는 없다 — 나중 것이
        앞의 것을 덮는다. 바깥이 들고 남을, 안쪽(`.podium-badge`)이 떠오름을 맡으면 두
        변환이 곱해져 서로를 지우지 않는다.

        값(숫자)은 이 안에 있다. 그래서 **고리와 한 몸으로** 내려오고 함께 빠져나간다 —
        따로 두면 숫자만 먼저 갈려 어느 판의 값인지 알 수 없게 된다.
      */}
      <span className={`mt-2 inline-block ${drop}`}>
        <span className="podium-badge relative inline-block">
          {/*
          월계관은 **1등에게만** 두른다. 이 화면에서 단 한 번 쓰는 표식이라, 있는 자리가
          곧 1등이다. 자리를 차지하지 않도록 `absolute` 로 띄운다 — 그래야 2·3등과 아바타
          중심이 어긋나지 않는다.

          🔴 **고리 바깥에 놓아야 한다.** `-inset-6` 이던 때는 잎이 반지름 70px 에 놓여
          고리 바깥지름 안쪽이라 **파묻혀 보이지 않았다.** 지금은 구단 고리까지 붙어
          바깥지름이 81px 이라, `-inset-16`(잎 92px)이라야 11px 이 남는다.
        */}
          {/*
          후광.

          ## 🔴 그림자가 아니라 **빛나는 면**이다

          처음에는 `box-shadow` 를 두른 원을 키웠다. 그랬더니 빛이 퍼지는 게 아니라 **고리
          자체가 밖으로 밀려나** 메달과 빛 사이에 흰 띠가 생겼다 — 그림자는 테두리에 붙어
          있어서, 원을 키우면 그림자의 안쪽 경계까지 같이 밀린다.

          방사 그라데이션을 깐 면으로 바꾸면 안쪽은 메달에 가려 보이지 않고 **바깥 자락만**
          드러난다. 이 면을 키우면 자락이 그만큼 더 멀리 뻗는다 — 빛의 길이가 자란다.

          `transform` 과 `opacity` 만 움직이므로 합성 단계에서 처리된다. 그림자 값 자체를
          애니메이션하면 프레임마다 다시 칠해야 한다.

          월계관보다 **먼저** 그린다. 나중에 그리면 빛이 잎 위를 덮어 잎이 흐려진다.

          2·3등은 더 좁고 더 옅다. 빛나는 것 자체는 셋 다 같아야 등수가 색으로만 갈리는
          것을 면하지만, **은은해야 1등의 맥박이 산다.**

          🔴 **뛰는 것은 1등뿐이다.** 한때 들어올 때 셋 다 한 번씩 터뜨렸는데, 탭을 옮길
          때마다 세 자리가 동시에 번쩍이니 눈이 가야 할 곳이 세 군데가 되어 1등의 맥박이
          오히려 묻혔다. 2·3등은 제 빛을 켠 채 가만히 있는다.
        */}
          <span
            aria-hidden="true"
            className={`absolute rounded-full ${isFirst ? 'podium-halo' : ''}`}
            style={{
              inset: -haloReach,
              background: halo(medal.glow, medal.peak),
            }}
          />

          {isFirst && <LaurelWreath medal={medal} />}

          {/*
          얼굴 자리. 🔴 **닉네임 첫 글자다.** 구단 로고를 넣으면 한화 팬 셋이 1·2·3등일 때
          **세 자리에 똑같은 그림**이 떠서, 개인 랭킹인데 개인이 안 보인다.

          고리는 **메달 색만** 쓴다. 구단은 밑단의 선이 말한다.
        */}
          {/*
          🔴 `relative` 가 필요하다. 후광과 월계관이 `absolute` 인데, CSS 칠하기 순서상
          **위치 지정 요소가 정적 요소보다 나중에** 칠해진다 — 그래서 DOM 에서 앞에 있는
          후광이 이 고리를 덮어 메달 전체가 노랗게 씻겼다. 이쪽도 위치 지정 요소로 만들면
          둘 다 같은 단계에서 DOM 순서대로 쌓인다.
        */}
          <span
            className="relative inline-flex rounded-full"
            style={{
              // 유광 고리. padding 이 곧 테두리 두께다.
              background: sheen(medal),
              padding: ringWidth,
              /*
              🔴 **아무것도 더 두르지 않는다.**

              구단 색을 둘렀다가 뺐고(메달 색 옆에 다른 색이 붙으면 고리가 두 겹으로 읽혀
              금·은·동 위계가 흐려진다), 그 둘을 떼어 놓으려 넣었던 **흰 테두리도 뺐다** —
              구단 고리가 사라지고 나니 그 흰 띠가 고리와 빛 **사이를 벌려** 놓고 있었다.

              구단은 밑단의 선이 이미 말한다. 위(고리)는 순위, 아래(선)는 소속이다.
            */
            }}
          >
            {/*
              카드 NFT 를 발행했으면 사진, 아니면 닉네임 첫 글자다 (S15P21A503-858).
              **고리·후광·구단 밑단 선은 건드리지 않는다** — 위 주석이 왜 아무것도 더 두르지
              않는지를 길게 적어 뒀다. 바뀌는 것은 원 **안**뿐이다.
            */}
            <MemberAvatar
              cardImageCid={row.cardImageCid}
              className={`bg-n-50 text-navy ${isFirst ? 'text-metric-lg' : 'text-metric-md'}`}
              /* 1위 128px · 2·3위 96px 이라 레티나 기준이 갈린다 (S15P21A503-912). */
              imageWidth={isFirst ? CARD_IMAGE_WIDTH.lg : CARD_IMAGE_WIDTH.md}
              nickname={row.nickname}
              style={{ height: avatarSize, width: avatarSize }}
            />
          </span>

          {/*
          값.

          ## 🔴 상자도, 뒤를 흐리는 면도 두지 않는다 — **글자가 제 후광을 두른다**

          거쳐 온 세 가지다.

          | 판 | 왜 버렸나 |
          |---|---|
          | 네이비 알약 | 아바타 아래를 가로질러 **고리를 끊었다.** 세 자리에 같은 덩어리가 박혀 표의 셀로 보였다 |
          | `backdrop-blur` 를 깐 면 | 조상의 `opacity` 애니메이션이 흐림을 죽여, 들어올 때 **옅다가 툭 짙어졌다** |
          | 글자 후광 | 지금 |

          흐림을 깔던 판은 상자 문제는 풀었지만 **고리 아랫부분과 월계수 잎까지 같이 지웠다**
          — "고리가 이어져 보이게" 하려던 것이 정작 고리를 바닥에서 잘라 놓고 있었다.

          후광은 글자 모양을 따라가므로 **가릴 것만 정확히 가린다.** 고리도 잎도 그대로 이어지고,
          숫자는 흰 테를 두른 채 그 위에 뜬다. 자세한 근거는 `VALUE_GLOW` 에 적어 두었다.

          🔴 1등은 **더 내린다.** 2·3등은 고리에 걸쳐도 되지만, 1등은 그 자리에 월계관이
          있다. 아래를 틔워 둔 틈(아바타 중심에서 85px 쯤)까지 내려야 잎과 겹치지 않는다.

          🔴 글자는 **네이비**다. 한때 메달 색(`edge`)으로 칠했는데 **오히려 더 안 보였다** —
          흰 바탕 대비가 네이비 12.3:1 대 금색 4.6:1 이고, 하필 뒤에 같은 금색 월계관과 고리가
          있어 색이 서로 묻혔다. 시인성의 답은 가장 진한 글자색에 깨끗한 바닥이다.
        */}
          <span
            className={`absolute left-1/2 -translate-x-1/2 whitespace-nowrap text-navy tabular-nums ${
              isFirst ? '-bottom-8 text-metric-lg' : '-bottom-5 text-metric-md'
            }`}
            style={{ textShadow: VALUE_GLOW }}
          >
            <span className="sr-only">{metricLabel} </span>
            {value}
          </span>
        </span>
      </span>

      {/*
        🔴 **남는 높이는 여기서 흡수한다** (`mt-auto`).

        전에는 밑단 선이 `mt-auto` 를 갖고 있었다. 그러면 남는 높이가 **글줄과 선 사이**로
        들어가, 1등만 글줄이 선에서 멀어졌다. 여백을 이름 **위**로 올리면 이름·구단·보조
        지표·선이 세 자리에서 **모두 같은 간격**으로 선다 — 어긋나는 것은 아바타 높이뿐이다.

        🔴 위 여백은 **세 줄을 감싼 바깥 상자**가 갖는다. 줄 자체에 주면 안 된다 — 줄은
        `h-6` 고정이고 Tailwind 는 `border-box` 라, `pt` 가 높이 **안으로** 들어가 글자를
        밀어내지 못한다. 실제로 그렇게 줬다가 1등 이름이 값에 덮인 채 그대로였다.

        1등은 값이 `-bottom-8`(32px) 에 `metric-lg` 라 아바타 아래로 깊이 내려와 있어 더
        비운다. 아래 줄들은 그대로이므로 **선까지의 거리는 세 자리가 같다.**
      */}
      <span className={`mt-auto flex w-full flex-col items-center ${isFirst ? 'pt-12' : 'pt-6'}`}>
        {/*
        🔴 글줄은 **고리와 함께 내려온다** — 뒤집지 않는다.

        한때 여기도 제자리에서 뒤집었다. 이름은 고리 바로 아래 붙어 **한 사람을 가리키는 한
        덩어리**인데, 위는 떨어지고 아래는 돌아가니 둘이 갈라져 보였다. 같은 사람을 말하는
        것끼리는 같이 움직여야 한다. 제자리에서 도는 것은 소속만 말하는 밑단 선 하나다.
      */}
        <span className={`flex w-full flex-col items-center ${drop}`}>
          {/*
          🔴 **등수와 구단 이름을 글자로 적지 않는다.**

          등수는 자리(가운데가 1등) · 크기 · 메달 색 · 월계관이 이미 네 번 말한다. `1위` 를
          한 번 더 적는 것은 다섯 번째 같은 말이다.

          구단은 **로고 하나**로 줄인다. 이름까지 적으면 `한화 이글스` 가 닉네임보다 길어
          누가 주인공인지 흐려진다. 모르는 사람을 위해 `title` 로 이름을 달아 두었다 —
          마우스를 올리면 뜨고, `alt` 로 스크린리더에도 읽힌다.
        */}
          <span className="flex h-7 w-full items-center justify-center gap-1.5">
            <span className="truncate text-h5 text-navy">{row.nickname}</span>
            {logo !== undefined && (
              <img
                alt={teamName}
                className="h-5 w-5 shrink-0 object-contain"
                src={logo}
                title={teamName}
              />
            )}
          </span>

          {/* 보조 지표 — 지표 탭이 무엇이든 "얼마나 많이 했는가" 는 늘 궁금하다. */}
          <span className="flex h-6 items-center text-body-sm tabular-nums text-n-400">
            {metric === 'STREAK'
              ? `최근 ${row.recentForm.length}경기`
              : `${row.hitBets} / ${row.settledBets}건 적중`}
          </span>
        </span>
      </span>

      {/*
        밑단 — **응원 구단 색 선**.

        리본을 대신한다. 색면 배너는 등수를 또 한 번 말하느라(이름 아래 글줄에 이미 있다)
        자리만 차지했고, 메달색이 위아래로 두 번 나와 고리의 힘을 나눠 가졌다. 선 하나면
        **소속만** 조용히 말한다.
      */}
      <span aria-hidden="true" className="w-full pt-5">
        {/*
          🔴 선도 **제자리에서 뒤집는다.** 여기만 색이 툭 갈리면, 위가 다 움직이는 와중에
          이 줄만 딴 화면처럼 보인다. 6px 짜리 선이라 회전 자체는 눈에 안 띄고 **모로 섰다
          돌아오는 사이에 색이 바뀐** 것으로 읽힌다 — 그게 노린 것이다.
        */}
        <span
          className={`block h-1.5 w-full rounded-full ${flip}`}
          style={{ backgroundColor: teamLine }}
        />
      </span>
    </button>
  )
}

/* ── 월계관 ──────────────────────────────────────────────────────────────── */

/** 가지가 앉는 원의 반지름 (viewBox 100 기준). */
const WREATH_R = 34

/** 원 위의 한 점. SVG 는 `y` 가 아래로 자라므로 `sin` 을 뺀다. */
function onArc(degrees: number, radius = WREATH_R): [number, number] {
  const radians = (degrees * Math.PI) / 180
  return [50 + Math.cos(radians) * radius, 50 - Math.sin(radians) * radius]
}

/**
 * 가지 구간 — 밑동(238°)에서 끝(96°)까지.
 *
 * 🔴 **잎 구간(102°)보다 더 간다.** 가지가 마지막 잎에서 끝나면 그 잎이 가지의 소실점에
 * 매달린 꼴이 된다. 잎 너머로 가지 끝이 조금 더 뻗어 나가야 "여기까지가 가지" 가 보인다.
 */
const STEM_FROM = 238
const STEM_TO = 96

/**
 * 가지를 기준 호보다 **안쪽으로** 물린 거리.
 *
 * 🔴 **잎과 가지를 같은 반지름에 두면 가지가 통째로 사라진다.** 잎이 13 장 겹쳐 띠가 되므로
 * 가지가 그 아래 깔려 한 픽셀도 안 보였다 — 굵기를 아무리 정성껏 다듬어도 화면에는 없는
 * 것과 같았고, 무엇보다 *"잎이 이 가지에서 났다"* 를 보여 줄 수가 없었다.
 *
 * 가지를 안쪽으로 물리면 잎몸이 시작되는 자리(잎자루 끝)보다 아래에 놓여, 잎 띠 **안쪽으로
 * 금색 호 하나가 드러난다.** 잎자루가 그 호에서 잎몸까지 건너가는 것이 보인다.
 */
const STEM_INSET = 2.2

/** 가지 중심선의 반지름. */
const STEM_R = WREATH_R - STEM_INSET

/** 밑동과 끝의 반너비. */
const STEM_BASE_W = 1.55
const STEM_TIP_W = 0.55

/** 뾰족하게 맺히는 구간 — 가지 길이의 마지막 3%. */
const STEM_POINT = 0.03

/**
 * 가지의 **반너비**. 밑동이 굵고 끝으로 갈수록 가늘어진다.
 *
 * 🔴 **일정한 굵기의 선은 가지로 안 보인다.** 전에는 `stroke-width: 1.8` 한 값으로 그렸는데,
 * 그러면 끝까지 같은 굵기라 **철사를 구부려 놓은 것**처럼 보였다. 실제 가지는 밑동에서
 * 자라 끝으로 갈수록 가늘어지고, 그 변화가 "자라 나온 것" 이라는 인상을 만든다.
 *
 * 지수 1.25 는 선형(1.0)보다 밑동 쪽을 오래 굵게 끌고 간다. 선형이면 중간이 너무 빨리
 * 가늘어져 밑동만 뭉툭한 못처럼 보인다.
 *
 * ## 🔴 `(1 - t) ** 1.25` 하나로는 **마지막 잎이 공중에 떴다**
 *
 * 그 식은 끝에서 0 으로 수렴한다. 문제는 **0 이 되기 한참 전부터 이미 보이지 않는다**는
 * 것이다 — 마지막 잎이 붙는 자리에서 반너비가 `0.007`(0.02px)이었다. 잎자루가 아무것도
 * 없는 데서 시작하니 잎이 떠 보였다.
 *
 * 그래서 **끝 굵기(`STEM_TIP_W`)를 바닥으로 깔고**, 0 으로 모으는 것은 잎이 다 끝난 뒤
 * 마지막 3% 에서만 한다. 뾰족한 끝은 그대로 얻으면서 잎이 붙는 구간에서는 가지가 내내
 * 보인다.
 */
function stemHalfWidth(t: number): number {
  const taper = STEM_TIP_W + (STEM_BASE_W - STEM_TIP_W) * (1 - t) ** 1.25
  return taper * Math.min(1, (1 - t) / STEM_POINT)
}

/**
 * 가지 — **선이 아니라 닫힌 면**이다.
 *
 * 굵기가 변해야 하므로 `stroke` 로는 못 그린다. 바깥 가장자리를 따라 올라갔다가 안쪽
 * 가장자리를 따라 내려오는 한 덩어리를 만든다. 끝에서 두 가장자리가 한 점에 모여 뾰족해진다.
 */
const STEM_PATH = (() => {
  const steps = 32
  const outer: string[] = []
  const inner: string[] = []

  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps
    const degrees = STEM_FROM + (STEM_TO - STEM_FROM) * t
    const half = stemHalfWidth(t)
    const [ox, oy] = onArc(degrees, STEM_R + half)
    const [ix, iy] = onArc(degrees, STEM_R - half)

    outer.push(`${ox.toFixed(2)} ${oy.toFixed(2)}`)
    inner.unshift(`${ix.toFixed(2)} ${iy.toFixed(2)}`)
  }

  return `M${outer.join('L')}L${inner.join('L')}Z`
})()

/**
 * 잎을 놓는 구간.
 *
 * 🔴 **위와 아래를 모두 틔운다.** 처음엔 아래를 닫고 줄기를 X 로 교차시켰는데(고전형),
 * 그 밑동이 **값이 앉을 자리를 정확히 차지했다.** 금색 잎 위에 금색 숫자가 얹혀 거의 읽히지
 * 않았다. 아래를 열면 두 가지가 아바타를 감싸는 모양이 되고, 그 틈이 값의 자리가 된다.
 *
 * 가지보다 **조금 늦게 시작하고 조금 먼저 끝난다** — 밑동과 끝이 잎에 덮이지 않고 드러나야
 * 잎이 그 가지에서 났다는 것이 보인다.
 */
const LEAF_FROM = 230
const LEAF_TO = 102

/**
 * 한쪽 가지의 잎 개수.
 *
 * 10 장이던 때는 잎 사이가 떠서 **하나씩 꽂아 놓은 것**처럼 보였다. 13 장이면 기울어진
 * 잎들이 서로 조금씩 겹쳐 하나의 띠가 된다 — 월계관의 인상은 그 겹침에서 온다.
 */
const LEAF_COUNT = 13

/** 잎 광택 · 가지 원통 그라데이션의 id. 월계관은 1등 하나뿐이라 상수로 둔다. */
const LEAF_SHEEN_ID = 'laurel-sheen'
const STEM_ROUND_ID = 'laurel-stem'

/** 가지 원통 그라데이션의 반지름(userSpaceOnUse). 정지점을 호 기준 거리로 적기 위한 값이다. */
const STEM_GRADIENT_R = 50

/** 가지 중심선에서 `offset` 만큼 떨어진 자리에 해당하는 그라데이션 정지점. */
function stemStop(offset: number): number {
  return (STEM_R + offset) / STEM_GRADIENT_R
}

/**
 * 잎이 가지에서 **기울어지는 각도**.
 *
 * 🔴 **0 이면 잎이 바깥으로 꼿꼿이 뻗어 해바라기가 된다.** 실제 월계수 잎은 가지가 자라는
 * 쪽(끝쪽)으로 누워 있다. 이전 판이 이상했던 진짜 이유는 이것도 아니고, 잎을 아예 **호의
 * 접선 방향**으로 눕혀서였다 — 그러면 잎이 원을 따라 드러누워 깃털처럼 보인다.
 */
const LEAF_TILT = 38

/** 잎자루 길이. 잎몸을 가지에서 이만큼 띄워 **어디에 붙었는지**를 보이게 한다. */
const LEAF_STALK = 2

/**
 * 잎몸 하나. 밑동이 원점, 끝이 위(`-y`)를 향한다.
 *
 * ## 🔴 대칭 아몬드로는 부족했다
 *
 * 전에는 베지어 두 개짜리 렌즈꼴(`M0 0 C4.2 -2.6 4.6 -8.4 0 -13 …`)이었다. 가장 넓은 데가
 * **한가운데**라 잎이 아니라 **나뭇잎 모양 스티커**로 보였다. 월계수(월계수나무) 잎의 실제
 * 비례는 이렇다.
 *
 * | 특징 | 값 | 여기서 |
 * |---|---|---|
 * | 길이 대 너비 | 약 3.5 : 1 | 13.4 : 3.9 |
 * | 가장 넓은 자리 | 밑에서 **35~40%** | 37% (`y = -4.9`) |
 * | 끝 | 뾰족하게 맺힘(급첨두) | 반각 27° |
 * | 밑 | 쐐기꼴로 좁아짐 | 반각 37° |
 *
 * 그래서 한쪽 가장자리를 **베지어 두 개**로 나눴다 — 앞의 것이 부풀어 오르는 아랫배를,
 * 뒤의 것이 가늘게 맺히는 끝을 맡는다. 하나로는 둘을 동시에 못 만든다: 끝을 뾰족하게
 * 하려고 제어점을 축 쪽으로 당기면 아랫배까지 같이 홀쭉해진다.
 *
 * 이음매(`1.5 -10.6`)에서 두 곡선의 접선이 거의 같아(방향 오차 1° 미만) 꺾임이 안 보인다.
 */
const LEAF_BLADE =
  'M0 0 C2.3 -3.1 3.4 -6.4 1.5 -10.6 C1.1 -11.5 0.5 -12.4 0 -13.4 ' +
  'C-0.5 -12.4 -1.1 -11.5 -1.5 -10.6 C-3.4 -6.4 -2.3 -3.1 0 0 Z'

/**
 * 잎맥(주맥).
 *
 * 실물 월계수 잎에서 가장 먼저 눈에 띄는 결이다. 이것 하나로 면이 **두 쪽으로 갈려** 잎이
 * 납작한 색면이 아니라 접힌 것으로 보인다. 끝까지 긋지 않는다 — 실제 잎맥도 끝에서 사라지고,
 * 끝까지 그으면 잎이 반으로 잘린 것처럼 보인다.
 */
const LEAF_MIDRIB = 'M0 -0.6 C0.5 -4.2 0.45 -8.4 0 -12.4'

/**
 * 월계관 — **1등에게만**.
 *
 * ## 🔴 잎은 가지에서 **바깥으로** 뻗는다
 *
 * 앞선 판은 잎을 호의 접선 방향으로 눕혔다(`rotate(-angle + 90)`). 그러면 잎이 원을 따라
 * 드러누워 **깃털 두 장**처럼 보인다 — 월계관으로 읽히지 않는다.
 *
 * 바깥 방향은 반지름 방향이다. 잎의 기본 방향이 위(`-y`)이므로, 각 `θ` 에서 바깥을 향하게
 * 하는 회전은 `90 − θ` 다. 거기에 가지가 자라는 쪽으로 `LEAF_TILT` 만큼 눕힌다.
 *
 * ## 🔴 잎과 가지가 **한 그루로** 보이게 하는 세 가지
 *
 * 전에는 둘이 따로 놀았다. 잎은 잎대로 떠 있고 가지는 그 밑을 지나가는 선이었다.
 *
 * | 무엇 | 전 | 지금 |
 * |---|---|---|
 * | 붙는 자리 | 모두 호 위 한 점(`r = 34`) — 꼬치에 꿴 모양 | **가지 표면**에서 한 장씩 번갈아 |
 * | 잎자루 | 없음 — 잎몸이 가지에 파묻힌다 | 짧은 자루로 띄운다 |
 * | 가지 굵기 | 1.8 고정 | 밑동 1.55 → 끝 0 |
 *
 * 붙는 자리를 번갈아(어긋나기) 두면 잎이 가지 앞뒤로 갈려 겹침에 **깊이**가 생긴다. 모두
 * 같은 자리에서 나면 부채처럼 납작해진다.
 *
 * ## 좌표를 박지 않는다
 *
 * 잎 위치를 손으로 적으면 개수·반지름을 바꿀 때마다 전부 다시 그려야 한다. 왼쪽 가지를
 * 계산해 만들고 `scale(-1,1)` 로 뒤집어 오른쪽을 얻는다 — 두 가지가 정확히 대칭이 된다.
 */
function LaurelWreath({ medal }: { medal: (typeof MEDALS)[1 | 2 | 3] }) {
  const leaves = Array.from({ length: LEAF_COUNT }, (_, i) => {
    const t = i / (LEAF_COUNT - 1)
    const degrees = LEAF_FROM + (LEAF_TO - LEAF_FROM) * t

    // 이 각에서 가지가 얼마나 굵은가 — 잎을 그 **표면**에 붙이기 위해 필요하다.
    const half = stemHalfWidth((degrees - STEM_FROM) / (STEM_TO - STEM_FROM))
    // 한 장씩 번갈아 조금 앞뒤로 어긋나 돋는다.
    const side = i % 2 === 0 ? 1 : -1

    const [x, y] = onArc(degrees, STEM_R + half + side * 0.4)

    return {
      x,
      y,
      // 바깥을 향하게(90 − θ) 한 뒤 가지 끝 쪽으로 눕힌다. 안쪽에서 난 잎은 조금 더 눕는다.
      rotate: 90 - degrees + LEAF_TILT - side * 4,
      // 끝으로 갈수록 작아져야 가지가 뻗어 나가는 것으로 읽힌다.
      scale: (1 - t * 0.44) * (side === 1 ? 1 : 0.93),
    }
  })

  return (
    <svg
      aria-hidden="true"
      className="pointer-events-none absolute -inset-16"
      fill={`url(#${LEAF_SHEEN_ID})`}
      viewBox="0 0 100 100"
    >
      <defs>
        {/*
          🔴 **잎마다 광택이 흐른다.**

          단색으로 칠했더니 고리만 반짝이고 월계관은 납작해 따로 놀았다. 기울기 그라데이션을
          하나 정의해 모든 잎이 함께 쓴다 — 기본 단위가 `objectBoundingBox` 라 **각 잎이 제
          상자 기준으로** 그라데이션을 다시 매핑하므로, 잎 하나하나에 밝은 줄이 지난다.
          도형마다 따로 정의할 필요가 없다.
        */}
        <linearGradient id={LEAF_SHEEN_ID} x1="0" x2="1" y1="0" y2="1">
          <stop offset="0%" stopColor={medal.edge} />
          <stop offset="28%" stopColor={medal.face} />
          <stop offset="50%" stopColor={medal.hi} />
          <stop offset="72%" stopColor={medal.face} />
          <stop offset="100%" stopColor={medal.edge} />
        </linearGradient>

        {/*
          🔴 가지를 **원통으로** 보이게 하는 그라데이션.

          가지는 호를 따라 굽어 있어 "가로지르는 방향" 이 자리마다 다르다. 기울기
          그라데이션으로는 그 방향을 따라갈 수 없다 — 한 방향으로만 밝아져 가지의 절반이
          죽는다.

          **호와 같은 중심**을 가진 방사 그라데이션이면 정지점이 곧 *호에서의 거리*가 되어,
          굽은 가지 어디서나 안쪽 그늘 → 가운데 하이라이트 → 바깥 그늘이 나란히 간다.
          가지가 실제로 그렇게 보이는 이유(둥근 표면에 맺히는 광택)와 같은 구조다.

          `userSpaceOnUse` 여야 한다. 기본값(`objectBoundingBox`)이면 가지 제 상자 기준이라
          호와 중심이 어긋난다.
        */}
        <radialGradient
          cx="50"
          cy="50"
          gradientUnits="userSpaceOnUse"
          id={STEM_ROUND_ID}
          r={STEM_GRADIENT_R}
        >
          <stop offset={stemStop(-1.7)} stopColor={medal.edge} />
          <stop offset={stemStop(-0.5)} stopColor={medal.face} />
          <stop offset={stemStop(0.45)} stopColor={medal.hi} />
          <stop offset={stemStop(1.1)} stopColor={medal.face} />
          <stop offset={stemStop(1.8)} stopColor={medal.edge} />
        </radialGradient>
      </defs>

      {[1, -1].map((branch) => (
        <g key={branch} transform={branch === 1 ? undefined : 'translate(100 0) scale(-1 1)'}>
          {/* 가지를 먼저 그린다 — 잎이 그 위에 얹혀야 가지에서 돋은 것으로 보인다. */}
          <path d={STEM_PATH} fill={`url(#${STEM_ROUND_ID})`} />

          {leaves.map((leaf, index) => (
            <g
              key={index}
              transform={`translate(${leaf.x} ${leaf.y}) rotate(${leaf.rotate}) scale(${leaf.scale})`}
            >
              {/* 잎자루 — 잎몸과 가지를 잇는다. 이게 없으면 잎이 공중에 떠 보인다. */}
              <path
                d={`M0 0L0 -${LEAF_STALK}`}
                fill="none"
                stroke={medal.face}
                strokeLinecap="round"
                strokeWidth="0.62"
              />
              <g transform={`translate(0 -${LEAF_STALK})`}>
                <path d={LEAF_BLADE} />
                <path
                  d={LEAF_MIDRIB}
                  fill="none"
                  stroke={medal.edge}
                  strokeLinecap="round"
                  strokeOpacity="0.5"
                  strokeWidth="0.34"
                />
              </g>
            </g>
          ))}

          {/* 가지 밑동 곁의 열매 두 알. 고전 월계관의 표식이고, 끝이 허전한 것도 메운다. */}
          {[
            [243, STEM_R + 5, 1.7],
            [248, STEM_R - 3.6, 1.3],
          ].map(([degrees, radius, size]) => {
            const [x, y] = onArc(degrees as number, radius as number)
            return <circle key={degrees} cx={x} cy={y} r={size} />
          })}
        </g>
      ))}
    </svg>
  )
}
