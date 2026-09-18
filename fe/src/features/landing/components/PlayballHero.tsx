import { useEffect, useRef, useState } from 'react'

import '@/features/landing/hero.css'

/*
  투구 시퀀스 프레임. `public/hero/frames/` 에 있고 빌드가 그대로 복사한다.

  **파일명을 배열로 적는다.** 원본은 `import.meta.glob` 으로 모았지만, `public/` 은
  번들 그래프 밖이라 glob 이 닿지 않는다 (AGENTS.md: "정적 파일은 `fe/public/` 에 두고
  안정적인 공개 경로로 참조한다"). 3.3MB 짜리 35장을 에셋 파이프라인에 넣지 않는 편이
  빌드에도 낫다.

  ⚠️ 간격이 일정하지 않다 — 0부터 66까지 짝수만, 그리고 **마지막 67 한 장**. 접촉 이후
  버스트를 붙잡아 두는 프레임이라 홀수가 하나 섞인다. `for` 루프로 만들면 이 예외가
  숨으므로 그냥 적는다.
*/
// 한 줄에 하나씩 펼치면 35줄이 된다. 10개씩 묶어야 간격의 규칙이 보인다.
// prettier-ignore
const FRAME_IDS = [
  '00', '02', '04', '06', '08', '10', '12', '14', '16', '18',
  '20', '22', '24', '26', '28', '30', '32', '34', '36', '38',
  '40', '42', '44', '46', '48', '50', '52', '54', '56', '58',
  '60', '62', '64', '66', '67',
] as const

const FRAME_SRC = (id: string) => `/hero/frames/f${id}.svg`

/*
  ⚠️ `public/hero/logo/{mark,letters}.svg` 는 **이 화면이 더 이상 쓰지 않는다.**
  로고 조립 연출을 걷어냈기 때문이다(2026-09-11). 파일을 남겨 둔 것은 헤더 로고
  (`public/logo/playball-on-dark.svg`)를 그 둘에서 합쳐 만들었기 때문이다 — 색을 다시
  맞추거나 로고를 손보려면 원본이 필요하다.
*/

/**
 * 폴백 재생 길이. `hero.css` 의 `.pb-fallback .pb-a { animation-duration: 5.2s }` 와
 * **같은 값이어야 한다** — 스크롤 진행률을 이 길이에 곱해 `currentTime` 으로 넣는다.
 */
const D_MS = 5200

/**
 * 스크롤 구동 히어로.
 *
 * ## 어떻게 도는가
 *
 * 스크롤 이벤트를 듣지 않는다. CSS Scroll-driven Animations 가 섹션의 `view-timeline` 에
 * 애니메이션을 묶어 **컴포지터 스레드에서** 돌린다 — 메인 스레드 비용이 0 이고, 프레임을
 * 건너뛰거나 스크롤과 어긋나는 일이 없다.
 *
 * 프레임 35장은 전부 DOM 에 있고 `visibility` 키프레임이 한 장씩 드러낸다. 스크롤 위치가
 * 곧 재생 위치라, 사용자가 위로 올리면 그대로 되감긴다.
 *
 * ## 아래 effect 가 하는 일은 폴백뿐이다
 *
 * `animation-timeline` 을 모르는 브라우저에서는 위 연결이 통째로 무시되어 **첫 프레임에
 * 멈춘 그림**이 된다. 그 경우에만 같은 키프레임을 JS 가 `currentTime` 으로 스크럽한다.
 * 지원 브라우저(Chrome/Edge 115+, Safari 26+, 최신 Firefox)에서는 effect 가 곧바로 빠진다.
 */
