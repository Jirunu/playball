import { useEffect, useRef, useState } from 'react'
import { useLocation, useMatch } from 'react-router'

import { ROUTE_PATHS } from '@/app/routePaths'
import ChatPanel from '@/features/chatbot/components/ChatPanel'
import FixedQuestionPanel from '@/features/chatbot/components/FixedQuestionPanel'
import LoginInvitePanel from '@/features/chatbot/components/LoginInvitePanel'
import MyballCharacter from '@/features/chatbot/components/MyballCharacter'
import { useBallFlight } from '@/features/chatbot/hooks/useBallFlight'
import { useBallPlacement } from '@/features/chatbot/hooks/useBallPlacement'
import { useBallPlay } from '@/features/chatbot/hooks/useBallPlay'
import { useChatSession } from '@/features/chatbot/hooks/useChatSession'
import { useEventGamePresence } from '@/features/chatbot/hooks/useEventGamePresence'
import { useFixedQuestions } from '@/features/chatbot/hooks/useFixedQuestions'
import { useTeaser } from '@/features/chatbot/hooks/useTeaser'
import {
  askLabelFor,
  FOLD_LABEL,
  MYBALL_NAME,
  PLAY_IDLE_TEXTS,
  PLAY_REACTION_MS,
  PLAY_TEASER_HIDDEN_MS,
  PLAY_TEASER_VISIBLE_MS,
  PLAY_THROW_TEXTS,
  TEASER_HOVER_TEXT,
  teaserTextFor,
  UNFOLD_LABEL,
  type ChatbotMode,
} from '@/features/chatbot/lib/copy'
import { useAuth } from '@/features/auth'
import '@/features/chatbot/chatbot.css'

const PANEL_TITLE_ID = 'myball-panel-title'

/** 코너에 있을 때의 크기(px). 말풍선·대화창 위치가 전부 이 값에서 나온다. */
const CORNER_SIZE = 96
/** 화면 가장자리와의 거리(px). spacing 8단계의 `*-6` 과 같은 값이다. */
const CORNER_GAP = 24

/**
 * 말풍선이 캐릭터에서 떨어진 거리(px).
 *
 * 접어두기 버튼이 **말풍선과 오른쪽 변을 맞추려면** 같은 값을 봐야 해서 상수로 뺐다
 * (S15P21A503-801). 전에는 `style` 안에 숫자로만 있었다.
 */
const TEASER_GAP = 12

/**
 * 말풍선의 생김새. **자리 잡는 방법(`fixed` / `absolute`)만 쓰는 쪽이 붙인다.**
 *
 * 놀이 모드(S15P21A503-741)에서는 공이 돌아다니므로 말풍선이 **도크 안쪽 자식**으로
 * 들어가 도크의 `transform` 을 그대로 물려받는다 — 좌표를 따로 계산하지 않아도 따라온다.
 * 그 밖에서는 지금처럼 코너 고정 좌표에 `fixed` 로 앉는다.
 */
const TEASER_CLASS =
  'pointer-events-none z-(--z-dropdown) origin-bottom-right rounded-md rounded-br-sm bg-navy px-4 py-2.5 text-body-sm font-medium whitespace-nowrap text-n-0 shadow-overlay transition-[opacity,scale,translate] ease-out'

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
 * ## 접어둘 수 있다 — 랜딩 빼고 (S15P21A503-801)
 *
 * 말풍선 아래 `>` 를 누르면 **화면 오른쪽 끝의 손잡이 하나로 줄어든다.** 오른쪽 아래 모서리는
 * 본문도 쓰는 자리라(베팅 상세의 `베팅하기` 버튼) 치울 수단이 필요했다.
 *
 * 🔴 **랜딩에서는 접을 수 없다.** 거기서 공은 치워야 할 방해물이 아니라 화면의 주인공이다.
 * 상태를 저장하지 않는 것과 함께 근거는 아래 `isFolded` 주석에 있다.
 *
 * 🔴 **히어로 자리의 공은 누를 수 없다.** 대화창이 늘 코너에 열려서, 화면 한가운데의 공을
 * 누르면 창이 공에서 떨어진 자리에 뜬다. 놀이 모드(`-741`)가 같은 이유로 버튼을 내린 것과
 * 같은 판단이다.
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
 *
 * 🔴 **화면을 옮기면 창은 닫고 대화는 남긴다** (S15P21A503-864). 언마운트되지 않는다고 열어
 * 둔 창까지 따라다니면, 사용자가 열지 않은 창이 도착한 화면에 떠 있는 것이 된다. 근거는
 * 아래 `isOpen` 옆 주석에 있다.
 */
