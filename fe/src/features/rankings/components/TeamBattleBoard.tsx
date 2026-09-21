import { separateFromLeader } from '../lib/duelContrast'
import { percent } from '../lib/formatMetric'
import { getTeamColor, getTeamFullName, getTeamLogo } from '../lib/teamInfo'
import { useRankMotion } from '../lib/useRankMotion'
import type { TeamRankingRow } from '../model/types'

/** 구단 색을 못 찾았을 때. 색을 지어내지 않고 중립 회색으로 둔다. */
const FALLBACK_COLOR = '#5d6b7f'

/**
 * 구단 랭킹 — **대결판**.
 *
 * ## 왜 개인 랭킹과 생김새가 다른가
 *
 * 행의 의미가 다르다. 개인 랭킹은 사람이 각자 잘한 정도를 줄 세운 것이지만, 구단 랭킹은
 * **팬덤끼리 붙는** 판이다. 같은 표 모양을 쓰면 그 차이가 전달되지 않는다.
 *
 * 그래서 **어두운 무대(`navy-d2`)** 에 올린다. 개인 탭은 밝은 캔버스라, 탭을 옮기는 순간
 * 면 자체가 바뀌어 *"여긴 성격이 다른 랭킹이구나"* 가 글자를 읽기 전에 전달된다.
 */
export function TeamBattleBoard({
  rows,
  myTeam,
}: {
  rows: TeamRankingRow[]
  myTeam: string | null
}) {
  const [champion, challenger] = rows
  const bindRow = useRankMotion(rows.map((row) => row.teamCode))

  const best = rows.reduce((max, row) => Math.max(max, row.poolHitRate ?? 0), 0)

  return (
    <section aria-label="구단 랭킹" className="overflow-hidden rounded-lg bg-navy-d2 shadow-overlay">
      {champion !== undefined && challenger !== undefined && (
        <Duel challenger={challenger} champion={champion} />
      )}

      <ol className="space-y-2.5 p-6">
        {rows.map((row) => (
          <TeamRow
            key={row.teamCode}
            best={best}
            isMine={row.teamCode === myTeam}
            ref={bindRow(row.teamCode)}
            row={row}
          />
        ))}
      </ol>
    </section>
  )
}

/**
 * 1위와 2위의 맞대결.
 *
 * ## 우세를 **세 번** 말한다
 *
 * | 수단 | 어떻게 |
 * |---|---|
 * | 배경 면적 | 적중률 비율로 좌우를 나눠 칠한다. 우세한 팀이 더 넓다 |
 * | 로고 크기 | 같은 비율로 키우고 줄인다 |
 * | 숫자 | 적중률을 그대로 적는다 |
 *
 * 🔴 **색만으로 전달하지 않기 위해서다.** 두 팀 색이 비슷하면(KIA·SSG·LG 가 전부 붉다)
 * 배경 분할만으로는 누가 어느 쪽인지 알기 어렵다. 면적·크기·숫자가 같은 말을 세 번 한다.
 *
 * 게이지 막대는 **뺐다.** 배경 분할이 이미 같은 비율을 보여주고, 적중률은 숫자로도 아래
 * 목록으로도 또 나온다 — 같은 값을 네 번째로 그리는 셈이었다.
 */
function Duel({ champion, challenger }: { champion: TeamRankingRow; challenger: TeamRankingRow }) {
  const share = duelShare(champion.poolHitRate, challenger.poolHitRate)
  const leftPercent = Math.round(share * 100)

  const homeColor = getTeamColor(champion.teamCode) ?? FALLBACK_COLOR

  /*
    🔴 **두 색이 너무 비슷하면 경계가 사라진다.**

    이 화면은 좌우 **면적**으로 우세를 말하는데, 색이 붙어 버리면 경계가 안 보이고 면적도
    안 읽힌다. 10개 구단 45쌍 중 6쌍이 그렇다 — LG·SSG 는 ΔE 9.7, 롯데·두산은 명도비가
    1.02 라 흑백으로 바꾸면 한 덩어리다.

    그럴 때만 열세 팀 색의 **명도만** 민다. 색상·채도는 그대로라 여전히 그 팀 색이고,
    나머지 39쌍은 원색 그대로다 — 자세한 근거는 `duelContrast.ts`.
  */
  const awayColor = separateFromLeader(
    homeColor,
    getTeamColor(challenger.teamCode) ?? FALLBACK_COLOR,
  )

  return (
    <div className="border-b border-n-0/10 p-6">
      {/*
        제목을 **화면에는** 두지 않는다 — 두 로고가 마주 선 그림이 이미 "맞대결" 이라고
        말한다.

        🔴 대신 `aria-label` 로는 남긴다. 이 블록은 아래 목록의 1·2위를 그림으로 한 번 더
        보여 주는 것이라, 이름이 없으면 스크린리더에서 **같은 숫자가 맥락 없이 두 번** 읽힌다.
      */}
      <div
        aria-label="선두 맞대결"
        className="relative h-60 overflow-hidden rounded-md ring-1 ring-n-0/15"
        role="group"
      >
        <ClashField at={leftPercent} awayColor={awayColor} homeColor={homeColor} />

        {/* 두 팀. 폭을 배경과 같은 비율로 나눠 로고도 같이 커지고 작아진다. */}
        <div className="absolute inset-0 flex items-center">
          <DuelSide align="left" row={champion} share={share} width={leftPercent} />
          <DuelSide align="right" row={challenger} share={1 - share} width={100 - leftPercent} />
        </div>
      </div>
    </div>
  )
}

