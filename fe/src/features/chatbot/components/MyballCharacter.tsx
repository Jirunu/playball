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
}: {
  /** 착지 연출이 눌림을 걸 층. */
  squashRef: RefObject<HTMLElement | null>
  /** 굴림 각도를 재는 기준. 실제로 움직이는 바깥 요소다. */
  dockRef: RefObject<HTMLElement | null>
  /** 꺼지면 시선·굴림이 멈춘다. 바운스는 CSS 가 맡는다. */
  animated: boolean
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
