import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'

import { onBalanceChanged } from '@/app/api/balanceSignal'
import { onProfileImageChanged } from '@/app/api/profileSignal'
import { ROUTE_PATHS } from '@/app/routePaths'
import { authAdapter, formatBalance, useAuth, useCurrentUserId } from '@/features/auth'
import type { MyProfile } from '@/features/auth'
import { CARD_IMAGE_WIDTH, nftImageUrl, useHasCard } from '@/features/nft-cards'
import { NOTIFICATIONS_MENU_ID, NotificationBell } from '@/features/notifications'

/**
 * 자산 칩의 면. **라임이다** (S15P21A503-661).
 *
 * 전에는 잉크 면 위의 작은 흰 글씨라 눈에 잘 안 띄었고, 그래서 목록 화면마다 같은 숫자를
 * 다시 그리는 라임 패널(126px)을 따로 두고 있었다. 헤더에서 한 번 제대로 보여주면 그 패널이
 * 필요 없어진다.
 *
 * ⚠️ **헤더는 전역이라 이 라임이 모든 화면에 상시로 뜬다.** 디자인 시스템의 `화면당 accent
 * 1개` 와 부딪힐 수 있다 — 랜딩 CTA·카드의 `베팅 중` 뱃지도 라임이다. 눈으로 확인하고
 * 남겨 둔 선택이며, 낮추려면 `lime-l2` 가 다음 후보다.
 *
 * 높이를 `로그아웃` 버튼(36px)에 맞춘다. 헤더가 칩 때문에 높아지면 모든 화면이 내려간다.
 */
const ASSET_CHIP = 'flex shrink-0 items-center gap-2 rounded-full bg-lime px-3 py-1'

/**
 * 칩 안의 숫자 링크.
 *
 * 🔴 **라임 위에서는 글자도 포커스 링도 네이비다.** 흰 글자는 대비 1.17, 라임 링은 라임 면
 * 위에서 아예 보이지 않는다. 헤더의 다른 링크(잉크 면)와 규칙이 반대라, 이 둘을 같은 상수로
 * 묶지 않는다. 링 오프셋도 `lime` 이어야 링 둘레에 잉크색 테가 생기지 않는다.
 */
const ASSET_LINK =
  'text-body-sm flex items-baseline gap-0.5 rounded-sm text-navy outline-none hover:text-navy-d2 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2 focus-visible:ring-offset-lime'

/** 충전 버튼. 라임 면 위라 네이비로 채운다. */
const CHARGE_BUTTON =
  'shrink-0 rounded-full bg-navy px-3 py-1 text-body-sm font-medium text-n-0 outline-none hover:bg-navy-l1 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2 focus-visible:ring-offset-lime'

/**
 * 닉네임 옆 자산 칩 — 포인트 · 충전 · 마일리지.
 *
 * 포인트와 마일리지는 **쓰임이 다른 별개 화폐**라(하나는 베팅, 하나는 응모) 둘 다 보여야
 * 한다. 자세한 것은 `/account` 가 맡는다.
 *
 * **이름이 `HeaderBalance` 가 아니다** (S15P21A503-661). 잔액만 보여주는 것이 아니라 충전
 * 진입점을 함께 들고 있어서다.
 *
 * 🔴 **조회를 스스로 하지 않는다** (S15P21A503-831). 전에는 이 안에 있었는데, 아바타가
 * 닉네임 왼쪽에 생기면서 형제 둘이 같은 응답을 쓰게 됐다. 따로 읽으면 **이메일·전화·주소가
 * 실린 응답이 두 번** 오간다 — 저장소가 폴링용으로 `/balance` 를 따로 판 바로 그 이유다
 * (`MyProfile` 주석). 조회는 `HeaderUser` 가 들고 있다.
 */
function HeaderAssets({ profile }: { profile: MyProfile | null }) {
  /*
    🔴 **못 불러왔다고 칩째로 비우지 않는다** (S15P21A503-661). 전에는 여기서
    `if (profile === null) return null` 로 끝냈는데, 충전 버튼이 이 안으로 들어온 지금
    그렇게 하면 **잔액을 못 읽는 날 충전 가는 길까지 사라진다.** 숫자 두 덩어리만 조건부로
    그리고 칩과 버튼은 그대로 둔다 — 숫자가 없으면 `[충전 ›]` 만 남은 칩이 된다.
  */
  const point = profile === null ? null : formatBalance(profile.pointBalance)
  const mileage = profile === null ? null : formatBalance(profile.mileageBalance)

  return (
    <div className={ASSET_CHIP}>
      {/*
        **눌러서 `/account` 로 간다.** 잔액을 본 사람이 다음에 하려는 일(충전·인출·내역 확인)이
        전부 거기 있다. 헤더의 `내 정보` 와 같은 곳이지만, 숫자를 보고 바로 누르는 동선이
        링크 이름을 찾아 옮겨 가는 것보다 짧다.

        `aria-label` 이 필요하다 — 링크 글자가 "12,000 P" 뿐이라 그대로 읽으면 **어디로
        가는 링크인지 알 수 없다.** 포인트와 마일리지가 각각 링크라 라벨도 따로 준다.
      */}
      {point === null ? null : (
        <Link
          aria-label={`내 정보에서 자산 보기. 베팅 가능 포인트 ${point}`}
          className={ASSET_LINK}
          to={ROUTE_PATHS.me}
        >
          <span className="font-bold tabular-nums">{point}</span>P
        </Link>
      )}

      {/*
        🔴 **충전은 포인트 바로 뒤다** (S15P21A503-661). 충전으로 늘어나는 것은 포인트이고
        마일리지는 응모에서 쌓이는 별개 화폐라, 버튼이 포인트 옆에 붙어야 **무엇을 충전하는
        것인지가 자리로** 드러난다.

        라임 면 위라 버튼을 네이비로 채운다. 라임 위에 라임 버튼을 두면 경계가 안 보인다.
      */}
      <Link className={CHARGE_BUTTON} to={ROUTE_PATHS.charge}>
        충전 <span aria-hidden="true">›</span>
      </Link>

      {mileage === null ? null : (
        <>
          {/* 구분선. 왼쪽(포인트·충전)과 오른쪽(마일리지)이 다른 화폐라는 표시다. */}
          <span aria-hidden="true" className="h-4 w-px bg-navy/25" />
          <Link
            aria-label={`내 정보에서 자산 보기. 마일리지 ${mileage}`}
            className={ASSET_LINK}
            to={ROUTE_PATHS.me}
          >
            <span className="font-bold tabular-nums">{mileage}</span>M
          </Link>
        </>
      )}
    </div>
  )
}