/**
 * 두 색이 섞이는 대역의 반폭(%).
 *
 * ## 🔴 넓히면 **어두운 팀이 상대 영역을 먹는다**
 *
 * 22% → 11% → 4% → 3% 로 줄여 왔다. 두 번째 이유가 중요하다.
 *
 * 혼합 구간은 경계를 중심으로 **양쪽으로 똑같이** 퍼진다. 그래서 절반은 상대 진영에
 * 놓이는데, 한쪽이 검정에 가까우면(KT `#000000`) 그 절반이 통째로 검게 보인다.
 * 실측: KT vs NC 에서 경계 52% 의 혼합색이 `#182944`(거의 검정)이고, NC 색 `#315288` 에
 * 닿는 것은 **63%** 였다 — NC 영역의 11% 가 검정으로 덮였다.
 *
 * 불길에 마스크와 클립을 걸어도 이 현상은 사라지지 않는다. **불길이 아니라 바탕의 문제**라
 * 그쪽을 고쳐야 한다.
 *
 * 마지막으로 4 → 3 으로 줄인 것은 **불길 뿌리의 색을 맞추기 위해서다.** 불길은 제 팀 색이라
 * 제 진영 위에서는 보이지 않는다 — 눈에 띄기 시작하는 지점이 곧 바탕이 상대 색으로 기울기
 * 시작하는 `at - BLEND` 다. 그 자리가 곧 "뿌리" 로 보이므로, 대역이 넓을수록 뿌리에서 바탕과
 * 색이 어긋난 것처럼 보인다.
 */
const BLEND = 3

/**
 * 불길을 지우기 시작하는 지점 — 경계에서 **상대 쪽으로** 이만큼 간 자리(%).
 *
 * ## 🔴 전에는 이 값이 음수였다 (경계 **직전** 7%). 그게 뿌리 색이 어긋난 원인이다
 *
 * 마스크가 경계 앞에서 불길을 지우니, 자기 진영 쪽은 멀쩡히 남고 경계 쪽이 사라졌다.
 * 그런데 **불길은 제 팀 색이라 제 바탕 위에서는 애초에 보이지 않는다** — 같은 색을 같은
 * 색 위에 얹은 것이라 아무 일도 일어나지 않는다. 그래서 실제로 눈에 들어오던 것은 폭
 * 몇 %짜리 혼합 대역에 걸친 얇은 조각뿐이었고, **그 조각의 뿌리가 바탕의 혼합색 위에
 * 앉아 있어** 배경과 색이 어긋나 보였다.
 *
 * 지금은 제 진영 전체에서 그리고 경계까지 온전히 남긴다. 뿌리가 제 바탕과 같은 색이라
 * **이음매가 없고**, 혀끝만 경계에서 옅어진다.
 *
 * 값을 키우면 상대 진영을 침범한다 — KT `#000000` 이 남의 땅을 덮는 그 증상이다. 2% 는
 * 혀끝이 경계에 닿았다가 사라지는 정도이지 넘어가는 깊이가 아니다.
 */
const OVER = 2

/**
 * 불길이 **옅어지기 시작하는 지점** — 경계에서 제 진영 쪽으로 이만큼 앞(%).
 *
 * 🔴 `OVER` 하나만으로 사라지게 두면 그 폭이 1.5%(약 16px)뿐이라, 사라지는 것이 아니라
 * **잘리는 것**이다. 열여섯 개가 같은 자리에서 동시에 잘리니 일렁일 때마다 세로선이
 * 번쩍였다. 여기서부터 기울기를 시작해 6% 남짓에 걸쳐 없앤다.
 *
 * `BLEND`(3) 보다 커야 한다. 그래야 기울기가 시작되는 구간의 바탕이 아직 **제 팀 색
 * 그대로**라, 옅어지기 시작하는 것이 보이지 않는다 — 눈에 띌 때쯤엔 이미 줄고 있다.
 */
const SOFT = 4

/** 한쪽 불길 개수. 양쪽이면 이 두 배가 화면에 뜬다. */
const FLAMES_PER_SIDE = 16

/**
 * 결정적 의사난수 `0 ~ 1`.
 *
 * 🔴 `Math.random()` 을 쓰지 않는다. 렌더마다 값이 달라지면 **애니메이션이 매번 처음부터
 * 다시 시작**해 불길이 튄다. 같은 씨앗이 늘 같은 값을 주어야 한다.
 */
function noise(seed: number): number {
  const value = Math.sin(seed * 12.9898) * 43758.5453
  return value - Math.floor(value)
}

export interface FlameSpec {
  top: number
  size: number
  delay: string
  duration: string
  reach: string
  push: number
}

/**
 * 불길 명세를 만든다. **여섯 가지가 전부 제각각**이다 — 높이·크기·주기·지연·물러나는
 * 거리·**닿는 깊이**.
 *
 * 🔴 하나라도 같으면 수가 아무리 많아도 **줄맞춰 호흡하는 것**처럼 보여 살아 있는 느낌이
 * 사라진다. 특히 주기가 같으면 결국 한 몸처럼 움직인다.
 *
 * 높이는 균등 분할에 흔들림을 더한다. 완전히 무작위로 두면 뭉치는 자리가 생겨 빈 구간이
 * 남는다.
 *
 * @param side 씨앗을 갈라 양쪽 불길이 같은 모양이 되지 않게 한다
 */
