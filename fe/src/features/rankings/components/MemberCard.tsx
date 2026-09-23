import { useId } from 'react'

import { getTeamColor } from '../lib/teamInfo'
import { CARD_IMAGE_WIDTH } from '@/features/nft-cards'

import { useCardImage } from '../lib/useCardImage'
import type { RankingRow } from '../model/types'

/**
 * 도트 격자에서 점 목록을 `path` 로 바꾼다. 수직·수평 선분만 쓰므로 `L` 뿐이다.
 *
 * 🔴 곡선(`C`)을 한 번이라도 쓰면 그 변만 매끄럽게 렌더돼 **도트 틀 안에서 혼자 튄다.**
 */
function toPath(points: readonly (readonly [number, number])[]): string {
  return `${points.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x} ${y}`).join(' ')} Z`
}

/**
 * 색을 밝게(`+`)·어둡게(`−`) 만든다.
 *
 * ## 🔴 도트가 "단색이라 어설퍼 보이는" 것을 푸는 열쇠다
 *
 * 앞선 판은 구단 색을 **한 가지**로만 썼다. 잘 만든 도트 그림은 같은 색을 **네다섯 단계**로
 * 나눠 면마다 다른 단계를 쓴다 — 그 층이 없으면 색종이를 오려 붙인 것처럼 보인다.
 * 구단 색은 10개가 제각각이라 단계를 손으로 적을 수 없어, 하나에서 **파생**시킨다.
 *
 * @param amount `1` 이면 흰색, `-1` 이면 검정. 0.18 · −0.35 처럼 잘게 쓴다
 */
function shade(hex: string, amount: number): string {
  const n = Number.parseInt(hex.slice(1), 16)
  const channels = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) =>
    Math.round(amount >= 0 ? c + (255 - c) * amount : c * (1 + amount)),
  )
  return `#${channels.map((c) => c.toString(16).padStart(2, '0')).join('')}`
}

/**
 * 카드 윤곽 — **방패** (S15P21A503-858).
 *
 * 격자는 `viewBox="0 0 56 80"` (0.7 = 레퍼런스 FC 카드의 451:647 비율). **모든 값이 정수여야
 * 한다** — 하나라도 소수면 그 변만 안티에일리어싱이 걸려 도트 틀에서 흐려진다.
 *
 * ## 위 모양 — 봉우리 둘 + 가운데 뿔, **셋 다 같은 높이**
 *
 * ```text
 *      ╱‾‾╲ ╱╲ ╱‾‾╲       세 꼭대기가 전부 y=2 다
 *    ╱      ╲╱     ╲      사이 골은 y=5 — 3칸만 내려앉는다 (얕게)
 *   ╱                ╲    모서리(y=12)에서 길게 올라온다
 *  │                  │
 *  │                  │   옆구리는 곧게 — 높이의 72% 까지
 *  └┐                ┌┘
 *    └┐            ┌┘     계단을 밟으며 좁아지고
 *      └┐        ┌┘
 *        └──────┘         바닥은 8칸 평평하게 모인다
 * ```
 *
 * | 부위 | 값 | 왜 |
 * |---|---|---|
 * | 세 꼭대기 | 전부 `y=2` | 높이가 갈리면 가운데가 **혼자 튀어나온 가시**로 보인다 |
 * | 봉우리 | 폭 6칸 (x 16~21 · 35~40) | 평평한 구간이 있어야 *둥근 봉우리*로 읽힌다 |
 * | 가운데 뿔 | 폭 2칸 (x 27~29) | 같은 높이라도 **좁으면 뿔**, 넓으면 봉우리다 |
 * | 사이 골 | `y=5` (3칸) | 깊으면 셋이 따로 놀고, 얕아야 **한 덩어리**로 모인다 |
 * | 셋의 간격 | 봉우리 끝 ~ 뿔이 6칸 | 가운데로 모아 두면 관(冠)처럼 읽힌다 |
 *
 * ## 🔴 아홉 번 만들었다. 여덟 번은 **방향을 거꾸로** 봤다
 *
 * | 시도 | 위 모양 |
 * |---|---|
 * | 1 · 5 · 6 | 평평 (둥근 사각형 · 직사각형 · 평평한 방패) |
 * | 2 · 3 · 4 · 7 · 8 | 가운데가 **아래로 파인 골** |
 * | **9 (지금)** | 가운데가 **위로 솟은 뿔** |
 *
 * 2~8차가 전부 같은 오독이다 — 가운데를 골로 봤다. 그러니 "골을 깊게·얕게·넓게" 를 아무리
 * 조절해도 맞을 수 없었다. **방향이 반대**인 것을 아홉 번째에야 알았다.
 *
 * ⚠️ 사진은 **y=6 부터**다. 골 바닥(y=5)보다 아래라 윤곽이 사진을 자르지 않는다 — 4차의
 * 실패(홈이 선수 모자를 물어뜯음)가 사진을 그보다 위에서 깐 데서 왔다.
 */