/**
 * 아바타의 공통 모양. 사진일 때와 빈 동그라미일 때가 **같은 크기·같은 테두리**여야 둘 사이를
 * 오갈 때 옆 글자가 밀리지 않는다.
 *
 * 🔴 **32px 을 넘기지 않는다.** 이 줄에서 제일 높은 것이 `로그아웃` 버튼(40px 실측)이고,
 * 그보다 커지면 **헤더가 높아져 모든 화면이 내려간다** (자산 칩이 높이를 맞추는 것과 같은 규칙).
 *
 * 🔴 **잉크 면이라 대비 기준이 뒤집힌다.** `/card` 화면(흰 바탕)은 빈 동그라미를 `n-50` 으로
 * 두지만 그 값은 여기서 밝은 점이 된다. 테두리가 유일한 식별 수단이므로 3:1 이 필요하고,
 * 잉크 면 위 `n-300` 이 5:1 로 충족한다 — `로그아웃` 버튼이 이미 같은 근거로 `n-300` 이다.
 */
const AVATAR = 'size-8 shrink-0 rounded-full border border-n-300'

/**
 * 닉네임 왼쪽 프로필 사진 (S15P21A503-831).
 *
 * `-830` 이 발행한 카드를 프로필 사진으로 걸 수 있게 했는데 **보이는 곳이 `/card` 안뿐**이라,
 * 설정해 놓고도 평소에는 아무 데서도 보이지 않았다. 아래 말풍선이 *"프로필 사진이 돼요"* 라고
 * 말하는 것도 이 자리가 생겨야 참이 된다.
 *
 * ⚠️ `-906` 부터는 **고르는 단계가 없다.** 발행하면 자동으로 걸리므로 `cid` 가 `null` 인 것은
 * *"안 걸기로 했다"* 가 아니라 **아직 발행하지 않았다**는 뜻이다 (이미지가 안 뜨는 경우는
 * 아래 `imageFailed` 가 따로 받는다).
 *
 * **링크가 아니다.** 바로 오른쪽에 `내 정보` 가 이미 있다.
 *
 * `alt=""` + `aria-hidden` 인 것은 바로 옆이 `{닉네임}님` 이기 때문이다 — 읽으면 같은 것을
 * 두 번 말한다.
 *
 * @param cid 프로필로 쓰는 카드의 CID. `null` 이면 빈 동그라미
 */
function HeaderAvatar({ cid }: { cid: string | null }) {
  const [imageFailed, setImageFailed] = useState(false)

  /*
    🔴 **실패를 조용히 삼킨다.** 핀이 떨어졌거나 게이트웨이가 죽으면 이미지가 안 온다.
    헤더는 전역이라 오류 문구를 띄울 자리가 아니고, 아바타 하나 때문에 모든 화면에 경고가
    상주하는 편이 훨씬 나쁘다.

    `cid` 가 바뀌면 다시 시도해야 하므로 `key` 로 컴포넌트를 갈아 끼운다 — `imageFailed` 가
    남아 있으면 **새 사진을 걸어도 빈 동그라미 그대로**다.
  */
  if (cid === null || imageFailed)
    return <span aria-hidden="true" className={`${AVATAR} bg-navy-l1`} />

  return (
    <img
      alt=""
      aria-hidden="true"
      className={`${AVATAR} bg-navy-l1 object-cover`}
      onError={() => setImageFailed(true)}
      // 🔴 **캐시를 깨는** 쿼리스트링을 붙이지 않는다. CID 가 내용의 해시라 같은 URL 이
      //    다른 내용을 줄 수 없어 캐시하기에 완벽한데, `?t=…` 하나가 그 이점을 버린다.
      //    폭(`?w=`)은 값이 고정이라 그 규칙을 어기지 않는다 — 32px 자리에 949KB 원본을
      //    받던 것을 막는다 (S15P21A503-912).
      src={nftImageUrl(cid, CARD_IMAGE_WIDTH.sm)}
    />
  )
}