function buildFlames(side: 'home' | 'away'): FlameSpec[] {
  const offset = side === 'home' ? 0 : 137

  return Array.from({ length: FLAMES_PER_SIDE }, (_, i) => {
    const slot = (100 / FLAMES_PER_SIDE) * (i + 0.5)
    const spacing = 100 / FLAMES_PER_SIDE

    return {
      top: slot + (noise(i + offset) - 0.5) * spacing * 0.9,
      size: 58 + noise(i + offset + 31) * 52,
      // 1.6 ~ 3.9초. 서로 나누어떨어지지 않는 값이라 같은 장면이 잘 돌아오지 않는다.
      duration: `${(1.6 + noise(i + offset + 53) * 2.3).toFixed(2)}s`,
      /*
        🔴 **음수다.** 양수 지연은 그동안 요소를 애니메이션 이전 모습으로 세워 두어,
        탭을 열면 32개가 경계에 겹쳐 있다가 하나씩 튀어 들어간다. 음수는 "이미 그만큼
        재생된 상태" 로 시작하므로 열자마자 전부 서로 다른 위상으로 타고 있다.

        폭을 5초로 둔 것은 가장 긴 주기(3.9초)보다 넓어야 위상이 고르게 흩어져서다.
      */
      delay: `-${(noise(i + offset + 71) * 5).toFixed(2)}s`,
      /*
        물러나는 거리. 앞으로 미는 지점(`-12%`)까지 더하면 실제 왕복 폭은 이 값 + 38% 다
        — 즉 **제 몸 길이의 0.8 ~ 1.2배**를 오간다.

        마스크·클립이 경계를 지켜 주므로 넉넉히 준다. 이 안전장치가 없던 때는 22% 만
        넘어도 상대 진영에 색이 샜다.
      */
      reach: `${(44 + noise(i + offset + 97) * 34).toFixed(1)}%`,
      /*
        🔴 **가장 앞까지 밀고 나갔을 때 멈추는 자리.** 이것이 제각각이어야 하는 이유가
        따로 있다.

        전에는 절정 키프레임이 `-12%` 하나로 고정이라, 열여섯 개가 **전부 같은 x 에서
        멈췄다.** 크기가 달라도 중심이 같고 멈추는 지점이 같으니, 혀끝이 몰리는 순간마다
        그 자리에 **세로 직선**이 떠올랐다 — 일렁일 때마다 선이 번쩍이는 원인이다.

        `-27% ~ -3%` 로 흩어 두면 혀끝이 제 몸 길이의 4분의 1 폭에 걸쳐 퍼진다. 어느
        순간에도 끝이 한 줄로 서지 않는다.
      */
      push: Number((-27 + noise(i + offset + 113) * 24).toFixed(1)),
    }
  })
}

const HOME_FLAMES = buildFlames('home')
const AWAY_FLAMES = buildFlames('away')

/**
 * 맞대결 배경 — **서로 삼키려 드는 불길**.
 *
 * 바탕은 좁게 섞인 그라데이션이고, 그 위에서 양 팀의 불길이 높이마다 다른 박자로 상대
 * 진영에 뻗었다 거둔다. 경계를 흐리는 일은 바탕이 아니라 **불길이** 한다 — 그래서 어느
 * 순간에도 경계가 높이마다 다른 자리에 있어 "선" 이 생기지 않는다.
 *
 * 🔴 흰색을 쓰지 않는다. 불길이 각 팀 자기 색이라 **누가 삼키고 있는지가 색으로** 읽힌다.
 */
function ClashField({
  at,
  homeColor,
  awayColor,
}: {
  at: number
  homeColor: string
  awayColor: string
}) {
  const from = Math.max(0, at - BLEND)
  const to = Math.min(100, at + BLEND)

  return (
    /*
      색 면 전체를 감싸 **느리게 좌우로 민다** (`seam-sway`). 경계·불길·마스크가 한 덩어리로
      움직여 기준선 자체가 일렁인다 — 불길의 빠른 깜빡임 아래 깔리는 느린 조류다.

      좌우로 `SWAY` 만큼 넓혀 둔 것은 밀렸을 때 끝에 무대(네이비)가 드러나지 않게 하는
      여유다. 글자와 로고는 이 안에 없으므로 함께 흔들리지 않는다.
    */
    <span
      aria-hidden="true"
      className="seam-sway absolute inset-y-0"
      style={{ left: -SWAY, width: `calc(100% + ${SWAY * 2}px)` }}
    >
      <WarpFilter />

      {/*
        🔴 **중간색을 따로 지정하지 않는다.**

        전에는 두 색의 채널 평균을 구해 `at` 에 스톱으로 박았다. 그런데 그 값은 브라우저가
        `from → to` 를 sRGB 로 보간할 때 정확히 `at` 에서 내놓는 값과 **같다** — 평균은
        선형보간의 중점이고, `from`·`to` 가 `at` 을 사이에 두고 등간격이기 때문이다.
        스톱 하나와 함수 두 개가 아무 일도 하지 않고 있었다.
      */}
      <span
        className="seam-flow absolute inset-x-0"
        style={{
          /*
            🔴 **화면보다 세 배 높다.** 그래야 위아래로 움직여도 끝이 드러나지 않는다.

            그라데이션이 가로 방향이라 세로로는 어느 높이나 같은 색이다 — 즉 이 면을
            **세로로 밀어도 색은 변하지 않는다.** 변하는 것은 아래 `filter` 가 만든 굴곡의
            어느 부분이 보이느냐뿐이다. 그래서 필터를 다시 계산하지 않고도 물결이 흐른다.
          */
          top: '-100%',
          height: '300%',
          background: `linear-gradient(90deg, ${homeColor} 0%, ${homeColor} ${from}%, ${awayColor} ${to}%, ${awayColor} 100%)`,
          /*
            🔴 **곧은 세로 띠를 없애는 것이 이 한 줄이다.**

            `linear-gradient` 는 x 만의 함수라, 무엇을 얹어도 뒤에는 **높이마다 같은 자리에
            있는 곧은 띠**가 남는다. 불길을 아무리 흔들어도 그 사이로 고정된 중간색이 비쳤다.

            변위 필터는 그 색면을 **높이마다 다른 만큼 좌우로 밀어** 경계를 구불구불하게
            만든다. 경계가 더 이상 x 만의 함수가 아니게 되는 것 — 장식이 아니라 구조가
            바뀐다.

            내용이 정지해 있으므로 브라우저가 이 필터를 **한 번만 계산하고 재사용**한다.
            물결은 위의 `transform` 으로 흘리므로 프레임마다 드는 비용이 없다.
          */
          filter: `url(#${WARP_ID})`,
        }}
      />

      {/*
        불길은 `mix-blend-mode` 없이 그냥 겹친다 — 어두운 구단색(KT `#000000`)이 섞임
        모드에서 사라진다. 경계 너머로 새어 나가는 깊이는 `OVER` 로 묶여 있다.
      */}
      <FlameSide at={at} color={homeColor} flames={HOME_FLAMES} side="home" />
      <FlameSide at={at} color={awayColor} flames={AWAY_FLAMES} side="away" />
    </span>
  )
}