const CARD = toPath([
  // 왼쪽 위 모서리
  [0, 12], [1, 12], [1, 11], [2, 11], [2, 10], [3, 10], [3, 9],
  // 모서리에서 왼쪽 봉우리까지 — 길고 완만하게 (y 9→2)
  [4, 9], [4, 8], [6, 8], [6, 7], [8, 7], [8, 6], [10, 6], [10, 5],
  [12, 5], [12, 4], [14, 4], [14, 3], [16, 3], [16, 2],
  // 왼쪽 봉우리 — 평평한 6칸
  [21, 2],
  // 골 — 3칸만 내려앉는다
  [21, 3], [23, 3], [23, 4], [24, 4], [24, 5], [25, 5],
  // 🔴 가운데 뿔 — 같은 높이(y=2)지만 폭이 2칸이라 날카롭다
  [25, 4], [26, 4], [26, 3], [27, 3], [27, 2], [29, 2],
  // 뿔 내리막 (대칭. 중심이 28 이라 x → 56−x)
  [29, 3], [30, 3], [30, 4], [31, 4], [31, 5], [32, 5],
  // 오른쪽 봉우리
  [32, 4], [33, 4], [33, 3], [35, 3], [35, 2], [40, 2],
  // 오른쪽 봉우리에서 모서리까지
  [40, 3], [42, 3], [42, 4], [44, 4], [44, 5], [46, 5], [46, 6], [48, 6],
  [48, 7], [50, 7], [50, 8], [52, 8], [52, 9], [53, 9],
  // 오른쪽 위 모서리
  [53, 10], [54, 10], [54, 11], [55, 11], [55, 12], [56, 12],
  // 오른쪽 옆구리 — 곧게, 높이의 72% 까지
  [56, 58],
  // 오른쪽 아래 — 계단을 밟으며 좁아진다
  [55, 58], [55, 61], [54, 61], [54, 64], [53, 64], [53, 66], [52, 66], [52, 68],
  [51, 68], [51, 70], [49, 70], [49, 72], [47, 72], [47, 74], [44, 74], [44, 76],
  [41, 76], [41, 77], [38, 77], [38, 78], [35, 78], [35, 79], [32, 79], [32, 80],
  // 바닥 — 8칸 평평하게
  [24, 80],
  // 왼쪽 아래 (위와 대칭)
  [24, 79], [21, 79], [21, 78], [18, 78], [18, 77], [15, 77], [15, 76], [12, 76],
  [12, 74], [9, 74], [9, 72], [7, 72], [7, 70], [5, 70], [5, 68], [4, 68], [4, 66],
  [3, 66], [3, 64], [2, 64], [2, 61], [1, 61], [1, 58], [0, 58],
])

/** 구단을 모를 때의 바탕색. 색을 지어내지 않고 잉크색으로 둔다. */
const FALLBACK = '#17355f'

/**
 * 회원 선수 카드 — **레퍼런스 FC 카드의 방패를 도트로 옮긴 것** (S15P21A503-858).
 *
 * ## 🔴 카드 위에 글자를 하나도 올리지 않는다
 *
 * 레이팅·포지션·이름·스탯을 레퍼런스대로 얹어 봤다가 전부 걷어냈다. 담당자의 판단이고
 * 근거가 옳다 — 그 값들은 **바로 옆에 이미 글자로 있다.** 목록은 같은 행의 지표 열과 회원
 * 칸이, 모달은 제목과 능력치 표가 말한다. 카드에 다시 적으면 한 화면에 같은 값이 두 번
 * 나오고, 무엇보다 **보여주려던 사진이 글자에 덮인다.**
 *
 * 그래서 카드가 말하는 것은 셋뿐이다 — **사진 · 구단 색(홈플레이트) · 방패라는 형식.**
 *
 * ## 🔴 시상대(1~3위)는 여전히 동그라미다
 *
 * 거기는 메달 고리·월계관·후광이 이미 카드 노릇을 하고 있어, 그 안에 또 카드를 넣으면
 * 테두리가 세 겹이 된다.
 *
 * ## 🔴 색을 한 가지만 쓰지 않는다
 *
 * *"도트가 너무 단색이어서 어설퍼 보인다"* 는 지적을 받았다. 구단 색 하나에서 `shade()` 로
 * **다섯 단계**를 뽑아 바탕·테두리·면마다 다른 단계를 쓰고, 단 사이에 **디더링**(체커 무늬)을
 * 한 겹 깔았다. 도트 그림이 색 수가 적은 팔레트로 계조를 만드는 바로 그 방법이다.
 *
 * ## 사진은 인물만 쓴다
 *
 * 생성 카드의 비율이 아직 정해져 있지 않다 (`docs/ai_api_contract.md` §7 이 *"계약만 확정,
 * 구현 전"*). 실측 표본은 1024×1024 정사각 도트 그림이었다. 원본 비율에 기대어 틀을 짜면
 * GPU 쪽이 바뀌는 순간 화면이 깨지므로 **틀은 고정하고 사진은 `slice` 로 채운다.**
 */
