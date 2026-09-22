import { useId } from 'react'

import { getTeamColor } from '../lib/teamInfo'
import { useCardImage } from '../lib/useCardImage'

/**
 * FUT 선수 카드의 **방패 실루엣** (S15P21A503-858).
 *
 * 100×150 좌표계(2:3)다. 참고한 FUT 카드의 비율이 462×693 ≈ 2:3 이라 그대로 맞췄다.
 *
 * ```text
 *   ┌───╲ ╱───┐      어깨는 거의 평평하고 가운데만 얕게 V (y=4 → 12)
 *   │         │
 *   │         │      몸통은 곧게 (… y=90)
 *    ╲       ╱       아래로 **살짝 오목하게** 좁아지며
 *      ╲   ╱
 *        ╲╱          한 점으로 모인다 (50,146)
 * ```
 *
 * 🔴 **둥근 사각형으로는 카드로 안 읽힌다.** 처음에 `rounded-md` 로 만들었더니 *"그냥 세로로
 * 긴 썸네일"* 이었다. FUT 카드를 카드로 만드는 것은 **위 V 홈과 아래 뾰족한 끝** 두 가지다 —
 * 그 둘이 없으면 테두리를 아무리 꾸며도 액자다.
 *
 * ## 🔴 두 번 틀렸다 — 하트, 그리고 베어 문 자국
 *
 * | 시도 | 무엇이 됐나 | 원인 |
 * |---|---|---|
 * | 1 | **밸런타인 하트** | 어깨를 `C` 로 둥글게 솟구고 홈을 y=18 까지 파냈다 |
 * | 2 | **베어 문 자국** | 홈을 `L41 4 L50 12 L59 4` 로 **좁고 뾰족하게** 꺾었다 |
 *
 * 2차의 홈은 폭이 18인데 깊이가 8이라 각도가 급했다 — 방패의 일부가 아니라 **직사각형에
 * 낸 흠집**으로 읽힌다. 참고한 FUT 카드의 홈은 **폭이 깊이의 세 배 가까이**이고, 어깨에서
 * 홈으로 내려가는 선이 꺾이지 않고 **이어진다.** 그래서 직선 두 개를 버리고 좌우 대칭
 * `C` 두 개로 바꿔 폭 24 · 깊이 7 로 완만하게 눕혔다.
 *
 * 모서리 반경도 4 → 7 로 키웠다. 4 는 거의 직각이라 위가 여전히 판자처럼 보였다.
 */
const SHIELD =
  'M11 4 L38 4 C44 4 46 11 50 11 C54 11 56 4 62 4 L89 4 ' +
  'C94 4 96 6 96 11 L96 86 C96 108 84 128 50 146 ' +
  'C16 128 4 108 4 86 L4 11 C4 6 6 4 11 4 Z'

/**
 * 테두리 금색.
 *
 * 🔴 **시상대 메달의 금(`MEDALS[1]`)과 같은 값이다.** 한 화면에 금이 두 군데(1위 고리와
 * 카드 테두리) 나오는데 색이 다르면 **다른 등급처럼 읽힌다.** 그 파일이 *"디자인 토큰이
 * 아니다 — 우리가 고르는 색이 아니라 이미 뜻이 정해져 있는 색"* 이라고 적어 둔 것과 같은
 * 이유로 여기서도 토큰을 늘리지 않고 상수로 둔다.
 *
 * ⚠️ 값을 고칠 일이 생기면 **`Podium.tsx` 의 `MEDALS[1]` 과 함께** 고친다.
 */
const GOLD = { face: '#E3A81E', edge: '#9C7208', hi: '#FFF0B8' } as const

/** 카드 바닥. `navy` · `navy-d2` 토큰의 실제 값이다 — SVG 는 CSS 변수를 그라데이션에 못 받는다. */
const BODY = { top: '#17355f', bottom: '#0a1b34' } as const

/**
 * 회원 선수 카드 — **사진 한 장이 전부다** (S15P21A503-858).
 *
 * ## 왜 동그라미가 아닌가
 *
 * 카드 NFT 는 *"내 선수 카드"* 다. 원으로 잘라 40px 아바타에 넣으면 **프로필 사진 한 장**으로
 * 읽힌다 — 발행할 이유였던 "물건" 의 성격이 사라진다.
 *
 * ## 🔴 카드 위에 글자를 올리지 않는다
 *
 * 한때 FIFA 처럼 **지표 값·닉네임·구단 로고**를 얹었다가 걷어냈다. 셋 다 **바로 옆에 이미
 * 글자로 있다** — 목록은 같은 행의 지표 열과 회원 칸이, 모달은 제목과 능력치 표가 말한다.
 * 게다가 글자를 읽히게 하려면 사진 위에 어둠을 한 겹 깔아야 하는데, 그 순간 **보여주려던
 * 사진이 가려진다.** 카드가 할 일은 사진을 보여주는 것 하나다.
 *
 * ## 🔴 시상대(1~3위)는 여전히 동그라미다
 *
 * 거기는 메달 고리·월계관·후광이 이미 카드 노릇을 하고 있어, 그 안에 또 카드를 넣으면
 * 테두리가 세 겹이 된다.
 *
 * ## 카드 틀은 **우리가 그린다** — NFT 이미지는 인물 사진일 뿐이다
 *
 * 생성 카드의 비율이 아직 정해져 있지 않다 (`docs/ai_api_contract.md` §7 이 *"계약만 확정,
 * 구현 전"*). 실측 표본은 **1024×1024 정사각**이었다. 원본 비율에 기대어 틀을 짜면 GPU 쪽이
 * 바뀌는 순간 화면이 깨지므로, **틀은 고정하고 사진은 `slice`(= `object-cover`)로 채운다.**
 */