/** 변위 필터 id. 맞대결은 화면에 하나뿐이라 상수로 둔다. */
const WARP_ID = 'clash-warp'

/**
 * 경계를 좌우로 끌어당기는 최대 폭(px). `feDisplacementMap` 의 `scale` 은 ±절반씩 민다.
 *
 * 키우면 물결이 커지지만 어두운 팀의 색이 그만큼 상대 진영으로 들어간다. 56 이면 ±28px,
 * 1100px 짜리 판에서 2.5% 남짓이다.
 */
const WARP_SCALE = 70

/**
 * 경계를 구불구불하게 만드는 **변위 필터**.
 *
 * ## 왜 필요한가 — 곧은 띠는 장식으로 못 지운다
 *
 * 바탕이 `linear-gradient(90deg, …)` 인 한 경계는 **x 만의 함수**다. 높이가 달라도 같은
 * 자리에 있으니, 위에 무엇을 얹어 흔들어도 그 사이로 **고정된 세로 띠**가 비친다. 불길을
 * 늘리고 마스크를 고치는 것으로는 닿지 않는 층위의 문제다.
 *
 * `feTurbulence` 로 만든 잡음을 `feDisplacementMap` 에 물려, 색면을 **높이마다 다른 만큼**
 * 좌우로 민다. 경계가 y 에 따라 달라지므로 곧은 띠 자체가 성립하지 않는다.
 *
 * ## 값을 고른 이유
 *
 * | 값 | 이유 |
 * |---|---|
 * | `fractalNoise` | `turbulence` 는 0 에서 시작해 한쪽으로만 밀린다. 경계가 통째로 옮겨 간다 |
 * | `baseFrequency 0.004 0.02` | 세로는 촘촘히(파장 50px 남짓), 가로는 성기게. 가로가 촘촘하면 색면이 찢어진다 |
 * | `numOctaves 2` | 1 이면 사인파처럼 규칙적이고, 3 이상은 결이 거칠어 불이 아니라 노이즈로 보인다 |
 *
 * ## 성능
 *
 * 잡음 생성은 싸지 않지만 **한 번만 든다.** 이 필터가 걸린 색면은 내용이 정지해 있어
 * 브라우저가 결과를 재사용한다. 물결이 흐르는 것은 그 결과를 `transform` 으로 세로로
 * 미는 것이라 합성만 일어난다. 불길에는 필터를 걸지 않는다 — 매 프레임 바뀌는 것에 걸면
 * 프레임마다 잡음을 다시 만든다.
 */
function WarpFilter() {
  return (
    <svg aria-hidden="true" className="absolute h-0 w-0" focusable="false">
      <filter
        id={WARP_ID}
        /*
          변위가 경계 밖으로 나가므로 영역을 넓혀 둔다. 기본값(-10% ~ +120%)으로는
          위아래가 잘려 띠 끝이 각지게 남는다.
        */
        height="140%"
        width="140%"
        x="-20%"
        y="-20%"
      >
        <feTurbulence
          baseFrequency="0.0005 0.02"
          numOctaves="2"
          result="warp-noise"
          seed="17"
          type="fractalNoise"
        />
        <feDisplacementMap
          in="SourceGraphic"
          in2="warp-noise"
          scale={WARP_SCALE}
          xChannelSelector="R"
          yChannelSelector="G"
        />
      </filter>
    </svg>
  )
}