/**
 * 로그인한 사람의 헤더 묶음 — **아바타 · 닉네임 · 자산 칩**.
 *
 * 🔴 **프로필 조회가 여기 하나뿐이다** (S15P21A503-831). 아바타와 자산 칩이 같은 응답
 * (`GET /users/:userId`)을 쓰는데 각자 읽으면 **이메일·전화·주소가 실린 응답이 두 번**
 * 오간다. 셋을 한 컴포넌트로 묶은 이유가 그것이고, 나누고 싶어지면 조회를 더 위로 올릴 일이지
 * 각자 읽을 일이 아니다.
 *
 * ⚠️ 이 컴포넌트는 **로그인이 확정된 자리에서만** 렌더된다. `useCurrentUserId` 가 비로그인
 * 상태에서 던지기 때문이다(그 훅의 주석 참고). `AppHeader` 본문에서 직접 부를 수 없는 이유이자
 * 이 컴포넌트가 존재하는 이유다.
 *
 * 🔴 **`userId` 만으로는 다시 조회되지 않는다.** `AppHeader` 는 SPA 에서 언마운트되지 않아
 * 이 effect 가 앱 로드 때 한 번 돌고 끝이다. 충전·베팅을 해도 헤더 값이 그대로였고
 * (S15P21A503-604), 프로필 사진을 걸어도 아바타가 그대로다 (S15P21A503-831). 그래서 신호
 * **둘 다** 듣는다 — 하는 일은 양쪽이 같다. 프로필을 다시 읽는다.
 */
function HeaderUser({
  menuOpen,
  nickname,
  onMenuClose,
  onMenuToggle,
}: {
  menuOpen: boolean
  nickname: string
  onMenuClose: () => void
  onMenuToggle: () => void
}) {
  const userId = useCurrentUserId()
  const [profile, setProfile] = useState<MyProfile | null>(null)

  useEffect(() => {
    // 🔴 신호가 연달아 오면 응답이 보낸 순서대로 오지 않아 **오래된 값이 새 값을 덮을 수
    // 있다.** 새 조회를 시작할 때 진행 중인 것을 끊는다.
    let inFlight: AbortController | null = null

    const load = () => {
      inFlight?.abort()

      const controller = new AbortController()
      inFlight = controller

      void authAdapter
        .getMyProfile(userId, controller.signal)
        .then((value) => {
          if (controller.signal.aborted) return
          setProfile(value)
        })
        .catch(() => {
          // 아래 주석 참고 — 잔액 줄만 비운다. 끊긴 요청도 여기로 온다.
        })
    }

    load()
    const offBalanceChanged = onBalanceChanged(load)
    const offProfileImageChanged = onProfileImageChanged(load)

    return () => {
      offBalanceChanged()
      offProfileImageChanged()
      inFlight?.abort()
    }
  }, [userId])

  return (
    <>
      <HeaderMenu
        items={MY_MENU_ITEMS}
        onClose={onMenuClose}
        onToggle={onMenuToggle}
        open={menuOpen}
        triggerClassName={USER_TRIGGER}
      >
        <HeaderAvatar cid={profile?.profileImageCid ?? null} key={profile?.profileImageCid ?? ''} />
        <span className="break-all">{nickname}님</span>
      </HeaderMenu>
      <HeaderAssets profile={profile} />
    </>
  )
}

/** 드롭다운 패널 안의 항목. 헤더 링크와 같은 색 규칙을 쓴다 (`NAV_LINK` 근거 주석). */
const MENU_ITEM =
  'block rounded-md px-3 py-2 text-body-sm font-medium text-n-100 outline-none hover:bg-navy hover:text-lime focus-visible:ring-3 focus-visible:ring-lime focus-visible:ring-inset'

/** 닉네임 메뉴의 여는 버튼. 아바타와 닉네임이 **한 덩어리**로 읽혀야 해서 `gap-2` 다. */
const USER_TRIGGER =
  'flex min-w-0 items-center gap-2 rounded-md text-body-sm text-n-200 outline-none hover:text-lime focus-visible:ring-3 focus-visible:ring-lime focus-visible:ring-offset-2 focus-visible:ring-offset-navy-d2'

/**
 * 닉네임 아래 항목. `내 정보` 가 먼저다 — 나머지 둘은 "무엇을 했나" 이고 이것은 "나는
 * 누구인가" 라, 계정 메뉴에서 먼저 찾는 자리다.
 */
const MY_MENU_ITEMS = [
  { label: '내 정보', to: ROUTE_PATHS.me },
  { label: '내 베팅', to: ROUTE_PATHS.myBets },
  { label: '내 응모', to: ROUTE_PATHS.myRaffles },
]

/**
 * 관리 메뉴 항목 (S15P21A503-887).
 *
 * `예측 관리` 였던 것이 `베팅 관리` 다. 서비스의 다른 모든 자리가 "베팅" 인데 관리 메뉴만
 * "예측" 이라 같은 것을 두 이름으로 부르고 있었다.
 */
const ADMIN_MENU_ITEMS = [
  { label: '베팅 관리', to: ROUTE_PATHS.adminEvents },
  { label: '응모 관리', to: ROUTE_PATHS.adminRaffles },
]

