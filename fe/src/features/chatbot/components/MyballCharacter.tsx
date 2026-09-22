import { useRef, type RefObject } from 'react'

import { useBallGaze } from '@/features/chatbot/hooks/useBallGaze'
import { useBallRoll } from '@/features/chatbot/hooks/useBallRoll'

/*
  눈의 자리. **원본 렌더에서 픽셀로 재서 얻은 값이다** — 눈이 있는 버전과 없는 버전에 같은
  정사각 크롭을 씌운 뒤, 검은 덩어리의 바운딩 박스를 재 이미지 대비 비율로 환산했다.

  🔴 **`public/chatbot/ball-body.png` 를 갈아 끼우면 이 값도 다시 재야 한다.** 눈은 몸통
  이미지 위에 얹힌 별개의 요소라, 이미지의 공 위치가 조금만 달라져도 눈이 떠 보인다.
*/
const EYE = {
  leftX: '38.3%',
  rightX: '62.3%',
  y: '51.5%',
  width: '10.2%',
  height: '15.5%',
} as const

/**
 * 경기 상세에서 공 위에 얹히는 헬멧과 불꽃 (S15P21A503-680).
 *
 * ## 왜 덧레이어인가
 *
 * 🔴 **몸통 이미지를 갈아 끼우지 않는다.** 몸통은 굴림 때문에 회전하는데, 헬멧이 공과 같이
 * 도는 것은 어색하다. 별개 층으로 두면 **실밥만 돌고 헬멧은 제자리**다 — 눈을 따로 얹는
 * 이유와 같다. `EYE` 좌표를 다시 잴 필요도 없다.
 *
 * `mb-squash` 안에 있으므로 착지할 때 공과 함께 눌린다. 쓰고 있는 것이니 같이 눌리는 게 맞다.
 *
 * ## 이 숫자들은 어디서 왔나
 *
 * 🔴 **완성본 렌더와 헬멧 자산은 같은 그림이 아니다.** 둘 다 받아서 비교해 보니 헬멧이
 * 서로 다른 크기·다른 높이에 그려져 있었다(중심 세로줄에서 완성본 226~499, 헬멧 자산
 * 324~647). 가로 배율까지 행마다 0.90~0.95 로 흔들려 **한 번의 확대·이동으로는 겹칠 수
 * 없다.** 그래서 "완성본 좌표를 그대로 옮긴다" 는 방법을 버렸다.
 *
 * 대신 **두 지점만 맞춘다.**
 *
 * | | 기준 | 값 |
 * |---|---|---|
 * | 크기·가로 | 두 눈 사이 거리 | 완성본 228px : 우리 122.9px → 배율 0.539 → 폭 **132%** |
 * | 세로 | 챙 아래끝과 눈 위끝 사이 | 완성본에서 공 지름의 **12.9%** → 우리도 12.7% (`top -36%`) |
 *
 * 가로는 원본도 우리도 눈이 한가운데라 `-(132-100)/2 = -16%` 로 떨어진다.
 *
 * ⚠️ **챙 아래끝은 자산마다 다른 자리에 있다.** 헬멧 자산에서는 `y=647/1254` 다. 처음에
 * 완성본 값(`y=506`)으로 계산해 **챙이 눈을 덮는 자리에 놓았었다** — 화면으로 보고서야
 * 알았다. 다시 잴 때 이 값을 자산에서 직접 확인한다.
 *
 * 🔴 **이미지를 갈아 끼우거나 `EYE` 를 건드리면 세 값을 다시 재야 한다.**
 */
const HELMET =
  'pointer-events-none absolute left-[-16%] top-[-36%] h-[132%] w-[132%] max-w-none select-none'

/**
 * 마이볼 — 몸통 + 눈.
 *
 * ## 왜 눈만 따로 얹나
 *
 * 구르는 공은 **실밥만 돌고 눈과 광원은 제자리**다. 그래서 몸통 이미지를 회전시키고 눈을
 * 그 위에 따로 두면 2D 로도 굴러 보인다 — 만화에서 공을 굴리는 방식 그대로다.
 * 이 구조 하나가 3D 라이브러리를 들이지 않아도 되게 만든다.
 *
 * 눈이 분리돼 있어 **시선 추적도 `translate` 하나**로 끝난다.
 *
 * ## 표시 전용이다
 *
 * 누르는 것과 위치를 정하는 것은 `ChatbotDock` 이 한다. 여기서는 `<button>` 을 만들지
 * 않는다 — 버튼 안에 또 버튼이 들어가는 구조를 막고, 이 컴포넌트를 정지 화면(장식)으로도
 * 쓸 수 있게 둔다.
 */