/**
 * 한 팀의 불길 묶음. **뿌리는 제 진영에 박고, 혀끝은 경계에서 사그라든다.**
 *
 * ## 마스크 방향을 뒤집었다 — 뿌리 색을 배경과 맞추기 위해서다
 *
 * 전에는 경계 **직전** 7% 에서 불길을 지웠다. 자기 진영 쪽만 남는 구조였는데, 불길은 제 팀
 * 색이라 **제 바탕 위에서는 애초에 보이지 않는다** — 같은 색을 같은 색 위에 얹은 것이라
 * 아무 일도 일어나지 않는다. 그래서 실제로 눈에 들어오는 것은 혼합 대역에 걸친 얇은
 * 조각뿐이었고, **그 조각의 뿌리가 바탕의 혼합색 위에 앉아** 배경과 색이 어긋나 보였다.
 *
 * 지금은 제 진영 전체에서 그리고 — 보이지 않는다 — 경계에 가서야 드러난다. 뿌리가 제
 * 바탕과 같은 색이라 이음매가 없다.
 *
 * ## 왜 이동 범위 계산만으로는 부족한가
 *
 * 혓바닥이 경계를 넘지 않도록 `translateX ≤ -42%` 로 잡아 뒀는데도 **검은 덩어리가 상대
 * 진영에 떠 있었다.** `blur(11px)` 를 계산에 넣지 않아서다 — 블러는 반경의 두세 배까지
 * 번지고(25~33px), 폭이 58~110px 인 혓바닥에는 그게 **제 몸의 0.3~0.5배**다. 뻗는 깊이를
 * 계산으로 지키려 하지 않고 마스크로 **끊어 내는** 이유다.
 *
 * ## 자를 때 선이 생기지 않게
 *
 * `inset` 으로 딱 자르면 그 자리에 세로선이 생긴다 — 지우려던 것이 다시 나온다. 그래서
 * 마스크가 `at + OVER` 까지 가며 **서서히 사라지고**, 하드 클립은 마스크가 이미 0 이 된
 * 그 자리에 둔다.
 *
 * 🔴 **얼마나 길게 사라지느냐가 전부다.** 한때 이 구간이 1.5%(약 16px)였는데, 그 폭이면
 * 사라지는 것이 아니라 **잘리는 것**이라 일렁일 때마다 세로선이 번쩍였다. 지금은 `SOFT`
 * 만큼 앞에서부터 기울기를 꺾어 6% 남짓에 걸쳐 사라진다.
 *
 * 앞쪽 기울기를 경계 바깥(`at - SOFT`)에서 시작해도 뿌리 색은 어긋나지 않는다. 그 구간의
 * 바탕은 아직 **제 팀 색 그대로**라(`at - BLEND` 부터 기울기 시작) 불길이 옅어지든 말든
 * 보이지 않기 때문이다. 눈에 띄기 시작할 때는 이미 부드럽게 줄고 있는 중이다.
 */
function FlameSide({
  at,
  color,
  side,
  flames,
}: {
  at: number
  color: string
  side: 'home' | 'away'
  flames: FlameSpec[]
}) {
  const isHome = side === 'home'

  /*
    세 구간이다 — `at - SOFT` 까지 온전히, 경계에서 절반쯤, `at + OVER` 에서 0.

    가운데 마디를 둔 것은 **직선 기울기의 양 끝이 눈에 띄기 때문이다**(마흐 밴드). 한 번
    꺾어 두면 시작도 끝도 모서리가 서지 않는다.
  */
  const clamp = (value: number) => Math.min(100, Math.max(0, value))

  const end = isHome ? clamp(at + OVER) : clamp(at - OVER)
  const hold = isHome ? clamp(at - SOFT) : clamp(at + SOFT)

  const fade = isHome
    ? `linear-gradient(90deg, #000 0%, #000 ${hold}%, rgb(0 0 0 / 0.5) ${at}%, transparent ${end}%)`
    : `linear-gradient(90deg, transparent ${end}%, rgb(0 0 0 / 0.5) ${at}%, #000 ${hold}%, #000 100%)`

  /*
    🔴 마스크 위에 **하드 클립을 한 겹 더** 건다.

    마스크만으로도 충분해야 하지만, 이것은 "브라우저가 `mask-image` 를 우리 생각대로
    해석한다" 는 가정 위에 서 있다. 그 가정이 깨지면 **검은 덩어리가 상대 진영에 뜬다** —
    실제로 한 번 겪은 증상이라 가정에 기대지 않는다.

    자르는 자리가 마스크가 이미 투명하게 만든 지점(`end`)과 같아서, 클립이 실제로 잘라
    내는 픽셀은 없다. 선이 생기지 않는 이유다.
  */
  const clip = isHome ? `inset(0 ${100 - end}% 0 0)` : `inset(0 0 0 ${end}%)`

  return (
    <span
      aria-hidden="true"
      className="absolute inset-0"
      // Safari 는 아직 접두사가 붙은 것만 읽는다. 하나만 쓰면 그 브라우저에서 마스크가
      // 통째로 무시된다 — 그때도 아래 `clipPath` 가 막는다.
      style={{ maskImage: fade, WebkitMaskImage: fade, clipPath: clip }}
    >
      {flames.map((flame, index) => (
        <Flame key={index} at={at} color={color} flame={flame} side={side} />
      ))}
    </span>
  )
}

/**
 * 혓바닥 하나. 크기는 픽셀로 주고 움직이는 거리는 `translate %`(제 몸 기준)로 준다.
 *
 * 🔴 **가로보다 세로로 길다.** 가로로 넓은 타원은 어떻게 움직여도 "방울" 로 보인다.
 * 경계를 따라 세로로 선 모양이라야 **가장자리가 일렁이는 것**으로 읽힌다.
 */
const FLAME_ASPECT = 1.45