export default function PlayballHero({ autoPlay = false }: { autoPlay?: boolean }) {
  const root = useRef<HTMLElement>(null)

  /*
    자동 재생을 멈춰 두었는가 (S15P21A503-738).

    🔴 **WCAG 2.2.2 (Pause, Stop, Hide) 때문에 있다.** 자동으로 시작하고 5초 넘게 이어지며
    다른 콘텐츠와 나란히 보이는 움직임에는 멈출 수단이 필요하다. `prefers-reduced-motion`
    은 OS 설정이라 이 기준을 대신하지 못한다.

    ⚠️ **스크롤 구동 경로(비로그인)에는 해당하지 않는다.** 거기서는 움직임이 사용자의
    스크롤에서 나오므로 손을 떼면 그 자리에 선다 — 자동으로 움직이는 콘텐츠가 아니다.
    그래서 이 상태도 버튼도 `autoPlay` 일 때만 쓴다.
  */
  const [isPaused, setIsPaused] = useState(false)

  /*
    히어로가 컨테이너를 빠져나갈 때 쓸 **스크롤바를 뺀 화면 폭**을 CSS 에 넘긴다.
    `100vw` 는 세로 스크롤바를 포함해서 그대로 쓰면 가로 스크롤바가 생기는데,
    CSS 만으로는 그 폭을 알 수 없다 (`hero.css` 의 `--pb-vw` 주석 참고).

    `documentElement` 에 두는 것은 `.pb-cinema` 자신이 이 변수로 폭을 정하기 때문이다 —
    자기 자신에게 걸면 값을 읽는 시점과 쓰는 시점이 같은 요소라 순환한다.
  */
  useEffect(() => {
    const apply = () => {
      document.documentElement.style.setProperty(
        '--pb-vw',
        `${String(document.documentElement.clientWidth)}px`,
      )
    }
    apply()
    addEventListener('resize', apply)
    return () => {
      removeEventListener('resize', apply)
      // 랜딩을 떠나면 지운다. 다른 화면이 쓰지 않는 값이다.
      document.documentElement.style.removeProperty('--pb-vw')
    }
  }, [])

  useEffect(() => {
    const el = root.current
    if (el === null) return

    // 자동 재생 모드에서는 스크럽할 것이 없다 — CSS 가 시간으로 돌린다.
    if (autoPlay) return

    const supported =
      CSS.supports('animation-timeline: view()') &&
      CSS.supports('animation-range: contain 0% contain 100%')
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches

    if (supported && !reduced) return

    el.classList.add('pb-fallback')

    /*
      스크럽 대상은 스크롤에 묶인 것만이다. `pb-hand`(손떨림)·`pb-rollk`(롤)은 시간으로
      도는 장식이라 제외한다 — 여기 섞이면 스크롤을 멈춘 순간 함께 얼어붙는다.

      🔴 **`pb-cue*` 도 제외한다** (S15P21A503-738). 스크롤 유도 표시는 스크롤에 묶여
      사라지는 것이 맞지만, **동작 줄이기에서 이 함수는 모든 대상을 `D_MS`(끝)로 보낸다** —
      그러면 스크롤 0 에서 이미 사라진 상태가 되어 "굴리라" 는 안내가 아예 안 보인다.
      티켓 완료 기준이 *"동작 줄이기를 켜면 움직이지 않되 문구는 남는다"* 이므로 제외한다.
      제외된 애니메이션은 `pb-fallback` 의 `animation-play-state: paused` 에 걸려 첫
      키프레임(불투명)에 머문다 — 즉 **표시가 계속 남는다.** 폴백 브라우저에서도 같다.

      `animationName` 을 얻으려면 CSSAnimation 이 필요한데, 폴백이 도는 구형 브라우저에는
      그 전역이 없을 수 있다. 그래서 `instanceof` 가 아니라 단언 + optional chaining 이다 —
      속성이 없으면 `undefined` 가 되어 필터에서 조용히 빠진다.
    */
    const scrubbable = () =>
      el.getAnimations({ subtree: true }).filter((a) => {
        const name = (a as CSSAnimation).animationName
        return name?.startsWith('pb-') === true && !/pb-(hand|rollk|cue)/.test(name)
      })

    // 동작 줄이기: 연출을 재생하지 않고 결과(로고)만 보여준다.
    if (reduced) {
      requestAnimationFrame(() => {
        scrubbable().forEach((a) => (a.currentTime = D_MS))
      })
      return
    }

    let ticking = false
    const scrub = () => {
      const rect = el.getBoundingClientRect()
      const total = rect.height - innerHeight
      const progress = total <= 0 ? 0 : Math.min(1, Math.max(0, -rect.top / total))
      scrubbable().forEach((a) => (a.currentTime = progress * D_MS))
    }
    // 스크롤마다 계산하지 않고 프레임당 한 번으로 묶는다.
    const onScroll = () => {
      if (ticking) return
      ticking = true
      requestAnimationFrame(() => {
        scrub()
        ticking = false
      })
    }

    addEventListener('scroll', onScroll, { passive: true })
    addEventListener('resize', scrub)
    requestAnimationFrame(scrub)

    return () => {
      removeEventListener('scroll', onScroll)
      removeEventListener('resize', scrub)
    }
  }, [autoPlay])

  return (
    /*
      `aria-label` 로 이름을 준다. 안쪽은 전부 장식이라 `alt=""` 이고, 이름이 없으면
      스크린리더가 "섹션" 이라고만 읽는다.
    */
    <section
      aria-label="PlayBall"
      className={`pb-cinema${autoPlay ? ' pb-autoplay' : ''}${isPaused ? ' pb-paused' : ''}`}
      ref={root}
    >
      <div className="pb-stage">
        {/*
          중첩 rig 넷은 각자 하나의 변형만 맡는다 — 손떨림 · 롤 · 리코일 · 카메라 줌.
          한 요소에 합치면 `transform` 이 서로를 덮어써서 동시에 적용되지 않는다.
        */}
        <div className="pb-rig pb-shake">
          <div className="pb-rig pb-roll">
            <div className="pb-rig pb-recoil pb-a">
              <div className="pb-rig pb-camera pb-a">
                {FRAME_IDS.map((id) => (
                  <img
                    alt=""
                    className="pb-fr pb-a"
                    draggable={false}
                    key={id}
                    src={FRAME_SRC(id)}
                    style={{ animationName: `pb-f${id}` }}
                  />
                ))}
              </div>
            </div>
          </div>
        </div>

        <div className="pb-flash pb-a" />

        {/*
          스크롤 유도 표시 (S15P21A503-738).

          🔴 **비로그인일 때만 그린다.** 로그인 상태는 `autoPlay` 라 무대가 `60dvh` 로 줄어
          아래 설명 블록이 이미 첫 화면에 들어온다 — 굴리라고 할 이유가 없다.

          🔴 **`pb-a` 로 스크롤에 묶는다.** 스크롤 이벤트를 새로 듣지 않는다. 조금만 굴려도
          (`pb-cuefade` 의 6%) 사라져서, 신호를 받은 뒤에는 연출을 가리지 않는다.

          🔴 **`z-index` 를 주지 않는다.** 무대 안의 마지막 형제라 문서 순서로 프레임 위에
          온다. 숫자를 주면 헤더(100)와 층이 겹칠 수 있고, 0 과 100 사이에 쓸 토큰이 없다
          (design-system §5 — `HeroPrompt` 가 `relative` 만 둔 것과 같은 이유).

          `aria-hidden` 인 이유 — 조작 안내이지 내용이 아니다. 아래 설명 블록은 읽기
          순서로 이미 닿으므로 스크린리더에게 "스크롤하세요" 는 할 일을 주지 않는다.

          `pointer-events-none` 이 없으면 이 띠가 무대 하단의 클릭을 가로챈다.
        */}
        {autoPlay ? null : (
          <div
            aria-hidden="true"
            className="pb-scrollcue pb-a pointer-events-none absolute inset-x-0 bottom-16 flex flex-col items-center gap-2"
          >
            <p className="text-h4 font-medium text-n-0">스크롤을 내려보세요!</p>
            {/*
              화살표도 `n-0` 다. 라임으로 칠하면 화면의 라임이 둘이 된다 — 이 랜딩에서
              라임 면은 말풍선 선택지 하나뿐이다 (design-system §6 · §10).
            */}
            <span className="pb-cuearrow text-h1 leading-none text-n-0">↓</span>
          </div>
        )}

        {/*
          무대 아래쪽을 캔버스 색으로 풀어 준다. 스크롤이 멈춘 자리에 말풍선이 걸쳐 앉는데,
          경계가 칼같이 끊기면 말풍선이 잘린 띠 위에 뜬 것처럼 보인다.

          `pb-a` 가 붙어 **스크롤에 묶인다** — 시퀀스가 다 넘어간 뒤(84%)에야 올라온다.

          ⚠️ 자동 재생(`.pb-autoplay`)에서는 이 애니메이션을 떼고 **항상 켜 둔다.** 반복이
          되면 바퀴가 넘어갈 때 1에서 0으로 뚝 떨어져 깜빡이기 때문이다 (`hero.css` 주석).
        */}
        <div className="pb-fade pb-a" />

        {/*
          일시정지 (S15P21A503-738). **자동 재생에서만 그린다** — 스크롤 구동은 움직임이
          사용자 손에서 나오므로 멈출 수단이 따로 필요 없다.

          🔴 **글자가 `navy` 인 이유.** 바로 위 `pb-fade` 가 자동 재생에서 항상 켜져 있어
          **무대 아래쪽이 캔버스 색(`n-25`)으로 풀려 있다.** 어두운 무대만 보고 `n-0`(흰색)을
          쓰면 여기서 글자가 사라진다. 이 자리는 페이드가 거의 불투명한 구간이라 `navy` 가
          12.27 로 읽힌다.

          🔴 **`z-index` 를 주지 않는다.** 무대 안의 마지막 형제라 문서 순서로 페이드 위에
          온다 (`pb-scrollcue` 와 같은 이유).

          포커스 링은 `navy` 다 — 밝은 면 위라 `lime` 링은 1.17 로 보이지 않는다
          (design-system §6 포커스).
        */}
        {autoPlay ? (
          <button
            className="text-body-sm absolute right-4 bottom-4 rounded-full border border-navy px-3 py-2 font-medium text-navy outline-none hover:bg-navy hover:text-n-0 focus-visible:ring-3 focus-visible:ring-navy"
            onClick={() => {
              setIsPaused((paused) => !paused)
            }}
            type="button"
          >
            {isPaused ? '재생' : '일시정지'}
          </button>
        ) : null}
      </div>
    </section>
  )
}