/**
 * 헤더 드롭다운 (S15P21A503-887).
 *
 * ## 왜 묶었나
 *
 * `내 베팅`·`내 응모`·`내 정보` 와 관리자용 `예측 관리`·`응모 관리` 가 헤더에 그대로
 * 늘어서 있어, 확장 프로그램(MetaMask)을 띄워 폭이 줄면 **헤더가 두 줄**이 됐다 (관리자
 * 기준 항목 12개). `-661` 이 `flex-wrap` 으로 막은 것은 글자가 세로로 쥐어짜이는 것까지였고,
 * 줄바꿈 자체는 남아 있었다.
 *
 * 묶인 것끼리 성격도 같다 — 앞의 셋은 *"내가 한 것"*, 뒤의 둘은 *"운영"* 이다.
 *
 * ## 🔴 hover 가 아니라 클릭으로 연다
 *
 * hover 전용 메뉴는 **터치 기기에서 열리지 않는다.** 참고한 레퍼런스가 hover 였지만 그대로
 * 가져오지 않았다.
 *
 * ## 초점을 가두지 않는다
 *
 * 이건 대화상자가 아니라 메뉴다. Tab 으로 빠져나가면 그대로 닫는다 — 가두면 키보드 사용자가
 * 헤더에서 못 빠져나온다. 대신 `Esc` 에는 **초점을 버튼으로 되돌린다**(그러지 않으면 초점이
 * 사라진 요소에 남아 문서 처음으로 튄다).
 *
 * ## 🔴 열림 상태를 자기가 들지 않는다
 *
 * 헤더에 드롭다운이 둘(내 메뉴·관리)이고 **동시에 열리면 안 된다.** 처음에는 각자 상태를
 * 들고 "다른 쪽을 여는 클릭은 나에게 바깥 클릭이니 아래 `pointerdown` 이 닫는다" 고 봤는데,
 * **틀렸다** — 키보드(Enter/Space)로 여는 경로에는 `pointerdown` 이 없어서 실제로 둘 다
 * 열렸다(검증에서 잡혔다). 그래서 "어느 것이 열렸는가" 는 `AppHeader` 가 하나로 들고,
 * 이 컴포넌트는 받아서 그리기만 한다.
 *
 * @param align 패널을 버튼의 어느 쪽에 맞출지. 주 메뉴(왼쪽)는 `left`, 오른쪽 묶음은 `right`
 */
function HeaderMenu({
  align = 'right',
  children,
  items,
  onClose,
  onToggle,
  open,
  triggerClassName,
}: {
  align?: 'left' | 'right'
  children: ReactNode
  items: { label: string; to: string }[]
  onClose: () => void
  onToggle: () => void
  open: boolean
  triggerClassName: string
}) {
  const rootRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return

    /*
      바깥을 누르면 닫는다. **`click` 이 아니라 `pointerdown`** 이다 — 누른 자리에서 손을
      떼기 전에 닫혀야, 메뉴 뒤에 있던 것을 누르려다 메뉴가 그 클릭을 먹는 일이 없다.
    */
    const onPointerDown = (event: PointerEvent) => {
      if (rootRef.current?.contains(event.target as Node) === true) return
      onClose()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      onClose()
      buttonRef.current?.focus()
    }

    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [onClose, open])

  return (
    /*
      `relative` 는 패널을 버튼 아래에 고정하기 위한 것이다. 흐름에 두면 패널이 열릴 때
      헤더가 그만큼 높아져 모든 화면이 내려간다.

      🔴 **`onBlur` 로 닫지 않는다.** 그러면 패널 안 항목으로 초점이 옮겨 가는 순간에도
      닫혀서 키보드로는 아무것도 고를 수 없다. 바깥 클릭과 `Esc` 로 충분하다.
    */
    <div className="relative" ref={rootRef}>
      <button
        aria-expanded={open}
        aria-haspopup="menu"
        className={triggerClassName}
        onClick={onToggle}
        ref={buttonRef}
        type="button"
      >
        {children}
        {/*
          누를 수 있다는 유일한 신호다. 닉네임은 전에도 지금도 그냥 글자처럼 보이고, 관리는
          옆 링크들과 똑같이 생겼다 — 이 표시가 없으면 **메뉴가 있다는 것을 알 방법이 없다.**

          열리면 뒤집는다. `aria-hidden` 이라 낭독기에는 안 읽히고, 상태는 `aria-expanded`
          가 나른다 — 같은 사실을 두 번 말하지 않는다.
        */}
        <span aria-hidden="true" className={open ? 'rotate-180' : undefined}>
          ▾
        </span>
      </button>

      {open && (
        <div
          className={`absolute top-full z-20 mt-2 w-36 rounded-lg border border-n-400 bg-navy-d1 p-1 shadow-raised ${align === 'left' ? 'left-0' : 'right-0'}`}
          role="menu"
        >
          {items.map((item) => (
            <Link
              className={MENU_ITEM}
              key={item.to}
              onClick={onClose}
              role="menuitem"
              to={item.to}
            >
              {item.label}
            </Link>
          ))}
        </div>
      )}
    </div>
  )
}

/*
  헤더는 **잉크색 면**이다 (S15P21A503-397). 랜딩 히어로의 무대가 `navy-d2` 라, 그 위에
  흰 띠가 얹히면 화면이 위아래로 잘려 보인다. 어두운 헤더는 무대와 이어져 한 면으로 읽힌다.

  🔴 **어두운 면에서는 대비 기준이 뒤집힌다.** 흰 바탕용 값을 그대로 두면 안 보인다.

  | | 흰 바탕(이전) | 잉크 면(지금) |
  |---|---|---|
  | 링크 | `navy-l1` | `n-100` — `navy-l1` 은 잉크 위에서 거의 안 보인다 |
  | hover | `navy` | `lime` — 이 면에서 라임은 대비가 가장 높다 |
  | 포커스 링 | `navy` | `lime` — navy 링은 navy 면 위에서 사라진다 |
  | 링 오프셋 | 기본(흰색) | `navy-d2` — 기본 흰 오프셋이면 링 둘레에 흰 테가 생긴다 |

  ⚠️ **전역이다.** 헤더는 모든 화면에 있으므로 `/events`·`/account`·`/admin/*` 의 헤더도 함께
  바뀐다 (2026-09-11 사용자 확인).
*/

