import { useEffect, useRef, useState } from 'react'
import { useLocation, useMatch } from 'react-router'

import { ROUTE_PATHS } from '@/app/routePaths'
import ChatPanel from '@/features/chatbot/components/ChatPanel'
import FixedQuestionPanel from '@/features/chatbot/components/FixedQuestionPanel'
import LoginInvitePanel from '@/features/chatbot/components/LoginInvitePanel'
import MyballCharacter from '@/features/chatbot/components/MyballCharacter'
import { useBallFlight } from '@/features/chatbot/hooks/useBallFlight'
import { useBallPlacement } from '@/features/chatbot/hooks/useBallPlacement'
import { useChatSession } from '@/features/chatbot/hooks/useChatSession'
import { useFixedQuestions } from '@/features/chatbot/hooks/useFixedQuestions'
import { useTeaser } from '@/features/chatbot/hooks/useTeaser'
import {
  askLabelFor,
  MYBALL_NAME,
  TEASER_HOVER_TEXT,
  teaserTextFor,
} from '@/features/chatbot/lib/copy'
import { useAuth } from '@/features/auth'
import '@/features/chatbot/chatbot.css'

const PANEL_TITLE_ID = 'myball-panel-title'

/** 코너에 있을 때의 크기(px). 말풍선·대화창 위치가 전부 이 값에서 나온다. */
const CORNER_SIZE = 96
/** 화면 가장자리와의 거리(px). spacing 8단계의 `*-6` 과 같은 값이다. */
const CORNER_GAP = 24

/**
 * 챗봇 진입점.
 *
 * ## 이 컴포넌트가 지는 책임
 *
 * **노출 판단 · 위치 판단 · 열고 닫기.** 그림은 `MyballCharacter`, 대화는 `ChatPanel` 이 맡는다.
 *
 * ## 누구에게 뜨는가 (S15P21A503-777)
 *
 * | 상태 | 랜딩(`/`) | 그 밖 |
 * |---|---|---|
 * | 비로그인 | 뜬다 — `LoginInvitePanel` | **안 뜬다** |
 * | 일반 사용자 | 뜬다 | 뜬다 |
 * | 관리자 | **안 뜬다** | **안 뜬다** |
 *
 * **비로그인이 공을 눌러 얻는 것은 어느 화면에서나 같은 로그인 안내 하나뿐이다** — 자유
 * 질문도 고정 질문도 인증이 필요해 그려지지 않는다(아래 `useFixedQuestions` 주석). 그 안내가
 * 필요한 자리는 서비스를 처음 보는 **랜딩**이고, 그 밖에서는 눌러도 소득이 없는 버튼이 화면
 * 구석을 차지한다. `/login` · `/signup` 도 예외가 아니다 — 로그인 화면에 로그인 유도를 띄울
 * 이유가 없다 (2026-09-18 결정).
 *
 * 🔴 **관리자는 경로가 아니라 역할로 막는다.** `/admin` 으로 막으면 관리자가 `/events` 를
 * 열었을 때 공이 다시 뜨고, 관리자 경로가 늘 때마다 이 파일을 다시 고쳐야 한다.
 *
 * | 화면 | 자리 |
 * |---|---|
 * | 뜨는 화면 전부 | 오른쪽 아래 고정 |
 * | 랜딩 · 비로그인 | 히어로 구간엔 없음 → 말풍선 옆 224px → 지나가면 코너 |
 * | 랜딩 · 로그인 | `HeroPrompt` 가 없어 앉을 자리가 없다 → 처음부터 코너 |
 *
 * ## `eventId` 를 왜 넘기나
 *
 * **그 경기에 대해 묻는 것이기 때문이다.** BE 가 이 값으로 `kbo_games.id` 를 찾아 AI 에
 * 넘기고, 그 경기의 사전요약이 답변 근거 맨 앞에 꽂힌다(S15P21A503-719). 세션 키도
 * `userId`+`eventId` 다(`-674`). **경로만 가르는 값이 아니다.**
 *
 * 그래서 **경기 상세가 아니면 자유 질문을 부를 수 없다.** 이벤트에 묶이지 않은 전역 경로는
 * 열지 않기로 정리됐고(`fe/docs/chatbot-screen-modes.md` §2), 그 화면들은 BE 가 서빙하는
 * **고정 질문**을 쓴다(`-681`).
 *
 * ## 창을 고르는 것이 이 컴포넌트의 일이다
 *
 * | 상태 | 창 |
 * |---|---|
 * | 비로그인 | `LoginInvitePanel` |
 * | 경기 상세 | `ChatPanel` — 자유 입력 |
 * | 그 밖의 화면 | `FixedQuestionPanel` — **입력창이 없다** |
 *
 * 세션 훅 둘(`useChatSession` · `useFixedQuestions`)도 여기서 부른다. 창을 닫아도 대화가
 * 남아야 하는데, 패널은 닫히면 언마운트되기 때문이다.
 */
