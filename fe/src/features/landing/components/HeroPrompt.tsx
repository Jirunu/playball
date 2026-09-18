import { useState } from 'react'

import { useAuth } from '@/features/auth'
import { HERO_SLOT_ID } from '@/features/chatbot'
import RewardDialog from '@/features/landing/components/RewardDialog'

/**
 * 멈춘 화면은 **배트에 공이 맞는 순간**이다. 그래서 묻는 것도 승패가 아니라 **그 타구의
 * 행방**이다 — 화면과 질문이 어긋나면 무엇을 고르는 건지 알 수 없다.
 *
 * 두 선택지는 야구를 모르는 사람도 그림이 그려지는 말로 골랐다. "장타"·"뜬공" 같은
 * 용어를 쓰지 않는다.
 */
const CHOICES = ['담장을 넘어간다', '수비에 걸린다'] as const

/**
 * 말풍선 블록의 DOM id (S15P21A503-739).
 *
 * 자동 스크롤(`useAutoIntro`)이 **어디까지 내려야 하는지**를 이 요소를 재서 정한다.
 *
 * **DOM id 로 잇는 것이 맞다.** 스크롤을 움직이는 쪽은 `LandingPage` 고 목표는 이 안쪽
 * 블록인데, ref 를 넘기려면 이 컴포넌트의 API 에 구멍을 내야 한다. 챗봇이 랜딩의 자리를
 * `HERO_SLOT_ID` 로 찾는 것과 같은 방법이다 (`useBallPlacement` 머리말).
 */
export const HERO_PROMPT_ID = 'hero-prompt'

/*
  선택지는 **하나의 바를 색으로 반 가른다** — 라임 면과 잉크 면이 맞붙어 "둘 중 하나" 가
  한눈에 읽힌다.

  둘은 **대등하다.** 색이 다를 뿐 크기(`flex-1`)와 글자 위계가 같아서 한쪽이 정답처럼
  보이지 않는다.

  면 위 글자색은 규칙이 정해 준다 (design-system §7) — 라임 면 위는 **항상 `navy`**
  (흰 글씨는 대비 1.17 로 안 읽힌다), 잉크 면 위는 `n-0`.

  포커스 링도 면마다 갈린다. 라임 위 `navy` 링, 잉크 위 `lime` 링이라야 보인다.
*/
/*
  세로 여백이 `py-12`(48px 씩, 바 높이 128px)였다. 고를 것이 둘뿐인데 바가 화면을 한 덩어리
  차지해 말풍선 안이 오히려 비어 보였다 (S15P21A503-741). `py-8`(32px 씩)로 줄인다 —
  design-system §4 의 8단계 중 `*-10` 은 없는 값이라 쓰지 않는다.

  `flex items-center justify-center` 를 두는 이유는 **좁은 폭 줄바꿈**이다. 한쪽 선택지만
  두 줄이 되면 두 면의 높이는 `flex` 가 맞춰 주지만 글자가 위로 붙어 어긋나 보인다.
  가운데로 잡으면 몇 줄이든 두 면의 글자가 같은 높이에 앉는다.
*/
const CHOICE_BASE =
  'flex-1 flex items-center justify-center px-8 py-8 text-h2 outline-none focus-visible:ring-3 focus-visible:ring-inset'
const CHOICE_LIME = `${CHOICE_BASE} bg-lime text-navy hover:bg-lime-d1 focus-visible:ring-navy`
const CHOICE_NAVY = `${CHOICE_BASE} bg-navy text-n-0 hover:bg-navy-d1 focus-visible:ring-lime`

/**
 * 히어로 정지 화면에 걸쳐 앉는 말풍선.
 *
 * 스크롤이 임팩트에서 멈춘 뒤, 방문자에게 **한 번의 선택**을 시킨다. 고르면 보상 팝업이
 * 뜨고 가입으로 이어진다 — 랜딩의 전환 지점이다.
 *
 * 🔴 **어느 쪽을 골라도 결과가 같다** (`RewardDialog` 주석 참고).
 *
 * 🔴 **비로그인에게만 보인다.** 이 블록이 존재하는 이유가 가입 유도이고, 끝이 "회원가입하고
 * 1,000M 받기" 다 — 이미 가입한 사람에게는 줄 것이 없는 약속이라 보여 줄 이유가 없다.
 *
 * 표시 여부를 호출부가 아니라 **여기서 판단한다.** 조건이 이 블록의 정체성이라, 쓰는 쪽이
 * 매번 기억해야 하는 규칙으로 두면 다른 화면에 붙일 때 빠뜨린다.
 */