/**
 * 아직 카드가 없는 사람에게 띄우는 권유 말풍선 (S15P21A503-768).
 *
 * 🔴 **자리를 차지하지 않는다.** `absolute` 로 링크 오른쪽에 **얹는다** — 흐름에 넣으면
 * 메뉴 묶음이 밀려 `베팅하기`·`이벤트 응모` 위치가 사람마다 달라진다. 클릭은
 * `pointer-events-none` 으로 통과시킨다.
 *
 * ## `xl:`(1280) 아래에서는 그리지 않는다
 *
 * 실측으로 **1211px 아래에서 오른쪽 묶음(내 베팅·내 정보·자산 칩)을 덮는다.** 그런데
 * design-system §Breakpoint 가 *"1280px 이상 지원, 그 아래는 가로 스크롤(비지원)"* 이라고
 * 이미 정해 두었다 — `xl` 은 **새 breakpoint 가 아니라 문서화된 지원 하한과 같은 값**이다.
 * (`fe/AGENTS.md` 가 breakpoint 접두사를 새로 쓰지 말라는 것은 레이아웃이 폭에 따라 변할
 * 이유가 없어서인데, 여기는 겹침이라는 구체적 이유가 있다.)
 *
 * **모를 때는 그리지 않는다.** `useHasCard` 가 `null`(조회 전·실패)을 `false` 로 뭉개지
 * 않아서, 이미 발행한 사람에게 말풍선이 깜빡이지 않는다.
 *
 * 라임을 쓰지 않는다 — 헤더에 이미 자산 칩이 라임이고, 한 면에 신호가 둘이면 둘 다 신호가
 * 아니게 된다 (design-system §6). 잉크 면 위의 흰 말풍선이 대비도 가장 높다.
 */
function NftCardNudge() {
  const userId = useCurrentUserId()
  const hasCard = useHasCard(userId)

  if (hasCard !== false) return null

  return (
    <span
      aria-hidden="true"
      className="pointer-events-none absolute top-1/2 left-full ml-3 hidden -translate-y-1/2 items-center xl:flex"
    >
      {/*
        꼬리. **회전한 정사각형이 아니라 진짜 삼각형이다.** 알약이 `rounded-full` 이라
        마름모를 겹치면 **위아래 모서리가 곡면 밖으로 삐져나와** 깨물린 것처럼 보인다.
        테두리로 만든 삼각형은 오른쪽이 평평해서 알약에 그대로 붙는다.
      */}
      <span className="size-0 -mr-px border-y-6 border-r-7 border-y-transparent border-r-n-0" />
      <span className="rounded-full bg-n-0 px-3 py-1 text-body-sm font-medium whitespace-nowrap text-navy">
        나만의 NFT 카드를 만들면 프로필 사진이 돼요!
      </span>
    </span>
  )
}

/** 헤더 링크의 공통 모양. 같은 문자열을 여섯 곳에 늘어놓지 않는다. */
const NAV_LINK =
  'text-body-sm font-medium text-n-100 outline-none hover:text-lime focus-visible:ring-3 focus-visible:ring-lime focus-visible:ring-offset-2 focus-visible:ring-offset-navy-d2'

/**
 * 관리 메뉴를 여는 버튼 (S15P21A503-887).
 *
 * **옆 주 메뉴 링크와 같아 보여야** 하므로 `NAV_LINK` 를 그대로 쓰고 캐럿 자리만 더한다 —
 * 이 줄에서 혼자 버튼처럼 생기면 `관리` 만 다른 종류로 읽힌다.
 *
 * ⚠️ `NAV_LINK` 아래에 둔다. `const` 는 끌어올려지지 않아 위에 두면 **`tsc` 가 막는다**.
 */
const ADMIN_TRIGGER = `flex items-center gap-1 ${NAV_LINK}`