function Flame({
  at,
  color,
  side,
  flame,
}: {
  at: number
  color: string
  side: 'home' | 'away'
  flame: FlameSpec
}) {
  const width = flame.size
  const height = flame.size * FLAME_ASPECT

  return (
    <span
      aria-hidden="true"
      className={`absolute ${side === 'home' ? 'flame-home' : 'flame-away'}`}
      style={
        {
          top: `${flame.top}%`,
          left: `${at}%`,
          width,
          height,
          // 경계에 중심을 맞춘다. 키프레임의 translate 가 여기서부터 자기 쪽으로만 움직인다.
          marginLeft: -width / 2,
          marginTop: -height / 2,
          // 가운데를 단단히 두고 바깥만 흐리게 — 한 겹 그라데이션만 쓰면 전체가 흐려
          // 존재감이 없다.
          background: `radial-gradient(50% 50% at 50% 50%, ${color} 0%, ${color} 22%, transparent 72%)`,
          /*
            타원 가장자리를 지운다.

            🔴 **블러는 반경의 두세 배까지 번진다.** 이동 범위만 계산하고 이 번짐을 빼먹어서
            검은 덩어리가 상대 진영까지 나갔다. 지금은 `FlameSide` 가 잘라 내지만, 잘리는
            폭이 좁을수록 잘린 티가 덜 나므로 반경도 함께 줄였다. 32개가 겹쳐서 비용 면에서도
            작은 편이 낫다.
          */
          filter: 'blur(9px)',
          animationDelay: flame.delay,
          '--flame-duration': flame.duration,
          '--flame-reach': flame.reach,
          // 오른쪽 팀은 반대 방향으로 민다. 부호만 뒤집으면 된다.
          '--flame-push': `${side === 'home' ? flame.push : -flame.push}%`,
        } as React.CSSProperties
      }
    />
  )
}

/** 맞대결 한쪽. `share` 가 로고 크기를 정한다 — 우세할수록 크다. */
function DuelSide({
  row,
  align,
  share,
  width,
}: {
  row: TeamRankingRow
  align: 'left' | 'right'
  share: number
  width: number
}) {
  const logo = getTeamLogo(row.teamCode)

  // 🔴 `duelShare` 의 범위(MAX_SHARE)를 바꾸면 이 두 끝점도 함께 옮겨야 한다.
  const logoSize = Math.round(
    LOGO_MIN + (share - (1 - MAX_SHARE)) * ((LOGO_MAX - LOGO_MIN) / (MAX_SHARE * 2 - 1)),
  )

  return (
    <div
      // 간격을 `gap` 으로 일괄로 주지 않는다 — 글자마다 다른 간격이 위계를 만든다.
      className={`flex h-full flex-col items-center justify-center px-4 ${
        align === 'left' ? 'pr-8' : 'pl-8'
      }`}
      style={{ width: `${width}%` }}
    >
      {/*
        로고 자리.

        ## 🔴 받침을 없앴다

        처음에는 흰 원을, 다음에는 흐린 흰 빛무리를 깔았다. 둘 다 촌스러웠고 이유는 같다 —
        **여러 구단 로고가 이미 자기 원형 배지를 갖고 있어** 그 뒤에 또 원을 까니 이중
        테두리가 된다 (한화·삼성이 그렇다).

        받침을 깐 근거였던 *"로고가 어두워 배경에 묻힌다"* 도 틀렸다. 실제로 세어 보니
        모든 로고가 압도적으로 밝다 (두산 66:11 · 한화 46:1 · KT 8:0). 어두운 색이
        **있다**는 것만 보고 비중을 따지지 않았다.

        지금은 받침 없이 **로고 윤곽을 따라가는 빛 테두리**만 둔다. 원이 아니라 로고
        모양 그대로라 어떤 배경에서도 떨어져 보이면서 덧댄 티가 나지 않는다.

        ## 높이를 고정한다

        로고는 우세에 따라 72~120px 로 커지는데, 그대로 두면 **아래 글자가 밀려 양쪽
        높이가 어긋난다.** 자리를 항상 `LOGO_MAX` 로 잡고 그 안에서 로고만 커지고 작아진다.
      */}
      <span
        aria-hidden="true"
        className="flex shrink-0 items-center justify-center"
        style={{ height: LOGO_MAX }}
      >
        {logo === undefined ? (
          <span className="text-metric-md text-n-0 drop-shadow-sm">
            {row.teamCode.slice(0, 2)}
          </span>
        ) : (
          <img
            alt=""
            src={logo}
            style={{
              width: logoSize,
              height: logoSize,
              /*
                🔴 **`contain` 이 없으면 로고가 찌그러진다.** 정사각형 상자에 넣는데 구단
                로고의 가로세로비가 제각각이다 — 두산 1.00 · 한화 1.17 · 삼성 1.33 ·
                SSG 1.69. SSG 는 가로로 41% 눌린다.
              */
              objectFit: 'contain',
              /*
                앞의 두 겹이 **로고 실루엣을 따라가는 흰 테두리**를 만든다. 원형 판과 달리
                로고 모양 그대로라 배경과 분리되면서도 덧댄 물건처럼 보이지 않는다.
                마지막 한 겹은 아래로 떨어지는 그림자 — 깊이를 준다.
              */
              filter:
                'drop-shadow(0 0 1px rgba(255,255,255,0.95)) drop-shadow(0 0 3px rgba(255,255,255,0.6)) drop-shadow(0 3px 8px rgba(10,27,52,0.35))',
            }}
          />
        )}
      </span>

      {/*
        글자 묶음.

        ## 위계를 하나로 정리했다

        전에는 구단명(`h5`) · 적중률(`metric-lg`) · 인원(`body-sm`) 이 같은 간격으로
        쌓여 **셋 다 비슷한 무게**로 보였다. 이 자리의 주인공은 적중률 하나다.

        이름은 작고 흐리게 위에 놓아 **숫자의 라벨**처럼 읽히게 하고, 숫자는 한 단계 더
        키웠다(`metric-xl`). 인원은 더 흐리게 내려 셋의 대비가 뚜렷해진다.

        ## 글자 그림자

        구단 원색 위 흰 글씨 대비는 한화만 AA 미달(3.37)이다. 디자인 시스템이 브랜드
        정확도를 택해 원색을 유지하기로 한 결정을 따르되(`teamColor.ts`), 불길이 지나가며
        배경 밝기가 흔들리므로 **그림자로 최저 대비를 받쳐 준다.**
      */}
      <p
        className="mt-1 text-body-sm tracking-wide text-n-0/75"
        style={{ textShadow: '0 1px 3px rgba(10,27,52,0.5)' }}
      >
        {getTeamFullName(row.teamCode)}
      </p>
      <p
        className="text-metric-xl leading-none tabular-nums text-n-0"
        style={{ textShadow: '0 2px 10px rgba(10,27,52,0.45)' }}
      >
        {percent(row.poolHitRate)}
      </p>
      <p
        className="mt-2 text-body-sm tabular-nums text-n-0/55"
        style={{ textShadow: '0 1px 3px rgba(10,27,52,0.5)' }}
      >
        {row.memberCount}명 · {row.settledBets}건
      </p>
    </div>
  )
}