export function MemberCard({
  cardImageCid,
  nickname,
  team,
  size,
}: {
  /** `null` = 카드를 발행하지 않았다. 그래도 **틀은 그린다** */
  cardImageCid: string | null
  nickname: string
  team: string | null
  /** `sm` = 순위 목록(48px) · `lg` = 회원 상세(128px) */
  size: 'sm' | 'lg'
}) {
  const { src, onError } = useCardImage(cardImageCid)
  const teamColor = getTeamColor(team)
  const isLarge = size === 'lg'

  /*
    🔴 **id 를 상수로 박으면 안 된다.** `clipPath`·`linearGradient` 는 문서 전역에서 id 로
    찾는다 — 목록에 카드가 17장이면 같은 id 가 17개가 되고, 브라우저는 **맨 처음 것 하나만**
    쓴다. 지금은 모양이 같아 티가 안 나지만 크기별로 그라데이션이 갈리는 순간 전부 어긋난다.
  */
  const uid = useId()
  const clipId = `${uid}-clip`
  const goldId = `${uid}-gold`
  const bodyId = `${uid}-body`
  const fadeId = `${uid}-fade`
  const bandId = `${uid}-band`

  return (
    /*
      `aria-hidden` 이다 — 닉네임·지표·구단이 전부 바로 옆에 글자로 있어, 읽어 주면 같은 것을
      두 번 듣는다. 목록 행과 모달 제목이 이미 이름을 말한다.
    */
    <svg
      aria-hidden="true"
      className={`block shrink-0 ${isLarge ? 'w-32' : 'w-12'}`}
      viewBox="0 0 100 150"
    >
      <defs>
        <clipPath id={clipId}>
          <path d={SHIELD} />
        </clipPath>

        {/*
          금속 광택. 시상대 고리는 **원뿔** 그라데이션을 쓴다 — 원형이라 각도마다 빛이 달라야
          해서다. 여기는 방패라 위에서 빛이 드는 **사선**이 맞다. 어두움–바탕–하이라이트를
          한 번만 반복하는 것도 같은 이유다: 각진 윤곽에서 두 번 반짝이면 어디가 앞면인지
          알 수 없어진다.
        */}
        <linearGradient id={goldId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor={GOLD.edge} />
          <stop offset="28%" stopColor={GOLD.face} />
          <stop offset="46%" stopColor={GOLD.hi} />
          <stop offset="64%" stopColor={GOLD.face} />
          <stop offset="100%" stopColor={GOLD.edge} />
        </linearGradient>

        <linearGradient id={bodyId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={BODY.top} />
          <stop offset="100%" stopColor={BODY.bottom} />
        </linearGradient>

        {/*
          세로 중앙 띠. 참고한 FUT 카드는 가운데를 금색 무늬 기둥이 세로로 가로지른다 —
          그 한 줄이 **좌우 대칭을 만들어** 카드를 카드로 보이게 한다. 무늬까지 그리면
          48px 에서 뭉개지므로 **밝기 차이만** 남겼다. 사진이 덮는 구간에서는 안 보이고
          아래 패널과 미발행 카드에서 드러난다.
        */}
        <linearGradient id={bandId} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor={BODY.top} stopOpacity="0" />
          <stop offset="50%" stopColor="#325e9b" stopOpacity="0.55" />
          <stop offset="100%" stopColor={BODY.top} stopOpacity="0" />
        </linearGradient>

        {/*
          사진이 아래 패널로 **녹아들게** 한다. 딱 잘리면 사진이 카드에 얹힌 스티커로 보이고,
          FUT 카드에서 선수 발밑이 어둠에 잠기는 것이 바로 이 처리다.
        */}
        <linearGradient id={fadeId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={BODY.bottom} stopOpacity="0" />
          <stop offset="45%" stopColor={BODY.bottom} stopOpacity="0.9" />
          <stop offset="62%" stopColor={BODY.bottom} stopOpacity="1" />
          <stop offset="100%" stopColor={BODY.bottom} stopOpacity="1" />
        </linearGradient>
      </defs>

      <g clipPath={`url(#${clipId})`}>
        <rect fill={`url(#${bodyId})`} height="150" width="100" x="0" y="0" />
        <rect fill={`url(#${bandId})`} height="150" width="52" x="24" y="0" />

        {src === null ? (
          /*
            미발행 — **틀은 그대로 두고 사진 자리에만 첫 글자**를 넣는다. 카드를 안 그리면
            목록에 모양이 두 가지가 되어 행마다 높이가 달라지고, 무엇보다 *"여기 사진이
            들어간다"* 는 것이 안 보인다.

            글자를 올리지 않는다는 규칙과 어긋나지 않는다 — 사진을 **덮는** 글자가 아니라
            사진이 **없을 때 그 자리를 지키는** 글자다.
          */
          <text
            dominantBaseline="central"
            fill="#638ac1"
            fontSize="34"
            textAnchor="middle"
            x="50"
            y="64"
          >
            {nickname.slice(0, 1)}
          </text>
        ) : (
          /*
            `slice` 가 CSS 의 `object-cover` 다. 표본이 정사각이라 2:3 틀에서는 좌우가 잘린다 —
            얼굴이 가운데 있는 사진이므로 채우는 쪽이 맞다.

            🔴 `y=2` 부터 `height=118` 이다. 방패 **위쪽 몸통을 꽉 채우되 아래 패널은 비운다** —
            FUT 카드에서 선수가 위쪽에 서고 아래는 이름·능력치 자리인 그 구성이다. 우리는
            거기에 글자를 안 넣지만, 그 **여백 자체가 카드로 읽히게 하는 부분**이다.
          */
          <image
            height="122"
            href={src}
            onError={onError}
            preserveAspectRatio="xMidYMid slice"
            width="100"
            x="0"
            y="0"
          />
        )}

        <rect fill={`url(#${fadeId})`} height="70" width="100" x="0" y="80" />

        {/*
          사진 구역과 아래 패널을 가르는 금 실선. 참고 카드도 같은 자리에서 위(선수)와
          아래(이름·능력치)를 나눈다 — **면을 둘로 가르는 선 하나가 "칸이 있는 물건" 으로
          읽히게 한다.** 우리는 아래 칸을 비워 두지만 가르는 일은 그대로 한다.

          🔴 **선을 어두운 면 위에 놓아야 한다.** 한때 y=104 였는데 그 높이에서는 페이드가
          아직 옅어 **선수 가슴 위에 금색 줄이 그어진** 꼴이었다. 페이드가 완전히 덮는
          y=118 아래로 내려 두 줄 다 패널 안에 들어가게 했다.
        */}
        <rect fill={GOLD.face} height="0.7" opacity="0.6" width="80" x="10" y="118" />

        {/*
          구단 색은 **가로 한 줄**로만 쓴다. 시상대가 *"구단 색을 고리에 둘렀다가 뺐다 — 메달
          색 옆에 다른 색이 붙으면 고리가 두 겹으로 읽힌다"* 며 밑단 선으로 옮긴 것과 같은
          규칙이다. 금 테두리 옆에 구단 색을 두르면 여기서도 테두리가 두 겹이 된다.
        */}
        {teamColor !== undefined && (
          <rect fill={teamColor} height="2.6" width="44" x="28" y="126" />
        )}

        {/*
          🔴 **테두리를 `clipPath` 안에서 그린다.** 선은 경로를 가운데 두고 양쪽으로 퍼지므로,
          클립이 바깥 절반을 잘라 **안쪽으로만 남는다** — 실루엣이 한 픽셀도 굵어지지 않으면서
          테두리 두께가 정확히 절반(3)이 된다. 밖에서 그리면 방패가 6만큼 뚱뚱해진다.
        */}
        <path
          d={SHIELD}
          fill="none"
          stroke={`url(#${goldId})`}
          strokeLinejoin="round"
          strokeWidth="9"
        />
        {/*
          🔴 **안쪽 선을 `scale()` 로 만들지 않는다.** 한때 같은 경로를 0.88 로 줄여 겹쳤는데,
          중심 기준 축소는 **균일한 안쪽 여백이 아니다** — 중심에서 먼 아래 꼭짓점일수록 많이
          당겨져 테두리에서 떨어지고, 결국 방패를 따라가지 않는 선이 하나 떠다녔다.
          안쪽 여백을 제대로 만들려면 경로를 오프셋해야 하는데 SVG 에 그 연산이 없다.

          대신 **같은 경로에 얇은 밝은 선 한 줄**만 겹친다. 굵은 선의 한가운데 놓이므로 금테
          안쪽이 밝아져 금속판 단차처럼 보인다 — 선 두 줄이 아니라 한 줄로 같은 인상을 낸다.

          `strokeLinejoin="round"` 는 **아래 꼭짓점 때문**이다. 기본값(miter)은 예각에서 선을
          뾰족하게 잇대어 두께의 몇 배로 튀어나온 혹을 만든다.
        */}
        <path
          d={SHIELD}
          fill="none"
          opacity="0.55"
          stroke={GOLD.hi}
          strokeLinejoin="round"
          strokeWidth="1.2"
        />
      </g>
    </svg>
  )
}