export default function AppHeader() {
  const { status, user, logOut } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()

  // 홈으로 이동하는 중인지. 렌더에 쓰지 않으므로 state 가 아니라 ref 다.
  const leavingRef = useRef(false)

  /*
    🔴 **어느 드롭다운이 열렸는지를 헤더가 하나로 들고 있다** (S15P21A503-887).

    메뉴가 둘(내 메뉴·관리)인데 **동시에 열리면 안 된다.** 각자 상태를 들고 "다른 쪽을 여는
    클릭은 나에게 바깥 클릭" 이라는 데 기대려 했으나, **키보드(Enter/Space)로 여는 경로에는
    `pointerdown` 이 없어** 실제로 둘 다 열렸다. 하나로 들면 그 경로가 없어진다.

    **경로를 함께 담는다.** 메뉴를 연 채 이동하거나 **뒤로가기**를 눌러도 새 화면 위에 메뉴가
    남으면 안 되는데, 이것을 effect 로 닫으면(`useEffect(() => setOpen(null), [pathname])`)
    렌더가 한 번 더 도는 패턴이라 oxlint 의 `react(set-state-in-effect)` 에 걸린다. 경로를
    같이 담아 두면 **렌더 중 비교 한 줄**로 끝난다.

    ⚠️ 같은 경로의 항목을 다시 누르는 경우는 경로가 그대로라 이걸로 안 닫힌다 — 그 자리는
    항목의 `onClick`(`closeMenu`)이 맡는다.
  */
  const [openedMenu, setOpenedMenu] = useState<{ id: string; path: string } | null>(null)
  const openMenuId = openedMenu?.path === location.pathname ? openedMenu.id : null
  const closeMenu = () => setOpenedMenu(null)
  const toggleMenu = (id: string) => {
    setOpenedMenu(openMenuId === id ? null : { id, path: location.pathname })
  }

  /**
   * 홈에 도착한 뒤에 세션을 지운다.
   *
   * 보호된 화면(/admin/*)에 선 채로 세션을 지우면 AdminRouteGuard 가 anonymous 를 보고
   * /login 으로 튕겨 낸다. 로그아웃했더니 로그인 화면이 뜨는 흐름이 된다.
   *
   * 헤더에서 먼저 navigate 하고 곧바로 세션을 지우는 방법을 시도했으나, 라우터 상태가
   * 커밋되기 전에 세션이 지워져 가드의 replace 가 이동을 덮었다. flushSync 로도 잡히지
   * 않았다 — 라우터의 상태 갱신이 그 안에서 커밋되지 않는다.
   *
   * 그래서 순서 경쟁을 포기하고 **도착을 확인한 뒤** 지운다. 홈에는 가드가 없다.
   */
  useEffect(() => {
    if (!leavingRef.current || location.pathname !== ROUTE_PATHS.home) return

    leavingRef.current = false
    // logOut 은 던지지 않는다. 서버 호출이 실패해도 로컬 토큰과 상태는 지워진다
    // (S15P21A503-127). 그래서 오류 표시가 필요 없다.
    void logOut()
  }, [location.pathname, logOut])

  const handleLogOut = () => {
    if (leavingRef.current) return

    // 이미 홈이면 이동이 없어 위 effect 가 다시 돌지 않는다. 여기서 바로 지운다.
    if (location.pathname === ROUTE_PATHS.home) {
      void logOut()
      return
    }

    leavingRef.current = true
    void navigate(ROUTE_PATHS.home)
  }

  return (
    /*
      헤더는 카드가 아니라 캔버스 위에 얹힌 띠라 그림자를 주지 않는다.
      구분선도 없앴다 — 잉크 면과 캔버스의 밝기 차가 이미 경계다.

      **스크롤해도 위에 붙어 있는다.** 랜딩 히어로가 680vh 라 한번 내려가기 시작하면
      돌아올 길이 없었다.

      🔴 `z-(--z-sticky)` 가 필요하다. 히어로 무대(`.pb-stage`)도 `position: sticky; top: 0`
      이라 같은 자리를 다툰다. z-index 가 둘 다 `auto` 면 **문서 순서상 나중인 무대가
      헤더를 덮어** 헤더가 통째로 사라진다. 숫자를 직접 쓰지 않는다 (design-system §5).
    */
    <header className="sticky top-0 z-(--z-sticky) bg-navy-d2">
      {/*
        **콘텐츠 컨테이너(1200)에 맞추지 않는다.** 헤더는 화면 폭을 그대로 쓰고 좌우
        `px-8` 만 둔다 — 잉크 띠가 화면 끝까지 이어져야 아래 히어로 무대와 한 면으로 읽힌다.
        본문 왼쪽 끝과 로고를 맞추던 이전 규칙은 이 결정으로 대체됐다.
      */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-8 py-3">
        {/*
          **로고와 메뉴를 한 줄에 늘어놓지 않는다.** 셋을 같은 `gap` 으로 두면 로고가
          메뉴의 첫 항목처럼 읽힌다. 로고는 바깥 `gap-8`(32px) 로 떼고, 메뉴끼리는
          안쪽 `gap-6`(24px) 으로 묶어 **브랜드 / 메뉴 두 덩어리**로 보이게 한다.
        */}
        <div className="flex flex-wrap items-center gap-8">
          {/*
            브랜드는 PlayBall 로고다. 서비스 이름은 코드 곳곳에 이미 그 이름으로 있다
            (`/account` 의 "나의 PlayBall 지갑").

            **잉크 면 전용으로 색을 옮긴 파일을 쓴다** (`playball-on-dark.svg`).
            원본은 흰 바탕용이라 P 몸통과 글자가 `navy` 여서 여기서는 보이지 않는다.

            **네이비와 라임을 맞바꿨다** — 몸통·글자가 `lime`, 스피드라인이 `navy` 다.
            몸통이 유색이라 흰 야구공이 명도 차로 그대로 살아, 원본의 구조가 유지된다.

            글자 속 구멍(`a`·`b` 안쪽)만 배경색으로 바꾼다. 그냥 두면 라임 글자에 흰 구멍이
            박혀 글자가 지저분해진다.

            ⚠️ **스피드라인(`navy`)은 이 배경(`navy-d2`)에서 거의 보이지 않는다.** 명도 차가
            작아 은은한 결로만 남는다. 또렷하게 하려면 `navy-l1`·`navy-l2` 로 밝혀야 한다.

            `alt` 가 이름을 대신하므로 곁에 텍스트를 두지 않는다.
          */}
          <Link
            className="outline-none focus-visible:ring-3 focus-visible:ring-lime focus-visible:ring-offset-2 focus-visible:ring-offset-navy-d2"
            to={ROUTE_PATHS.home}
          >
            <img alt="PlayBall" className="block h-7 w-auto" src="/logo/playball-on-dark.svg" />
          </Link>

          {/*
            메뉴 묶음. 로고와 떨어져 자기들끼리 한 덩어리가 된다.

            **`이벤트` 를 홀로 쓰지 않는다.** 그 말만 두면 베팅과 응모 둘을 가리켜 어느
            쪽인지 알 수 없다 (S15P21A503-396). 앞에 대상을 붙이면 갈린다.

            응모 화면은 아직 없고 자리표시로 이어진다. 링크를 먼저 올려 두는 것은, 없으면
            2.x 작업자가 자기 화면으로 가는 길을 새로 만들어야 하기 때문이다.

            메뉴 이름을 다듬었다 (S15P21A503-532). `응모 이벤트 참여`(9자)는 `베팅하기`(4자)
            옆에서 혼자 길어 **왼쪽은 스캔되는데 오른쪽은 읽어야 했다.** `이벤트 응모`(6자)로
            줄인다 — `응모하기`(4자)면 길이까지 맞지만 **무엇에 응모하는지가 사라진다.**
            베팅과 달리 응모는 이 서비스에서 처음 보는 개념이라 대상을 남겼다.
          */}
          <nav className="flex flex-wrap items-center gap-6">
            <Link className={NAV_LINK} to={ROUTE_PATHS.events}>
              베팅하기
            </Link>
            <Link className={NAV_LINK} to={ROUTE_PATHS.raffles}>
              이벤트 응모
            </Link>
            {/*
              랭킹 (S15P21A503-797).

              🔴 **`NFT 카드` 앞에 둔다.** 뒤에 두면 `NftCardNudge` 말풍선에 가린다 — 그
              말풍선은 링크 오른쪽으로 320px 을 덮고 `pointer-events-none` 이라 **눌리기는
              하지만 보이지 않는 메뉴**가 된다. 아래 주석이 관리자 메뉴를 두고 이미 겪은
              문제이고, 랭킹은 비로그인에게도 보이므로 그 조건으로는 피할 수 없다.

              자리로도 맞는다 — 베팅·응모와 같은 **둘러보는** 목적지이고, `NFT 카드` 는
              그 아래 주석대로 **하러 가는** 행동이다.
            */}
            <Link className={NAV_LINK} to={ROUTE_PATHS.rankings}>
              랭킹
            </Link>
            {/*
              NFT 카드 (S15P21A503-766 · 목적지를 -768 이 `/card` 로 옮겼다).
              **주 메뉴에 둔다** — 로그인 묶음(내 베팅·내 정보)은 "이미 한 일을 돌아보는"
              자리이고, 이것은 베팅·응모와 같은 **하러 가는** 행동이다.

              ⚠️ 이 경로는 `AuthRouteGuard` 아래라 비로그인이 누르면 로그인 화면으로 간다.
              감추지 않는 것은 `베팅하기` 와 같은 판단이다 — 목록은 누구나 보지만 실제 행동은
              로그인이 필요하고, 메뉴에서 감추면 그런 기능이 있다는 것 자체를 알 수 없다.

              ⚠️ 옆 둘(4·6자)보다 길다. `S15P21A503-532` 가 `응모 이벤트 참여`(9자)를 줄인
              이유가 이 자리의 스캔성인데, `발행`·`민팅` 은 이 서비스에서 처음 보는 말이라
              **무엇을 하는 메뉴인지가 먼저**라고 보고 담당자가 이 이름으로 정했다.

              아직 카드가 없는 사람에게는 오른쪽에 권유 말풍선을 띄운다 (`NftCardNudge`).
            */}
            <span className="relative">
              <Link className={NAV_LINK} to={ROUTE_PATHS.card}>
                NFT 카드
              </Link>
              {/*
                🔴 **관리자에게는 띄우지 않는다.** 말풍선이 링크 오른쪽으로 320px 을 덮는데,
                관리자 메뉴가 붙으면 `예측 관리`(642~694px)가 그 아래로 완전히 들어간다
                (1440px 실측). `pointer-events-none` 이라 눌리기는 하지만 **보이지 않는
                메뉴**가 된다.

                폭을 줄이는 대신 조건을 건 것은, 이것이 **사용자 권유**이기 때문이다 —
                운영 중인 관리자에게 관리 메뉴를 가려 가며 권할 이유가 없다.
              */}
              {status === 'authenticated' && user?.role !== 'ADMIN' ? <NftCardNudge /> : null}
            </span>

            {/*
              관리 진입은 관리자에게만 보인다. 전에는 홈 카드에 있어 모두에게 보였고,
              정작 관리자는 헤더에서 갈 길이 없었다.

              **`생성` 이 아니라 `관리` 를 가리킨다.** 관리자는 확정·취소·반영 대기 확인에
              시간을 쓰고 생성은 가끔이다. 생성 진입은 관리 화면 안에 이미 있다.
            */}
            {/*
              `예측 관리`·`응모 관리` 두 링크였다. **`관리` 하나로 묶었다**
              (S15P21A503-887) — 닉네임 메뉴와 같은 이유이고 같은 조각(`HeaderMenu`)을 쓴다.

              🔴 **패널을 왼쪽에 맞춘다**(`align="left"`). 주 메뉴는 왼쪽부터 쌓이므로
              오른쪽 정렬하면 패널이 버튼 왼편으로 밀려 앞 항목(`NFT 카드`) 아래로 들어간다.
            */}
            {user?.role === 'ADMIN' ? (
              <HeaderMenu
                align="left"
                items={ADMIN_MENU_ITEMS}
                onClose={closeMenu}
                onToggle={() => toggleMenu('admin')}
                open={openMenuId === 'admin'}
                triggerClassName={ADMIN_TRIGGER}
              >
                관리
              </HeaderMenu>
            ) : null}
          </nav>
        </div>

        {/*
          loading 에는 아무것도 그리지 않는다. 세션 복원 중에 "로그인" 을 보여주면
          로그인한 사용자가 새로고침할 때마다 헤더가 "로그인" → "닉네임님" 으로 깜빡인다.
        */}
        {/*
          가입 진입점을 헤더로 올린다 (S15P21A503-394). 전에는 **홈 카드 하나뿐**이라
          로그인 화면 아래 링크를 보지 못한 사람은 홈으로 돌아가야 했다. 홈은 랜딩 화면으로
          다시 짜기로 해 카드를 없앴으므로, 그 진입점이 사라지기도 했다.

          로그인 오른쪽에 둔다 — 이미 계정이 있는 사람이 훨씬 많아 그쪽이 먼저다.
        */}
        {status === 'anonymous' ? (
          <div className="flex items-center gap-3">
            <Link className={NAV_LINK} to={ROUTE_PATHS.login}>
              로그인
            </Link>
            <Link className={NAV_LINK} to={ROUTE_PATHS.signup}>
              회원가입
            </Link>
          </div>
        ) : null}

        {status === 'authenticated' && user !== null ? (
          /*
            🔴 **`flex-wrap` 이 필요하다** (S15P21A503-661). 이 묶음은 줄바꿈 없이 `flex` 라,
            폭이 모자라면 항목들이 **글자 하나씩 세로로 쥐어짜였다** — 390px 에서 `내 베팅` 이
            세 줄이 되고 헤더가 166px 로 부풀었다. 자산 칩이 들어오며 200px 을 더 쓰는 바람에
            드러났지만, 원인은 그 전부터 있던 것이다.
          */
          <div className="relative flex flex-wrap items-center justify-end gap-3">
            {/*
              내 베팅(`-335`)·내 응모(`-857`)·내 정보(`-130`) 세 링크가 여기 나란히 있었다.
              **닉네임 아래 드롭다운으로 들어갔다** (S15P21A503-887) — 셋을 늘어놓으니 확장
              프로그램을 띄운 폭에서 헤더가 두 줄이 됐다. 이유는 `HeaderMenu` 주석에 있다.

              ⚠️ `HeaderUser` 는 닉네임 메뉴와 **자산 칩까지** 그린다. 그래서 알림 벨은 이
              뒤에 와야 칩 오른쪽에 선다.
            */}
            <HeaderUser
              menuOpen={openMenuId === 'user'}
              nickname={user.nickname}
              onMenuClose={closeMenu}
              onMenuToggle={() => toggleMenu('user')}
            />
            {/*
              알림 벨 (S15P21A503-880). **자산 칩과 로그아웃 사이**다 (사용자 지정).

              처음에는 닉네임 왼쪽에 뒀었다 — *"오른쪽 끝은 로그아웃이니 그 옆에 두면 나가기와
              알림이 한 덩어리로 읽힌다"* 는 이유였는데, 실제 화면을 보고 이 자리로 정했다.

              🔴 **이 묶음의 `relative` 가 알림 패널의 기준점이다.** 벨에 기준을 두면 320px
              패널이 벨의 오른쪽 끝에 맞춰져 로그아웃 버튼 폭만큼 왼쪽으로 어긋난다. 기준을
              여기로 올리면 패널이 헤더 오른쪽 여백에 붙는다. 레이아웃은 바뀌지 않는다
              (`relative` 만 더했다).

              🔴 **열림 상태를 위의 `openedMenu` 에 합류시킨다.** 드롭다운이 셋이 됐는데
              동시에 열리면 안 된다 — 각자 들면 `-887` 이 잡은 버그(키보드로 여는 경로에는
              `pointerdown` 이 없어 둘이 같이 열림)가 되살아난다.
            */}
            <NotificationBell
              onClose={closeMenu}
              onToggle={() => toggleMenu(NOTIFICATIONS_MENU_ID)}
              open={openMenuId === NOTIFICATIONS_MENU_ID}
            />
            {/*
              로그아웃. **덜 강조한다** (S15P21A503-887, 사용자 레퍼런스). 이 자리에서 가장
              자주 쓰는 것이 아닌데 흰 글자 + 각진 버튼이라 제일 세게 읽혔다.

              | | 전 | 후 |
              |---|---|---|
              | 모양 | `rounded-md` | `rounded-full` |
              | 글자 | `text-n-0` | `text-n-300` |
              | 여백 | `px-3 py-2` | `px-3 py-1.5` |

              🔴 **글자를 `n-400` 으로 더 낮추지 않는다.** 잉크 면(`navy-d2`) 위에서 `n-300`
              은 6.47:1 로 본문 기준(4.5)을 넘지만 `n-400` 은 **3.18:1** 이라 미달이다.

              테두리는 `n-300` 그대로다 — 테두리가 유일한 식별 수단이라 3:1 이 필요하고
              (design-system §6), 낮추면 그 근거가 깨진다.

              아이콘을 더한다. 글자를 낮춘 만큼 **"누르는 것" 이라는 신호는 오히려 늘린다.**
            */}
            <button
              className="flex shrink-0 items-center gap-1.5 rounded-full border border-n-300 px-3 py-1.5 text-body-sm font-medium text-n-300 outline-none hover:bg-navy-d1 hover:text-n-0 focus-visible:ring-3 focus-visible:ring-lime focus-visible:ring-offset-2 focus-visible:ring-offset-navy-d2"
              onClick={handleLogOut}
              type="button"
            >
              로그아웃
              {/* 나가기 표시. 글자가 뜻을 다 나르므로 낭독기에서는 숨긴다. */}
              <svg
                aria-hidden="true"
                className="size-4"
                fill="none"
                stroke="currentColor"
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth="1.5"
                viewBox="0 0 24 24"
              >
                <path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3" />
                <path d="M10 17l5-5-5-5" />
                <path d="M15 12H3" />
              </svg>
            </button>
          </div>
        ) : null}
      </div>
    </header>
  )
}