/**
 * 순위 한 줄.
 *
 * ## 🔴 구단 색이 **상자 자체**를 만든다
 *
 * 막대만 구단색으로 칠했더니 **붉은 팀끼리(KIA `#EA0029` · SSG `#CE0E2D` · LG `#C40037`)
 * 붙어 있으면 구분이 안 됐다.** 색을 더 정확히 고르는 것으로는 풀리지 않는다 — 실제로
 * 비슷한 색이기 때문이다.
 *
 * 그래서 색이 **한 가지 역할만 하지 않게** 한다.
 *
 * - 왼쪽 순위 블록을 구단색으로 **꽉 채운다** (큰 면적 + 순위 숫자가 흰 글씨로 얹힌다)
 * - 테두리를 구단색으로 두른다
 * - 로고를 크게 세운다 — **결국 팀을 가르는 것은 색이 아니라 로고다**
 *
 * 붉은 팀 셋이 나란히 와도 순위 숫자와 로고가 달라 섞이지 않는다.
 */
function TeamRow({
  row,
  best,
  isMine,
  ref,
}: {
  row: TeamRankingRow
  best: number
  isMine: boolean
  ref: (node: HTMLElement | null) => void
}) {
  const color = getTeamColor(row.teamCode) ?? FALLBACK_COLOR
  const logo = getTeamLogo(row.teamCode)
  const rate = row.poolHitRate ?? 0
  const share = best === 0 ? 0 : Math.max(6, Math.round((rate / best) * 100))
  const isLeader = row.rank === 1

  return (
    <li
      ref={ref}
      className={`flex items-stretch overflow-hidden rounded-md bg-n-0 ${
        isLeader ? 'relative' : ''
      }`}
      style={{
        /*
          테두리는 구단색이다. **1위만 라임 링이 한 겹 더 붙는다.**

          이 링은 원래 "내 구단" 표시였는데, 자기 구단은 로고만 봐도 아니까 그 자리를
          1위에게 넘겼다 — 라임은 브랜드 accent 라 화면에서 한 곳만 차지해야 한다.
        */
        boxShadow: isLeader
          ? `0 0 0 2px ${color}, 0 0 0 5px var(--color-lime)`
          : `0 0 0 2px ${color}`,
      }}
    >
      {/* 순위 블록 — 구단색이 가장 넓게 쓰이는 자리다. 1위는 왕관을 얹는다. */}
      <span
        className={`flex shrink-0 flex-col items-center justify-center tabular-nums text-n-0 ${
          isLeader ? 'w-16 gap-0.5' : 'w-14'
        }`}
        style={{ backgroundColor: color }}
      >
        {isLeader && <CrownMark />}
        <span className={isLeader ? 'text-metric-lg' : 'text-metric-md'}>{row.rank}</span>
      </span>

      <span
        className={`flex min-w-0 flex-1 items-center gap-4 px-4 ${isLeader ? 'py-4' : 'py-3'}`}
      >
        {/* 로고는 크게. 비슷한 색을 가르는 마지막 수단이다. 1위는 한 단계 더 크다. */}
        <span
          aria-hidden="true"
          className={`flex shrink-0 items-center justify-center rounded-full bg-n-0 ${
            isLeader ? 'h-16 w-16' : 'h-14 w-14'
          }`}
          style={{ boxShadow: `0 0 0 2px ${isLeader ? color : `${color}22`}` }}
        >
          {/*
            🔴 아래 `object-contain` 을 빼면 로고가 눌린다. 맞대결(`DuelSide`)에서 이미 한 번
            겪은 것과 같은 문제다 — 정사각은 두산뿐이고 SSG 는 1.69:1 이라 41% 찌그러진다.
          */}
          {logo === undefined ? (
            <span className="text-h5 text-navy">{row.teamCode.slice(0, 2)}</span>
          ) : (
            <img
              alt=""
              className={`object-contain ${isLeader ? 'h-12 w-12' : 'h-10 w-10'}`}
              src={logo}
            />
          )}
        </span>

        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span
              className={`truncate text-navy ${isLeader ? 'text-h3' : 'text-h5'}`}
            >
              {getTeamFullName(row.teamCode)}
            </span>
            {/*
              1위에 "선두" 배지를 달지 않는다. 왕관 · 라임 링 · 큰 글씨 · 큰 로고가 이미
              네 번 말하고 있어, 글자 배지는 다섯 번째 같은 말일 뿐이다.

              "내 구단" 은 **글자 배지만** 남긴다. 링까지 두르면 1위 표시와 겹쳐 무엇이
              강조인지 흐려지는데, 자기 구단은 로고만 봐도 알아본다.
            */}
            {isMine && (
              <span className="shrink-0 rounded-sm border border-navy px-2 py-0.5 text-body-sm text-navy">
                내 구단
              </span>
            )}
          </span>

          <span aria-hidden="true" className="mt-1.5 block h-1.5 rounded-sm bg-n-50">
            <span
              className="block h-1.5 rounded-sm"
              style={{ width: `${share}%`, backgroundColor: color }}
            />
          </span>
        </span>

        <span className="w-24 shrink-0 text-right">
          <span className="block text-metric-sm tabular-nums text-navy">
            {percent(row.poolHitRate)}
          </span>
          <span className="block text-body-sm text-n-400">적중률</span>
        </span>

        {/*
          🔴 `memberAvgHitRate`(1인 1표)를 여기 두지 않는다.

          **팀원이 모두 같은 횟수를 참여하면 `poolHitRate` 와 수학적으로 같은 값**이다 —
          `pool = Σ적중/(m·n)` 이고 `memberAvg = (h₁/n + … + hₘ/n)/m` 도 같은 식이 된다.
          실측에서 10팀 중 9팀이 소수점 넷째 자리까지 일치했고, 나머지 하나의 차이(0.0008)도
          회원별 적중률을 반올림한 뒤 평균내서 생긴 오차였다.

          같은 숫자를 두 번 보여 주면 **읽는 사람이 둘 중 뭘 믿어야 하나 멈칫한다.**
          참여 횟수가 회원마다 크게 갈리는 날이 오면 그때 되살린다 — 서버는 계속 내려준다
          (`TeamRankingItemDto.memberAvgHitRate`, 계산 비용이 0 이라 뺄 이유가 없다).
        */}

        <span className="w-24 shrink-0 text-right">
          <span className="block text-body tabular-nums text-n-500">{row.memberCount}명</span>
          <span className="block text-body-sm text-n-400 tabular-nums">{row.settledBets}건</span>
        </span>
      </span>
    </li>
  )
}