export function MemberCard({ row, size }: { row: RankingRow; size: 'sm' | 'lg' }) {
  const { src, onError } = useCardImage(
    row.cardImageCid,
    size === 'lg' ? CARD_IMAGE_WIDTH.lg : CARD_IMAGE_WIDTH.sm,
  )
  const base = getTeamColor(row.supportedTeam) ?? FALLBACK

  /*
    구단 색 한 가지에서 뽑은 다섯 단계. 위가 밝고 아래로 갈수록 어둡다 — 빛은 위에서 온다.

    ## 🔴 원색이 화면에 **그대로 보이는 면**이 있어야 한다

    한때 `light 0.34 / mid 0.05 / base / dark −0.4` 였다. 그런데 바탕의 위 56% 가 `light`·`mid`
    였고 `base` 띠마저 디더링에 덮여, **카드 어디에도 구단 원색이 나오지 않았다** — 삼성
    `#074CA1` 이 화면에서는 `#5B89C1`·`#1355A6` 으로 보였다. 담당자가 *"틀 색이 구단색이랑
    살짝 다르다"* 고 한 것이 이것이다.

    지금은 **`base` 를 가운데 두고 위아래로만 벌린다.** 밝은 단은 위 30% 와 테두리에만 쓰고
    바탕의 가장 넓은 띠(30~65%)가 원색이다. 명암을 주되 **무엇의 색인지는 잃지 않는다.**
  */
  const tone = {
    lightest: shade(base, 0.55),
    light: shade(base, 0.2),
    dim: shade(base, -0.22),
    dark: shade(base, -0.45),
    darkest: shade(base, -0.7),
  }

  /*
    🔴 **id 를 상수로 박으면 안 된다.** `clipPath`·`linearGradient`·`pattern` 은 문서 전역에서
    id 로 찾는다 — 목록에 카드가 17장이면 같은 id 가 17개가 되고 브라우저는 맨 처음 것만 쓴다.
  */
  const uid = useId()
  const clipId = `${uid}-clip`
  const topId = `${uid}-top`
  const botId = `${uid}-bot`
  const bgId = `${uid}-bg`
  const ditherId = `${uid}-dither`
  const shadeId = `${uid}-shade`

  return (
    /*
      `aria-hidden` 이다 — 닉네임·지표·구단이 전부 바로 옆에 글자로 있어, 읽어 주면 같은 것을
      두 번 듣는다. 목록 행과 모달 제목이 이미 이름을 말한다.

      🔴 `shapeRendering="crispEdges"` 가 도트의 핵심이다. 없으면 브라우저가 변마다 반투명
      픽셀을 깔아 **계단을 부드럽게 뭉갠다** — 애써 계단으로 만든 윤곽이 도로 흐려진다.
    */
    <svg
      aria-hidden="true"
      className={`block shrink-0 ${size === 'lg' ? 'w-36' : 'w-12'}`}
      shapeRendering="crispEdges"
      viewBox="0 0 56 80"
    >
      <defs>
        <clipPath id={clipId}>
          <path d={CARD} />
        </clipPath>
        {/* 위아래를 따로 자른다 — 빛이 위에서 드는 금속 단차(베벨)를 만들기 위해서다. */}
        <clipPath id={topId}>
          <rect height="34" width="56" x="0" y="0" />
        </clipPath>
        <clipPath id={botId}>
          <rect height="32" width="56" x="0" y="48" />
        </clipPath>

        {/* 바탕 — 네 단으로 끊는다. 가운데 가장 넓은 띠가 **구단 원색**이다. */}
        <linearGradient id={bgId} x1="0.15" y1="0" x2="0.85" y2="1">
          <stop offset="0%" stopColor={tone.light} />
          <stop offset="30%" stopColor={tone.light} />
          <stop offset="30%" stopColor={base} />
          <stop offset="65%" stopColor={base} />
          <stop offset="65%" stopColor={tone.dim} />
          <stop offset="85%" stopColor={tone.dim} />
          <stop offset="85%" stopColor={tone.dark} />
          <stop offset="100%" stopColor={tone.dark} />
        </linearGradient>

        {/*
          🔴 **디더링.** 색 단이 바뀌는 자리에 체커 무늬를 한 겹 깔면 두 단이 섞여 보인다 —
          팔레트를 늘리지 않고 계조를 만드는 도트 그림의 기본 기법이고, *"단색이라 어설프다"*
          를 푸는 것이 정확히 이 한 겹이다. 2칸 타일에 1칸만 찍는다.

          ⚠️ **가장 밝은 단(`lightest`)을 22% 로 깔았다가 한 단(`light`)·12% 로 낮췄다.**
          전자는 카드 전체를 밝은 쪽으로 끌어올려 **원색 띠까지 다른 색으로 만들었다** —
          질감을 주려던 한 겹이 색을 바꿔 버리면 안 된다.
        */}
        <pattern height="2" id={ditherId} patternUnits="userSpaceOnUse" width="2">
          <rect fill={tone.light} height="1" width="1" x="0" y="0" />
          <rect fill={tone.light} height="1" width="1" x="1" y="1" />
        </pattern>

        {/*
          사진 아래로 드리우는 **그림자**.

          🔴 단 수가 두 번 문제가 됐다. 세 단일 때는 *"검은 선"* 이 그어진 것처럼 보였고,
          여섯 단으로 늘리자 이번엔 **가로 줄무늬**로 보였다 — 단이 적으면 선, 어중간하면
          줄무늬다. **아홉 단**으로 늘리고 한 단의 투명도 차이를 0.12~0.16 으로 좁히니
          비로소 "빛이 잦아드는 것" 으로 읽힌다.

          그래도 단으로 끊는 것은 유지한다: 부드럽게 녹이면 사진의 도트와 경계가 흐려져
          **그 부분만 사진이 뭉개진 것처럼** 보인다.
        */}
        <linearGradient id={shadeId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={tone.dark} stopOpacity="0" />
          <stop offset="12%" stopColor={tone.dark} stopOpacity="0" />
          <stop offset="12%" stopColor={tone.dark} stopOpacity="0.12" />
          <stop offset="24%" stopColor={tone.dark} stopOpacity="0.12" />
          <stop offset="24%" stopColor={tone.dark} stopOpacity="0.26" />
          <stop offset="36%" stopColor={tone.dark} stopOpacity="0.26" />
          <stop offset="36%" stopColor={tone.dark} stopOpacity="0.42" />
          <stop offset="48%" stopColor={tone.dark} stopOpacity="0.42" />
          <stop offset="48%" stopColor={tone.dark} stopOpacity="0.58" />
          <stop offset="60%" stopColor={tone.dark} stopOpacity="0.58" />
          <stop offset="60%" stopColor={tone.dark} stopOpacity="0.73" />
          <stop offset="72%" stopColor={tone.dark} stopOpacity="0.73" />
          <stop offset="72%" stopColor={tone.dark} stopOpacity="0.86" />
          <stop offset="84%" stopColor={tone.dark} stopOpacity="0.86" />
          <stop offset="84%" stopColor={tone.dark} stopOpacity="0.95" />
          <stop offset="94%" stopColor={tone.dark} stopOpacity="0.95" />
          <stop offset="94%" stopColor={tone.dark} stopOpacity="1" />
          <stop offset="100%" stopColor={tone.dark} stopOpacity="1" />
        </linearGradient>
      </defs>

      <g clipPath={`url(#${clipId})`}>
        <rect fill={`url(#${bgId})`} height="80" width="56" x="0" y="0" />
        {/* 디더링은 위쪽 밝은 구간에만 — 아래는 사진과 그림자가 덮어 보이지 않는다. */}
        <rect fill={`url(#${ditherId})`} height="80" opacity="0.12" width="56" x="0" y="0" />

        {src === null ? (
          /*
            미발행 — 틀은 그대로 두고 사진 자리에만 첫 글자를 넣는다. 카드를 안 그리면 목록에
            모양이 두 가지가 되어 행마다 높이가 달라지고, *"여기 사진이 들어간다"* 도 안 보인다.

            글자를 안 올린다는 규칙과 어긋나지 않는다 — 사진을 **덮는** 글자가 아니라 사진이
            **없을 때 그 자리를 지키는** 글자다.
          */
          <text
            dominantBaseline="central"
            fill={tone.lightest}
            fontSize="20"
            shapeRendering="auto"
            textAnchor="middle"
            x="28"
            y="34"
          >
            {row.nickname.slice(0, 1)}
          </text>
        ) : (
          /*
            🔴 사진이 **폭을 다 쓴다.** 글자를 안 올리므로 레퍼런스처럼 왼쪽에 수치 자리를
            비울 이유가 없다.

            🔴 `imageRendering: 'pixelated'` — 기본값은 축소할 때 이웃 픽셀을 섞어 **도트를
            흐리게** 만든다. 틀을 도트로 만든 이유가 사진과 맞추려는 것이므로 사진도 도트로 둔다.
          */
          <image
            height="66"
            href={src}
            onError={onError}
            preserveAspectRatio="xMidYMid slice"
            style={{ imageRendering: 'pixelated' }}
            width="56"
            x="0"
            y="6"
          />
        )}

        <rect fill={`url(#${shadeId})`} height="34" width="56" x="0" y="46" />

        {/*
          🔴 **바닥에 아무것도 얹지 않는다.**

          세 번 시도해 세 번 촌스러워졌다.

          | 얹은 것 | 왜 촌스러웠나 |
          |---|---|
          | 가로줄 하나 | 허전한데 줄만 하나 그어 놓아 미완성으로 보였다 |
          | 홈플레이트(오각형) | **바닥 한가운데 떠 있는 납작한 파란 도형** — 스티커 같았다 |
          | 구단색 안쪽 띠 | 아래 윤곽을 따라 도는 **두꺼운 파란 말굽** 이 됐다 |

          공통점은 **바닥을 "채워야 할 빈 칸" 으로 본 것**이다. 아니다 — 여기는 사진이
          잦아드는 자리이고, 그 자체가 마감이다. 레퍼런스 카드에서 이 자리를 채우는 것은
          이름과 능력치인데 **우리는 글자를 안 올리기로 했으므로 비는 것이 맞다.**

          그래서 지금 바닥에 있는 것은 **카드 바탕 그 자체**뿐이다 — 같은 그라데이션, 같은
          디더링이 이어진다. 사진이 거기로 녹아들 뿐 경계도 물건도 없다.
        */}

        {/*
          🔴 **테두리를 `clipPath` 안에서 그린다.** 선은 경로를 가운데 두고 양쪽으로 퍼지므로,
          클립이 바깥 절반을 잘라 **안쪽으로만 남는다** — 실루엣이 한 칸도 굵어지지 않는다.

          두 겹이다. 굵은 것(4칸 → 안쪽 2칸)을 어두운 단으로 깔고 가는 것(2칸 → 안쪽 1칸)을
          가장 밝은 단으로 덮으면 **바깥 한 칸이 밝고 안쪽 한 칸이 어둡다** — 판이 두 장 겹친
          두께가 그렇게 생긴다.

          ⚠️ 굵기가 **짝수**여야 한다. 홀수면 안쪽 경계가 칸 가운데에 떨어져 그 줄만 흐려진다.
        */}
        <path d={CARD} fill="none" stroke={tone.darkest} strokeWidth="4" />
        <path d={CARD} fill="none" stroke={tone.lightest} strokeWidth="2" />

        {/*
          🔴 **베벨 — 도트 금속의 핵심이다.** 그라데이션만으로는 어느 면이 앞인지 안 보인다.
          도트 그림은 **빛이 위에서 온다**는 약속 아래 위쪽 모서리를 밝게 아래쪽을 어둡게 찍어
          두께를 만든다. 같은 경로를 위 절반·아래 절반으로 나눠 잘라 그 한 겹을 얹는다.
        */}
        <path
          clipPath={`url(#${topId})`}
          d={CARD}
          fill="none"
          opacity="0.6"
          stroke="#ffffff"
          strokeWidth="2"
        />
        <path
          clipPath={`url(#${botId})`}
          d={CARD}
          fill="none"
          opacity="0.5"
          stroke={tone.dark}
          strokeWidth="2"
        />
      </g>
    </svg>
  )
}