export default function ChatbotDock() {
  const { status, user } = useAuth()
  const { pathname } = useLocation()
  const eventDetail = useMatch(ROUTE_PATHS.eventDetail)
  /*
    지금 화면이 경기 상세인가 (S15P21A503-680). **자유 질문이 되는 화면은 여기뿐**이고,
    그 사실을 문구가 알린다 (`copy.ts`).

    🔴 **베팅 화면(`/events/:id/bet`)은 "그 외" 다.** `eventId` 가 있어 AI 를 부를 수는
    있지만, 거기는 **결정을 내리는 자리**라 대화창이 열리면 답이 사실 정보뿐이어도 참고
    의견처럼 읽힌다. 이 `useMatch` 는 그 경로에 매칭되지 않으므로 따로 막을 것이 없다.
  */
  const screen = { onEventDetail: eventDetail !== null }

  const isAnonymous = status === 'anonymous'
  // 헤더가 관리자 메뉴를 가르는 방식과 같다 (`AppHeader`). `UserRole` 이 리터럴 유니온이라
  // 오타는 타입체크에서 걸린다.
  const isAdmin = user?.role === 'ADMIN'
  const { placement, heroBox } = useBallPlacement(pathname === ROUTE_PATHS.home && isAnonymous)

  const dockRef = useRef<HTMLDivElement>(null)
  const squashRef = useRef<HTMLSpanElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const isFlying = useBallFlight(dockRef, squashRef, placement, pathname)

  const [isOpen, setIsOpen] = useState(false)
  /*
    커서를 올렸는가. 포커스도 같이 본다 — 키보드로 도달한 사람에게도 같은 안내가 필요하다.
    터치는 `pointerleave` 가 오지 않을 수 있는데, 눌러서 창이 열리면 어차피 감춰진다.
  */
  const [isHovered, setIsHovered] = useState(false)

  const session = useChatSession(eventDetail?.params.id)
  /*
    고정 질문 세션 (S15P21A503-681). **훅을 여기서 부르는 이유가 둘이다.**

    ① 패널은 창을 닫으면 언마운트되는데, 받은 답변은 다시 열었을 때 남아 있어야 한다
    ② 목록을 **창이 처음 열릴 때** 한 번만 받는다 — 이 컴포넌트는 모든 화면에 상시로 떠
       있어서, 마운트에서 부르면 페이지를 열 때마다 요청이 하나씩 나간다

    🔴 **비로그인에는 켜지 않는다.** 두 경로 다 인증이 필요하고, 401 은 `client.ts` 가 세션
    만료로 해석해 로그아웃까지 간다(S15P21A503-602). 비로그인 화면은 `LoginInvitePanel` 이라
    어차피 패널이 그려지지도 않는다.

    🔴 **`userId` 를 넘기는 것은 화면 분기용이 아니라 비우기 기준이다** — `내가 건 베팅…` 의
    답에는 그 사람의 건수가 들어 있는데, 이 컴포넌트는 로그아웃해도 언마운트되지 않는다.
    `-731` 이 `-681` 에게 넘긴 결정이고 근거는 `useFixedQuestions` 머리말에 있다.
  */
  const fixedQuestions = useFixedQuestions(
    isOpen && !screen.onEventDetail && !isAnonymous,
    user?.userId ?? null,
  )

  /*
    말풍선은 **코너에 앉아 있을 때만** 뜬다. 히어로 자리에서는 옆에 진짜 말풍선(`HeroPrompt`)이
    이미 있고, 말풍선 위치가 코너 기준 고정값이라 그 자리에서 띄우면 캐릭터와 떨어져 뜬다.

    🔴 **"앉아 있을 때" 다 — 날아가는 중은 아직 아니다** (S15P21A503-777). FLIP 이라 비행
    내내 `placement` 가 이미 `'corner'` 여서, 그것만 보면 **공이 공중에 있는 동안 말풍선이
    코너에 뜬다.** 날아가는 공이 커서 밑을 지나가며 `pointerEnter` 를 띄우는 경로가 특히 잘
    보였다 — `저를 눌러보세요!` 가 공과 떨어진 자리에 떴다.

    🔴 **`!isFlying` 은 여기 한 곳에만 둔다.** 말풍선을 보는 곳이 셋인데(주기 `useTeaser` ·
    `showTeaser` · 그리는 조건) 세 곳에 따로 붙이면 하나를 빠뜨렸을 때 조용히 샌다. 주기까지
    함께 꺼지는 것이 오히려 맞다 — 그리기만 가리면 타이머는 비행 중에도 돌아(첫 등장 2.6초 <
    비행 2.8초) **착지하자마자 튀어나온다.** 이렇게 두면 주기가 착지 후 처음부터 시작한다.
  */
  const isInCorner = placement === 'corner' && !isFlying
  const cycling = useTeaser(isInCorner && !isOpen && !isHovered)

  /*
    말풍선은 두 가지가 띄운다 — **5초 주기**와 **커서 올림**. 창이 열려 있으면 둘 다 끈다.
    커서를 올리면 주기와 무관하게 즉시 뜨므로, 뜸을 들이지 않고 바로 반응하는 것처럼 보인다.
  */
  const showTeaser = isInCorner && !isOpen && (isHovered || cycling)
  const teaserText = isHovered ? TEASER_HOVER_TEXT : teaserTextFor(screen)

  // 창이 열려 있을 때만 듣는다.
  useEffect(() => {
    if (!isOpen) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setIsOpen(false)
      // Esc 로 닫으면 포커스가 사라진 요소에 남는다. 눌렀던 자리로 돌려준다.
      buttonRef.current?.focus()
    }
    addEventListener('keydown', onKeyDown)
    return () => {
      removeEventListener('keydown', onKeyDown)
    }
  }, [isOpen])

  /*
    세션 판정이 끝나기 전에는 그리지 않는다. `anonymous` 로 가정하고 먼저 띄우면 로그인
    사용자에게 로그인 유도가 잠깐 보였다 사라진다.
  */
  if (status === 'loading') return null
  /*
    노출 대상이 아니다 (S15P21A503-777, 머리말 표). 판정은 그리기 직전에만 하면 되므로
    훅 호출 순서에는 영향이 없다.

    🔴 **`loading` 판정보다 뒤에 와야 한다.** 조회 중에는 `user` 가 null 이라 `isAdmin` 이
    거짓이고 `status` 도 `'anonymous'` 가 아니어서 **두 줄 다 통과한다.** 앞으로 옮기면 바로
    위 주석이 막으려던 장면 — 로그인 사용자에게 공이 잠깐 보였다 사라지는 것 — 이 그대로 난다.
  */
  if (isAdmin) return null
  if (isAnonymous && pathname !== ROUTE_PATHS.home) return null
  // 랜딩 히어로 구간. 투구 연출 위에 공이 떠 있으면 연출이 망가진다.
  if (placement === 'hidden') return null

  const inHero = placement === 'hero' && heroBox !== null

  return (
    <>
      {/*
        🔴 **`z-dropdown`(200)이다. 모달(400)보다 아래여야 한다.** 랜딩에서 선택지를 누르면
        `RewardDialog` 가 뜨는데, 공이 그 위를 덮으면 팝업이 반쯤 가려진다.

        히어로 자리에서는 `absolute` 다 — 문서 기준 좌표라 **스크롤을 따라 자연스럽게
        움직인다.** `fixed` 로 두고 스크롤마다 위치를 다시 계산하지 않아도 된다.
      */}
      <div
        className={`z-(--z-dropdown) ${inHero ? 'absolute' : 'fixed'}`}
        ref={dockRef}
        style={
          inHero
            ? { top: heroBox.top, left: heroBox.left, width: heroBox.size, height: heroBox.size }
            : {
                right: CORNER_GAP,
                bottom: CORNER_GAP,
                width: CORNER_SIZE,
                height: CORNER_SIZE,
              }
        }
      >
        <button
          aria-expanded={isOpen}
          aria-haspopup="dialog"
          className="block h-full w-full cursor-pointer rounded-full outline-none focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-4"
          onBlur={() => {
            setIsHovered(false)
          }}
          onClick={() => {
            /*
              날아가는 중에는 열지 않는다 (S15P21A503-777). 막지 않으면 대화창이 코너에
              열리는데 공은 아직 공중에 있다 — 창 아래 말풍선 꼬리가 아무것도 가리키지 않는다.
              말풍선과 같은 뿌리이고(위 `isInCorner` 주석) 막는 값도 같다.

              랜딩에서만 생기는 일이다. 다른 화면은 `hero` 자리가 없어 오갈 데가 없고, 동작
              줄이기(`prefers-reduced-motion`)에서는 비행 자체가 없어 늘 거짓이다.

              🔴 **`disabled` 로 막지 않는다.** 2.8초 동안 버튼이 포커스를 잃고 탭 순서에서
              빠진다. 공이 눈에 띄게 움직이는 중이라 반응이 없는 것이 이상하게 읽히지 않는다.
              키보드 `Enter` 도 `click` 으로 오므로 이 한 줄에 함께 걸린다.
            */
            if (isFlying) return
            setIsOpen((open) => !open)
          }}
          onFocus={() => {
            setIsHovered(true)
          }}
          onPointerEnter={() => {
            setIsHovered(true)
          }}
          onPointerLeave={() => {
            setIsHovered(false)
          }}
          ref={buttonRef}
          type="button"
        >
          <span className="sr-only">
            {isOpen ? `${MYBALL_NAME} 대화창 닫기` : askLabelFor(screen)}
          </span>
          <MyballCharacter
            animated={!isOpen}
            dockRef={dockRef}
            onEventDetail={screen.onEventDetail}
            squashRef={squashRef}
          />
        </button>
      </div>

      {/*
        말풍선 티저. 코너에 있을 때만 그리므로 위치를 코너 기준 고정값으로 둔다.

        `aria-hidden` 인 이유: 화면에 뜬 장식 문구지 사용자가 응답할 것이 아니다. 캐릭터
        버튼이 이미 "물어보기" 라는 이름을 갖고 있어 스크린리더에는 그것으로 충분하다.
      */}
      {!isInCorner || isOpen ? null : (
        <div
          aria-hidden="true"
          /*
            🔴 **감출 때도 요소를 지우지 않는다.** 지우면 사라지는 장면이 없어 툭 끊긴다 —
            CSS 전환은 남아 있는 요소에만 걸린다. 그래서 `opacity`·`scale` 만 오간다.

            커서를 올렸을 때는 **기다리지 않는다** — 주기 전환(0.5초)보다 빠른 0.15초다.
          */
          className={`pointer-events-none fixed z-(--z-dropdown) origin-bottom-right rounded-md rounded-br-sm bg-navy px-4 py-2.5 text-body-sm font-medium whitespace-nowrap text-n-0 shadow-overlay transition-[opacity,scale,translate] ease-out ${
            isHovered ? 'duration-150' : 'duration-500'
          } ${showTeaser ? 'translate-y-0 scale-100 opacity-100' : 'translate-y-1 scale-95 opacity-0'}`}
          style={{ right: CORNER_GAP + CORNER_SIZE + 12, bottom: CORNER_GAP + CORNER_SIZE * 0.24 }}
        >
          {teaserText}
        </div>
      )}

      {/*
        대화창은 **자리와 무관하게 늘 오른쪽 아래**다. 히어로 자리의 캐릭터에 붙이면 창이
        페이지 한가운데에 뜨면서 스크롤을 따라 움직이게 된다. 채팅 위젯은 화면에 고정된
        자리에 있는 편이 예측 가능하다.
      */}
      {isOpen ? (
        <div
          aria-labelledby={PANEL_TITLE_ID}
          aria-modal="false"
          className="mb-pop fixed z-(--z-dropdown)"
          role="dialog"
          style={{ right: CORNER_GAP, bottom: CORNER_GAP + CORNER_SIZE + 12 }}
        >
          {/*
            창이 셋으로 갈린다 — 비로그인 · 경기 상세(자유 입력) · 그 밖(고정 질문).
            🔴 **한 컴포넌트가 분기로 셋을 다 그리지 않는다** (S15P21A503-681): 입력창이 있는
            창과 없는 창은 공유하는 것이 머리말과 말풍선 모양뿐이다.
          */}
          {isAnonymous ? (
            <LoginInvitePanel
              onClose={() => {
                setIsOpen(false)
              }}
              titleId={PANEL_TITLE_ID}
            />
          ) : screen.onEventDetail ? (
            <ChatPanel
              onClose={() => {
                setIsOpen(false)
                buttonRef.current?.focus()
              }}
              session={session}
              titleId={PANEL_TITLE_ID}
            />
          ) : (
            <FixedQuestionPanel
              onClose={() => {
                setIsOpen(false)
                buttonRef.current?.focus()
              }}
              session={fixedQuestions}
              titleId={PANEL_TITLE_ID}
            />
          )}

          {/*
            말풍선 꼬리. 창이 **캐릭터가 하는 말**로 읽히게 한다.

            🔴 **창 안이 아니라 바깥에 둔다.** 두 패널 모두 `overflow-hidden` 이라(모서리를
            둥글게 깎으려고) 안에 넣으면 잘려서 보이지 않는다. 여기는 그 바깥이다.

            `right` 가 캐릭터 한가운데를 가리킨다 — 창과 캐릭터가 **오른쪽 변을 공유**하므로
            (둘 다 `right: CORNER_GAP`), 창 오른쪽 끝에서 캐릭터 반지름만큼 들어온 자리가
            곧 캐릭터의 중심이다. 거기서 삼각형 폭의 절반을 더 빼면 꼭짓점이 중심에 온다.

            `bottom` 을 -11 로 두어 1px 겹친다. 정확히 붙이면 경계에 실금이 보인다.
          */}
          <span
            aria-hidden="true"
            className="absolute bottom-[-11px] h-0 w-0 border-x-[10px] border-t-[12px] border-x-transparent border-t-n-0"
            style={{ right: CORNER_SIZE / 2 - 10 }}
          />
        </div>
      ) : null}
    </>
  )
}