export default function ChatbotDock() {
  const { status, user } = useAuth()
  const { pathname } = useLocation()
  const eventDetail = useMatch(ROUTE_PATHS.eventDetail)

  const isAnonymous = status === 'anonymous'
  // 헤더가 관리자 메뉴를 가르는 방식과 같다 (`AppHeader`). `UserRole` 이 리터럴 유니온이라
  // 오타는 타입체크에서 걸린다.
  const isAdmin = user?.role === 'ADMIN'

  /*
    경기 상세인가 — 그리고 **그 이벤트에 경기가 붙어 있나** (S15P21A503-799).

    🔴 **경로만으로는 모자라다.** 관리자가 손으로 만든 이벤트에는 붙은 경기가 없어
    (`game === null`) AI 가 근거로 쓸 것이 없다. 상세 화면은 이미 그 값으로 AI 패널 셋을
    가리는데(`-580`), 챗봇만 경로를 보고 자유 질문 창을 열고 있었다.

    🔴 **베팅 화면(`/events/:id/bet`)은 "그 외" 다.** `eventId` 가 있어 AI 를 부를 수는
    있지만, 거기는 **결정을 내리는 자리**라 대화창이 열리면 답이 사실 정보뿐이어도 참고
    의견처럼 읽힌다. 이 `useMatch` 는 그 경로에 매칭되지 않으므로 따로 막을 것이 없다.
  */
  const presence = useEventGamePresence(
    eventDetail?.params.id,
    /*
      🔴 **비로그인으로 부르면 멀쩡한 방문자의 세션이 내려간다.** 이 경로는 로그인이
      필요하고(`-814`), 401 은 `notifyUnauthorized()` 로 가서 `-602` 의 세션 하차가 된다.
      공이 안 뜨는 사람에게는 애초에 부를 이유도 없다 — 아래 early return 이 그리기를 막아도
      훅은 그보다 위에서 이미 돌기 때문에, 조건을 여기서 한 번 더 세운다.

      `status !== 'loading'` 도 그 early return 들과 같은 이유다 — 조회 중에는 `user` 가
      null 이라 `isAdmin` 이 아직 거짓이다.
    */
    eventDetail !== null && !isAnonymous && !isAdmin && status !== 'loading',
  )
  /*
    챗봇이 지금 무엇을 할 수 있는가. **문구 셋과 캐릭터와 패널이 이 값 하나를 본다**
    (`copy.ts`) — 전에는 `onEventDetail` 불리언이었고, 그래서 패널만 갈아 끼우면 헬멧 쓴
    공이 고정 질문 창을 여는 상태가 될 수 있었다.

    ⚠️ **판정 전(`'unknown'`)에는 `'noGame'` 쪽에 둔다.** 자유 질문 쪽으로 기울면 헬멧 쓴
    공이 잠깐 떴다가 고정 질문 창으로 바뀐다(완료 기준 4). 그 구간에는 창을 아예 열지
    않으므로(아래 `onClick`) 사용자가 보는 것은 **아직 헬멧이 없는 공**뿐이다 — 약화가
    아니라 더하기 전이라 `-680` 의 원칙과 어긋나지 않는다.
  */
  const mode: ChatbotMode =
    eventDetail === null ? 'fixed' : presence === 'linked' ? 'free' : 'noGame'
  const { placement, heroBox } = useBallPlacement(pathname === ROUTE_PATHS.home && isAnonymous)

  const dockRef = useRef<HTMLDivElement>(null)
  const squashRef = useRef<HTMLSpanElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  /*
    놀이터 자격 (S15P21A503-741). **비로그인 랜딩이면 참.**

    자리 판정을 켜는 조건과 같은 값이라 위에서 한 번 더 쓴다 — 로그인 상태는 이 값이
    거짓이라 아래 놀이 관련 분기에 **구조적으로 들어올 수 없다.**
  */
  const canPlay = pathname === ROUTE_PATHS.home && isAnonymous

  /*
    🔴 **놀이터에서는 비행 연출을 끈다** (S15P21A503-741). 거기서는 큰 공이 히어로 자리에
    박혀 있고, 그 자리를 지나면 작은 공이 떨어져 내려온다 — 코너까지 날아가는 연출과
    역할이 겹치고, 켜 두면 2.8초 날아간 뒤에야 물리가 시작돼 공이 두 번 움직인다.
  */
  const isFlying = useBallFlight(dockRef, squashRef, placement, pathname, !canPlay)

  const [isOpen, setIsOpen] = useState(false)
  /*
    화면을 옮기면 대화창을 닫는다 (S15P21A503-864).

    이 컴포넌트는 앱 셸이라 라우트가 바뀌어도 언마운트되지 않는데(`App.tsx`), 그래서 열어 둔
    창이 도착한 화면까지 따라왔다 — 경기 상세에서 연 자유 질문 창이 **내용만 고정 질문 창으로
    갈린 채** 남고, 도착한 화면의 오른쪽 아래를 그대로 덮었다.

    🔴 **`useEffect` 가 아니라 렌더 중 파생이다.** effect 는 페인트 뒤에 돌아 **새 화면의 첫
    프레임에 옛 창이 한 번 그려진다** — 고치려던 장면이 1프레임짜리로 남는다. 덤으로
    `react/set-state-in-effect` 도 피한다. `useChatSession` 은 규칙이 권하는 셋이 거기서는 다
    막혀 껐지만(그쪽 머리말), 여기는 ref 를 건드리지 않아 막히는 것이 없다.

    🔴 **`pathname` 만 본다.** 랭킹 탭(`?metric`·`?period`)과 베팅 옵션 선택(`?option`)이
    쿼리로 도는 자리라, `search` 까지 보면 **탭을 누를 때마다 창이 사라진다.**

    🔴 **포커스를 옮기지 않는다.** `Esc` 와 닫기 버튼이 `buttonRef` 로 돌리는 것은 사용자가 창
    안에서 닫았기 때문이다. 헤더 링크로 옮겼으면 포커스는 그 링크에 있어야 한다 — 여기서
    끌어오면 **새 화면의 포커스가 오른쪽 아래 구석으로 튄다.**

    🔴 **early return 들보다 위에 있어야 한다.** 관리자·비로그인 비랜딩은 `null` 을 반환할 뿐
    상태는 살아 있어서, 아래에 두면 그 화면을 지나가는 동안 닫히지 않는다.

    접힘(`isFolded`)은 건드리지 않는다 — 라우트를 옮겨도 유지되는 것이 `-801` 의 결정이다.
  */
  const [openedPathname, setOpenedPathname] = useState(pathname)
  if (pathname !== openedPathname) {
    setOpenedPathname(pathname)
    setIsOpen(false)
  }
  /*
    커서를 올렸는가. 포커스도 같이 본다 — 키보드로 도달한 사람에게도 같은 안내가 필요하다.
    터치는 `pointerleave` 가 오지 않을 수 있는데, 눌러서 창이 열리면 어차피 감춰진다.
  */
  const [isHovered, setIsHovered] = useState(false)
  /*
    접어 두었는가 (S15P21A503-801).

    🔴 **화면 아래 오른쪽은 본문도 쓰는 자리다.** 베팅 상세의 `베팅하기` 버튼이 화면 끝에서
    40px 안쪽에 서는데 캐릭터가 24~120px 을 차지해 **80px 이 캐릭터 뒤로 들어갔다** — 그
    자리를 누르면 베팅이 아니라 대화창이 열렸다. 본문을 옮겨서는 못 푼다(말풍선이 화면
    끝에서 306px 까지 닿는데 반달 카드가 그보다 좁다). **떠 있는 쪽을 치울 수단을 준다.**

    🔴 **랜딩에서는 접을 수 없다** (2026-09-18 사용자 지시). 거기서 공은 치워야 할 방해물이
    아니라 **화면의 주인공**이다 — 비로그인이면 놀이터(`-741`)이고, 로그인이어도 랜딩에는
    가릴 본문이 오른쪽 아래에 없다.

    🔴 **저장하지 않는다.** 새로고침하면 다시 펴진다 — 접어 둔 것을 영구히 기억하면 다시
    꺼내는 손잡이를 못 찾은 사람에게 챗봇이 영영 사라진 것이 된다. 라우트를 옮기는 동안에는
    유지된다(이 컴포넌트가 앱 셸이라 언마운트되지 않는다).
  */
  const [isFolded, setIsFolded] = useState(false)
  /** 접을 수 있는 화면인가. 랜딩이 아니면 참 — 판정이 셋(주기·버튼·손잡이)에 걸려 한 곳에 둔다. */
  const foldable = pathname !== ROUTE_PATHS.home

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
    isOpen && mode !== 'free' && !isAnonymous,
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

  /*
    놀이 모드 (S15P21A503-741). **비로그인 랜딩에서 히어로 자리를 지난 뒤**에만 켜진다.

    🔴 조건이 `useBallPlacement` 의 `enabled` 와 같은 뿌리다 — 로그인이면 그 훅이 항상
    `corner` 를 주지만, 여기서 `isAnonymous && 랜딩` 을 다시 확인하므로 **로그인 상태는
    구조적으로 이 모드에 들어올 수 없다.**

    🔴 **비행을 기다리지 않는다.** 위에서 `useBallFlight` 을 꺼 두었으므로 여기서 쓰는
    `transform` 을 덮어쓸 상대가 없다. `!isFlying` 을 달아 두면 켜지지 않는 연출이
    끝나기를 기다리는 조건이 되어, 읽는 사람에게 없는 순서를 알린다.
  */
  const isPlayground = canPlay && placement === 'corner'
  const { isGrabbed, throwCount, isReacting, onPointerDown } = useBallPlay(
    isPlayground,
    dockRef,
    CORNER_SIZE,
    PLAY_REACTION_MS,
  )

  const { visible: cycling, cycle } = useTeaser(
    // 접혀 있으면 주기도 멈춘다 — 그리지 않는 말풍선의 타이머를 계속 돌릴 이유가 없다.
    isInCorner && !isOpen && !isHovered && !(isFolded && foldable),
    isPlayground ? PLAY_TEASER_VISIBLE_MS : undefined,
    isPlayground ? PLAY_TEASER_HIDDEN_MS : undefined,
  )

  /*
    말풍선은 두 가지가 띄운다 — **5초 주기**와 **커서 올림**. 창이 열려 있으면 둘 다 끈다.
    커서를 올리면 주기와 무관하게 즉시 뜨므로, 뜸을 들이지 않고 바로 반응하는 것처럼 보인다.
  */
  /*
    놀이 문구 (S15P21A503-741).

    **가만히 있을 때**는 `PLAY_IDLE_TEXTS` 를 순서대로 돌린다. 무작위로 고르면 같은 문구가
    연달아 나올 수 있고, 그러면 반응이 아니라 고정 문구로 읽힌다.

    **던진 직후**에는 반응 문구를 끼워 넣는다. `throwCount` 가 던질 때마다 늘어나므로
    그 값으로 다음 문구를 고르고, 잠시 뒤 평소 주기로 돌아간다.
  */
  const playText = isReacting
    ? (PLAY_THROW_TEXTS[(throwCount - 1) % PLAY_THROW_TEXTS.length] ?? PLAY_THROW_TEXTS[0])
    : (PLAY_IDLE_TEXTS[cycle % PLAY_IDLE_TEXTS.length] ?? PLAY_IDLE_TEXTS[0])

  /*
    놀이 모드에서는 **잡고 있는 동안 말풍선을 감춘다** — 공을 끌고 다니는데 말풍선이 따라
    붙어 다니면 커서 주변이 시끄럽다. 놓으면 반응 문구로 곧장 돌아온다.
  */
  const showTeaser = isPlayground
    ? !isOpen && !isGrabbed && (isHovered || cycling || isReacting)
    : isInCorner && !isOpen && (isHovered || cycling)

  /*
    🔴 놀이 모드에서는 `TEASER_HOVER_TEXT`("저를 눌러보세요!")를 쓰지 않는다. 눌러도
    대화창이 열리지 않으므로 **없는 기능을 안내하는 문구**가 된다.
  */
  const teaserText = isPlayground ? playText : isHovered ? TEASER_HOVER_TEXT : teaserTextFor(mode)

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

  /*
    접어 두었다 — 화면 오른쪽 끝에 손잡이만 남긴다 (S15P21A503-801).

    🔴 **완전히 지우지 않는다.** 지우면 다시 꺼낼 방법이 화면에 없어져, 접은 사람이 챗봇을
    잃어버린 것이 된다. 손잡이는 가장자리에 붙어 있어 본문 어느 요소도 가리지 않는다 —
    캐릭터가 쓰던 24~120px 구간이 통째로 비워진다.

    `foldable` 이 랜딩을 막으므로 **놀이터·히어로 자리는 여기 걸리지 않는다.** 로그인 상태로
    접어 둔 뒤 로그아웃해 랜딩으로 가도 공이 그대로 나온다.
  */
  if (isFolded && foldable) {
    return (
      <button
        aria-label={UNFOLD_LABEL}
        className="fixed z-(--z-dropdown) cursor-pointer rounded-l-md bg-navy py-3 pr-1 pl-1.5 text-body font-normal text-n-0 shadow-overlay outline-none hover:bg-navy-l1 focus-visible:ring-3 focus-visible:ring-navy"
        onClick={() => {
          setIsFolded(false)
        }}
        style={{ right: 0, bottom: CORNER_GAP }}
        type="button"
      >
        {/* 꺾쇠는 장식이다 — 뜻은 `aria-label` 이 준다 (`PanelSection` 과 같은 규칙). */}
        <span aria-hidden="true" className="block rotate-180">
          &gt;
        </span>
      </button>
    )
  }

  return (
    <>
      {/*
        🔴 **`z-dropdown`(200)이다. 모달(400)보다 아래여야 한다.** 랜딩에서 선택지를 누르면
        `RewardDialog` 가 뜨는데, 공이 그 위를 덮으면 팝업이 반쯤 가려진다.

        히어로 자리에서는 `absolute` 다 — 문서 기준 좌표라 **스크롤을 따라 자연스럽게
        움직인다.** `fixed` 로 두고 스크롤마다 위치를 다시 계산하지 않아도 된다.
      */}
      {/*
        🔴 **놀이 모드에서는 `right`/`bottom` 이 아니라 `left: 0; top: 0` 이다**
        (S15P21A503-741). `useBallPlay` 가 매 프레임 `transform` 으로 좌표를 쓰는데,
        `right` 기준으로 두면 두 좌표계가 섞여 공이 엉뚱한 데로 간다.
      */}
      <div
        className={`z-(--z-dropdown) ${inHero ? 'absolute' : 'fixed'}`}
        ref={dockRef}
        style={
          inHero
            ? { top: heroBox.top, left: heroBox.left, width: heroBox.size, height: heroBox.size }
            : isPlayground
              ? { left: 0, top: 0, width: CORNER_SIZE, height: CORNER_SIZE }
              : {
                  right: CORNER_GAP,
                  bottom: CORNER_GAP,
                  width: CORNER_SIZE,
                  height: CORNER_SIZE,
                }
        }
      >
        {/*
          🔴 **놀이 모드에서는 버튼이 아니라 장식이다** (S15P21A503-741).

          거기서는 눌러도 대화창이 열리지 않으므로 `aria-expanded`·`aria-haspopup` 과
          낭독기 이름("…에게 물어보기")이 **없는 기능을 알리는 거짓말**이 된다. 역할을
          지우고 `aria-hidden` 으로 내린다.

          ⚠️ 그 화면에서는 키보드로 공을 잡을 수 없게 된다. **던지기는 마우스 놀이**이고
          공이 전하는 정보가 없어(문구는 말풍선이 따로 그린다) 잃는 것이 없다고 봤다.
        */}
        {isPlayground ? (
          <div
            aria-hidden="true"
            className={`block h-full w-full touch-none rounded-full ${
              isGrabbed ? 'cursor-grabbing' : 'cursor-grab'
            }`}
            onPointerDown={onPointerDown}
          >
            <MyballCharacter
              animated
              dockRef={dockRef}
              canAskFreely={mode === 'free'}
              squashRef={squashRef}
            />
            {/*
              🔴 **도크 안에 둔다.** 공이 돌아다니므로 코너 고정 좌표에 매달아 두면
              말풍선만 구석에 남는다. 자식으로 두면 도크의 `transform` 을 물려받아
              좌표 계산 없이 따라온다.

              공의 **왼쪽 위**에 붙인다 — 공이 오른쪽 벽에 붙어 있을 때 말풍선이 화면
              밖으로 나가지 않는 쪽이다.
            */}
            <div
              className={`${TEASER_CLASS} absolute right-full bottom-3/4 mr-3 duration-300 ${
                showTeaser
                  ? 'translate-y-0 scale-100 opacity-100'
                  : 'translate-y-1 scale-95 opacity-0'
              }`}
            >
              {teaserText}
            </div>
          </div>
        ) : inHero ? (
          /*
            🔴 **히어로 자리의 큰 공도 버튼이 아니다** (S15P21A503-801). 바로 위 놀이 모드와
            **같은 이유의 다른 자리**다 — 대화창은 자리와 무관하게 늘 오른쪽 아래에 열리는데
            (아래 대화창 주석) 히어로 자리의 공은 **화면 한가운데**에 있다. 누르면 창이 공에서
            한참 떨어진 코너에 뜨고 **창 아래 말풍선 꼬리가 아무것도 가리키지 않는다.**

            **잃는 것이 없다.** 히어로는 비로그인 랜딩에만 있고 거기서 눌러 얻는 것은
            `LoginInvitePanel` 하나인데, 같은 안내가 랜딩 본문에 이미 있다. 자리를 지나 내려오면
            그대로 눌린다(로그인 상태) 또는 장난감이 된다(비로그인, `-741`).

            🔴 **`disabled` 로 막지 않는다.** `disabled` 버튼은 탭 순서에서만 빠지고 여전히
            버튼으로 읽힌다 — 거기서는 아예 누를 것이 아니므로 역할째 내린다.
          */
          <div aria-hidden="true" className="h-full w-full">
            <MyballCharacter
              animated={!isOpen}
              dockRef={dockRef}
              canAskFreely={mode === 'free'}
              squashRef={squashRef}
            />
          </div>
        ) : (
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
              /*
                판정 전에는 열지 않는다 (S15P21A503-799, 완료 기준 4). 어느 창을 열지 모르는
                구간이고 상세 화면도 아직 "불러오는 중…" 이다. 조회가 실패해도 `'none'` 으로
                떨어지므로 영영 안 눌리는 상태로 남지 않는다.
              */
              if (eventDetail !== null && presence === 'unknown') return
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
              {isOpen ? `${MYBALL_NAME} 대화창 닫기` : askLabelFor(mode)}
            </span>
            <MyballCharacter
              animated={!isOpen}
              dockRef={dockRef}
              canAskFreely={mode === 'free'}
              squashRef={squashRef}
            />
          </button>
        )}
      </div>

      {/*
        말풍선 티저. 코너에 있을 때만 그리므로 위치를 코너 기준 고정값으로 둔다.

        `aria-hidden` 인 이유: 화면에 뜬 장식 문구지 사용자가 응답할 것이 아니다. 캐릭터
        버튼이 이미 "물어보기" 라는 이름을 갖고 있어 스크린리더에는 그것으로 충분하다.
      */}
      {isPlayground || !isInCorner || isOpen ? null : (
        <div
          aria-hidden="true"
          /*
            🔴 **감출 때도 요소를 지우지 않는다.** 지우면 사라지는 장면이 없어 툭 끊긴다 —
            CSS 전환은 남아 있는 요소에만 걸린다. 그래서 `opacity`·`scale` 만 오간다.

            커서를 올렸을 때는 **기다리지 않는다** — 주기 전환(0.5초)보다 빠른 0.15초다.
          */
          className={`${TEASER_CLASS} fixed ${
            isHovered ? 'duration-150' : 'duration-500'
          } ${showTeaser ? 'translate-y-0 scale-100 opacity-100' : 'translate-y-1 scale-95 opacity-0'}`}
          style={{
            right: CORNER_GAP + CORNER_SIZE + TEASER_GAP,
            bottom: CORNER_GAP + CORNER_SIZE * 0.24,
          }}
        >
          {teaserText}
        </div>
      )}

      {/*
        접어두기 (S15P21A503-801). **말풍선 바로 아래, 캐릭터 왼쪽**에 선다 — 오른쪽 변을
        말풍선과 맞추고(`CORNER_GAP + CORNER_SIZE + TEASER_GAP`) 바닥에 붙는다.

        🔴 **말풍선이 떠 있을 때만 그리지 않는다.** 말풍선은 몇 초 주기로 사라지는데 거기에
        묶으면 **접고 싶을 때 버튼이 없다.** 코너에 앉아 있고 대화창이 닫혀 있으면 늘 있다.

        ⚠️ 대화창이 열려 있을 때는 빼 둔다 — 그 자리를 창이 쓰고, 창에는 이미 닫기가 있다.
        놀이터(`-741`)와 랜딩에서도 빼 둔다 — `foldable` 주석 참고.

        크기는 28×28 이다. WCAG 2.5.8 의 최소 표적(24×24)보다 크게 잡았다.
      */}
      {!foldable || isPlayground || !isInCorner || isOpen ? null : (
        <button
          aria-label={FOLD_LABEL}
          className="fixed z-(--z-dropdown) flex h-7 w-7 cursor-pointer items-center justify-center rounded-full bg-navy/70 text-body font-normal text-n-0 outline-none hover:bg-navy focus-visible:ring-3 focus-visible:ring-navy"
          onClick={() => {
            setIsFolded(true)
          }}
          style={{ right: CORNER_GAP + CORNER_SIZE + TEASER_GAP, bottom: CORNER_GAP }}
          type="button"
        >
          <span aria-hidden="true">&gt;</span>
        </button>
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
          ) : mode === 'free' ? (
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
              mode={mode}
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