/** 1위가 화면을 차지하는 몫이 이 값을 넘지 않는다. 0.70 = 최대 70:30. */
const MAX_SHARE = 0.7

/** 로고 크기 범위. 자리 높이는 늘 `LOGO_MAX` 라 양쪽 글자가 어긋나지 않는다. */
const LOGO_MIN = 72
const LOGO_MAX = 120

/**
 * 색 면을 좌우로 넓혀 두는 여유(px).
 *
 * 두 가지를 감당해야 한다.
 *
 * 1. `seam-sway` 가 면 전체를 ±16px 민다 — 불길의 빠른 깜빡임 아래 깔리는 느린 조류다
 * 2. `#clash-warp` 의 변위가 가장자리를 최대 `WARP_SCALE / 2` 만큼 끌어당긴다
 *
 * 🔴 **모자라면 밀린 쪽 끝에 무대(네이비)가 드러난다.** 둘을 더한 값보다 넉넉해야 한다 —
 * 지금은 `16 + 70/2 = 51` 이라 56 으로 5px 여유를 둔다.
 *
 * ⚠️ **`WARP_SCALE` 을 키우면 여기도 같이 키워야 한다.** 한 번 어긋난 적이 있다 — 변위를
 * 56 에서 70 으로 올리면서 이 값을 44 에 두는 바람에 필요량(51)보다 7px 모자랐다.
 */
const SWAY = 56

/** 이만큼(%p) 벌어지면 최대 우세로 그린다. */
const FULL_LEAD = 0.15

/**
 * 맞대결 화면 분할 비율.
 *
 * ## 🔴 비율이 아니라 **격차**로 계산한다
 *
 * 처음에는 `a / (a + b)` 를 썼다. 직관적이지만 **적중률처럼 둘 다 큰 값일 때 구조적으로
 * 0.5 에 붙는다** — 실측에서 `90.2%` 대 `80.0%`, 즉 10%p 나 벌어진 대결이 `0.53` 으로
 * 나왔다. 화면상 53:47 이라 우세가 보이지 않았다.
 *
 * 이 판에서 사람이 느끼는 우세는 "몇 배냐" 가 아니라 **"몇 %p 앞서냐"** 다. 그래서 차이를
 * 바로 쓴다. 15%p 면 팀 적중률로는 압도적이라 그 지점을 최대(70:30)로 잡았다.
 *
 * ```text
 *    0%p 차 → 50:50      5%p → 57:43
 *   10%p 차 → 63:37     15%p 이상 → 70:30
 * ```
 *
 * 최대를 70:30 에 묶어 둔 것은 **진 팀이 화면에서 사라지지 않게** 하기 위해서다 — 30% 면
 * 로고와 구단명이 온전히 들어간다.
 *
 * @param lead 1위 적중률. `null` 이면 비교할 것이 없어 반반이다
 * @param chase 2위 적중률
 */
function duelShare(lead: number | null, chase: number | null): number {
  if (lead === null || chase === null) return 0.5

  const gap = Math.max(0, lead - chase)
  const advantage = Math.min(MAX_SHARE - 0.5, (gap / FULL_LEAD) * (MAX_SHARE - 0.5))

  return 0.5 + advantage
}

/** 1위 왕관. 순위 블록의 숫자 위에 얹혀 **색을 못 보는 사람에게도** 1위가 드러난다. */
function CrownMark() {
  return (
    <svg
      aria-hidden="true"
      className="h-4 w-4"
      fill="currentColor"
      viewBox="0 0 24 24"
    >
      <path d="M3 8l4.5 3.5L12 5l4.5 6.5L21 8l-1.8 10H4.8L3 8z" />
    </svg>
  )
}