export default function HeroPrompt() {
  const { status } = useAuth()
  const [isRewardOpen, setIsRewardOpen] = useState(false)
  const openReward = () => {
    setIsRewardOpen(true)
  }

  /*
    `loading` 에도 그리지 않는다. 세션 확인이 끝나기 전에 띄우면 로그인 사용자에게 잠깐
    보였다 사라진다.

    자리를 미리 비워 두지 않는 것은, **말풍선이 344px 넘게 크기 때문**이다. 자리를 잡아
    두면 로그인 사용자에게 그만한 빈 공간이 남는다. 히어로가 680vh 라 여기까지 스크롤해
    내려오는 동안 세션 판정이 끝나므로, 나타나며 아래를 미는 것이 눈에 띄지 않는다.
  */
  if (status !== 'anonymous') return null

  return (
    <>
      {/*
        `-mt-40` 이 말풍선을 히어로 위로 끌어올린다. 무대 하단이 `pb-fade` 로 캔버스 색에
        풀려 있어, 걸친 자리가 잘린 경계가 아니라 이어진 면으로 보인다.

        🔴 **`relative` 만 두고 `z-index` 를 주지 않는다.** 히어로 무대가 `sticky` 라 그냥
        두면 말풍선이 무대 뒤로 들어가므로 positioned 요소로 만들어야 하는데, 여기서
        `z-(--z-sticky)` 를 주면 **헤더와 같은 층(100)이 되어 문서 순서상 나중인 말풍선이
        헤더를 덮는다.** 스크롤로 올라온 말풍선이 헤더 위를 지나가 버린다.

        z-index 없이 `relative` 만 두면 무대와 같은 레벨에서 문서 순서로 갈려 **무대보다는
        위**에 오고, 헤더(100)보다는 **아래**에 남는다. 0 과 100 사이에 쓸 토큰이 없어서
        (design-system §5) 숫자를 지어내는 대신 순서에 맡긴다.
      */}
      {/*
        `pb-16` 은 **아래 설명 블록과의 거리**다. 다음 섹션도 `pt-16` 이라 합쳐서 128px 이
        된다 — spacing 8단계의 최대가 `*-16`(64px)이라 한 값으로는 이 간격이 안 나오므로
        위아래로 한 겹씩 나눠 얹었다 (design-system §4).
      */}
      <section className="relative -mt-40 flex items-end gap-6 pb-16" id={HERO_PROMPT_ID}>
        {/*
          안쪽 여백이 `p-16`(64px)이었다. 내용이 질문 한 줄과 선택지 바 하나뿐이라 64px 는
          면을 비워 보이게 했다 — `p-12`(48px)로 줄인다 (S15P21A503-741).
        */}
        <div className="pb-bubble flex-1 rounded-xl p-12 shadow-overlay">
          <p className="text-h1 text-navy" id="hero-prompt-question">
            방금 그 타구, 어디로 갈까요?
          </p>

          {/*
            `role="group"` + `aria-labelledby` 로 두 버튼이 **한 질문에 대한 답**임을
            전달한다. 그러지 않으면 스크린리더가 맥락 없는 버튼 둘로 읽는다.

            선택지가 정확히 둘이라 `map` 대신 그대로 편다 — 가운데 `VS` 를 끼우려면
            반복문 안에서 인덱스를 보고 갈라야 해서 오히려 읽기 어려워진다.

            `overflow-hidden` 이 두 면을 바깥 radius 로 함께 깎아, 색만 다른 **한 덩어리**
            로 보이게 한다.
          */}
          {/* `mt-12`(48px)를 `mt-8`(32px)로 좁힌다. 질문과 답이 한 묶음으로 읽혀야 한다. */}
          <div
            aria-labelledby="hero-prompt-question"
            className="relative mt-8 flex overflow-hidden rounded-xl"
            role="group"
          >
            <button className={CHOICE_LIME} onClick={openReward} type="button">
              {CHOICES[0]}
            </button>
            <button className={CHOICE_NAVY} onClick={openReward} type="button">
              {CHOICES[1]}
            </button>

            {/*
              `VS` 는 두 면의 경계에 걸터앉는다. 단색 글자로 두면 밝은 쪽이나 어두운 쪽 중
              한 곳에서 묻히므로 **흰 원**에 얹어 어느 면에서도 같은 대비를 갖게 한다.

              `pointer-events-none` 이 없으면 이 원이 두 버튼의 가운데 클릭을 가로챈다.

              테두리(`n-100`)를 두른다 (S15P21A503-741). 잉크 면 쪽은 경계가 뚜렷하지만
              라임 면 쪽은 흰 원이 밝은 면 위에 떠서 윤곽이 풀린다. 장식용 구분선이라
              `n-100`(1.29)으로 충분하다 — 여기서 3:1 이 필요한 것은 아니다(원은 유일한
              식별 수단이 아니고 `VS` 글자가 이미 `navy` 다).
            */}
            <span
              aria-hidden="true"
              className="text-h2 pointer-events-none absolute top-1/2 left-1/2 flex h-16 w-16 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-n-100 bg-n-0 text-navy"
            >
              VS
            </span>
          </div>
        </div>

        {/*
          말풍선을 띄우는 캐릭터(마이볼)가 앉는 자리 (S15P21A503-527).

          🔴 **여기서 캐릭터를 그리지 않는다.** 챗봇은 앱 셸이 한 번만 그리는 전역 요소라
          (`App.tsx` 의 `<ChatbotDock/>`), 이 화면이 두 번째를 그리면 공이 둘이 된다.
          이 칸이 하는 일은 **크기와 위치를 알려 주는 것뿐**이고, 챗봇이 `id` 로 찾아와
          그 위에 자기를 놓는다.

          그래서 비워 두지만 **`h-56 w-56` 은 그대로 둔다** — 이 칸이 폭을 차지하지 않으면
          말풍선이 오른쪽까지 늘어나 캐릭터가 그 위에 겹친다.

          장식이라 스크린리더에서 감춘다. 누를 수 있는 것은 챗봇 쪽 버튼이고 그쪽에 이름이 있다.
        */}
        <div aria-hidden="true" className="h-56 w-56 shrink-0" id={HERO_SLOT_ID} />
      </section>

      {isRewardOpen ? (
        <RewardDialog
          onClose={() => {
            setIsRewardOpen(false)
          }}
        />
      ) : null}
    </>
  )
}