export default function MyballCharacter({
  squashRef,
  dockRef,
  animated,
  canAskFreely = false,
}: {
  /** 착지 연출이 눌림을 걸 층. */
  squashRef: RefObject<HTMLElement | null>
  /** 굴림 각도를 재는 기준. 실제로 움직이는 바깥 요소다. */
  dockRef: RefObject<HTMLElement | null>
  /** 꺼지면 시선·굴림이 멈춘다. 바운스는 CSS 가 맡는다. */
  animated: boolean
  /**
   * 지금 자유 질문이 되는 상태인가 (S15P21A503-680). 그때만 헬멧과 불꽃을 얹는다.
   *
   * 🔴 **`onEventDetail` 에서 이름이 바뀌었다** (S15P21A503-799). 경기 상세인데 붙은 경기가
   * 없어 자유 질문이 안 되는 화면이 생겨서, **경로와 기능이 더는 같은 말이 아니다.** 판정은
   * `ChatbotDock` 이 한다 — 동작은 그대로고 이름만 사실에 맞췄다.
   *
   * ⚠️ **다른 화면을 약화로 그리지 않는다.** 흐리게 하거나 꺼진 것처럼 보이면 고정 질문은
   * 되는데 안 되는 것처럼 읽힌다. 되는 쪽을 더하는 방향으로만 가른다.
   *
   * 기본값이 `false` 인 것은 이 컴포넌트를 정지 화면(장식)으로도 쓰기 때문이다.
   */
  canAskFreely?: boolean
}) {
  const bodyRef = useRef<HTMLImageElement>(null)
  const eyesRef = useRef<HTMLSpanElement>(null)

  useBallGaze(eyesRef, animated)
  useBallRoll(bodyRef, dockRef, animated)

  return (
    <span className="relative block h-full w-full">
      {/* 바운스는 위아래 이동과 눌림 두 층이다. 합치면 transform 이 서로를 덮어쓴다. */}
      <span className="mb-hop block h-full w-full">
        <span className="mb-squash relative block h-full w-full" ref={squashRef}>
          {/*
            `alt=""` 인 이유 — 접근 가능한 이름은 이것을 감싸는 버튼이 가진다.
            여기에도 이름을 주면 스크린리더가 같은 것을 두 번 읽는다.

            `draggable={false}` 가 없으면 끌어서 이미지가 뜯겨 나온다.
          */}
          <img
            alt=""
            className="block h-full w-full select-none"
            draggable={false}
            ref={bodyRef}
            src="/chatbot/ball-body.png"
          />
          <span className="pointer-events-none absolute inset-0" ref={eyesRef}>
            {[EYE.leftX, EYE.rightX].map((left) => (
              <span
                className="absolute -translate-x-1/2 -translate-y-1/2 rounded-full bg-navy-d2"
                key={left}
                style={{ left, top: EYE.y, width: EYE.width, height: EYE.height }}
              >
                {/* 눈동자 하이라이트. 원본 렌더에서 오른쪽 위에 있다. */}
                <span className="absolute top-[16%] left-[58%] h-[21%] w-[30%] rounded-full bg-n-0" />
              </span>
            ))}
          </span>
          {/* 눈 뒤에 두지 않는다 — 헬멧은 공 앞에 있는 물건이다. */}
          {canAskFreely ? (
            <img alt="" className={HELMET} draggable={false} src="/chatbot/helmet-flames.png" />
          ) : null}
        </span>
      </span>

      {/*
        그림자. 없으면 공이 튀는 게 아니라 위아래로 미끄러지는 것처럼 보인다.
        `radial-gradient` 는 Tailwind 유틸리티로 표현되지 않아 style 로 둔다.
      */}
      <span
        className="mb-shadow pointer-events-none absolute bottom-[-3%] left-1/2 h-[8%] w-[60%]"
        style={{
          background: 'radial-gradient(closest-side, rgba(23,53,95,0.24), rgba(23,53,95,0))',
        }}
      />
    </span>
  )
}
