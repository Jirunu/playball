import { useEffect, useState } from 'react'
import { Link } from 'react-router'

import { KBO_TEAMS } from '@app/shared'

import { toErrorView, type ErrorView } from '@/app/api/errorView'
import { ROUTE_PATHS } from '@/app/routePaths'
import { authAdapter } from '@/features/auth/adapters/authAdapter'
import ConnectedWalletCard from '@/features/auth/components/ConnectedWalletCard'
import ProfileFieldRow, { ReadOnlyRow } from '@/features/auth/components/ProfileFieldRow'
import {
  EMAIL_MAX_LENGTH,
  formatPhoneNumber,
  NICKNAME_MAX_LENGTH,
  toSupportedTeam,
} from '@/features/auth/components/signupInformationFields'
import {
  validateEmail,
  validateNickname,
  validatePhone,
} from '@/features/auth/components/signupInformationValidation'
import WalletAddressReveal from '@/features/auth/components/WalletAddressReveal'
import { useCurrentUserId } from '@/features/auth/hooks/useCurrentUserId'
import { formatBalance } from '@/features/auth/lib/formatBalance'
import type { MyBalance, MyProfile, UpdateMyProfileRequest } from '@/features/auth/model/types'
import { WalletHistory } from '@/features/point-charge'

/*
  두 지갑 카드는 **같은 위계를 쓴다** (S15P21A503-394). 제목(`text-h4`) → 주소 펼치기(`mt-2`)
  → 본문(`mt-5`) → 별표 각주(`mt-3`) → 액션 버튼. 두 카드가 나란히 서므로 같은 층의 글자
  크기·굵기·간격이 어긋나면 같은 층으로 읽히지 않는다. **한쪽을 고치면 다른 쪽도 고친다.**

  `@container` 는 주소 패널이 **화면 폭이 아니라 카드 폭**으로 펼치는 방향을 정하게 한다
  (`WalletAddressReveal`).

  `min-w-0` 이 필요하다. 그리드·플렉스 항목의 기본 `min-width: auto` 는 **내용의 최소 폭까지
  칸을 늘린다** — 지갑 주소 한 줄(약 390px)이 들어오면서 375px 화면에서 카드가 443px 로
  불어나 페이지를 가로로 밀어냈다.

  `flex flex-col` 은 두 카드가 그리드에서 같은 높이로 늘어난 뒤 **액션을 바닥에 붙일 수
  있게** 한다.
*/
const CARD =
  '@container flex min-w-0 flex-col rounded-lg border border-n-100 bg-n-0 p-6 shadow-raised'

const ROLE_LABELS: Record<string, string> = {
  USER: '일반 회원',
  ADMIN: '관리자',
}

/**
 * PlayBall 지갑 안의 두 화폐.
 *
 * 탭이 잔액과 내역을 함께 바꾼다 — 포인트 탭이면 포인트 잔액과 포인트 내역, 마일리지 탭이면
 * 마일리지 쪽이다.
 */
const CURRENCIES = ['POINT', 'MILEAGE'] as const
type Currency = (typeof CURRENCIES)[number]

const CURRENCY_LABELS: Record<Currency, string> = {
  POINT: '포인트',
  MILEAGE: '마일리지',
}

const CURRENCY_UNITS: Record<Currency, string> = {
  POINT: 'P',
  MILEAGE: 'M',
}

/** 계정 카드에서 고칠 수 있는 칸. 서버가 받는 네 칸 중 주소를 뺀 것이다 (S15P21A503-730). */
type EditableField = 'nickname' | 'supportedTeam' | 'email' | 'phone'

/** 구단 코드를 사람이 읽는 이름으로. 모르는 코드는 그대로 보여준다 — 숨기면 원인을 못 찾는다. */
function teamName(code: string | null): string | null {
  if (code === null) return null
  return KBO_TEAMS.find((team) => team.code === code)?.name ?? code
}

export default function MyProfilePage() {
  const userId = useCurrentUserId()
  const [profile, setProfile] = useState<MyProfile | null>(null)
  /*
    🔴 **잔액은 별도 자원이다** (S15P21A503-434). 가용 인출액이 `GET /users/{userId}/balance`
    에만 있어서 프로필과 따로 읽는다. 백엔드가 나눈 이유는 폴링이다 — 잔액을 몇 초마다 다시
    읽어도 이메일·전화번호·주소가 따라 나오지 않게 한 것이다.

    둘을 한 번에 기다리지 않는다(`Promise.all` 아님). 먼저 온 것을 먼저 그리면 프로필은
    보이는데 잔액만 늦는 상태가 자연스럽게 표현된다.
  */
  const [balance, setBalance] = useState<MyBalance | null>(null)
  const [error, setError] = useState<ErrorView | null>(null)
  const [reloadCount, setReloadCount] = useState(0)

  /*
    🔴 **한 번에 한 행만 연다** (S15P21A503-730). 여러 칸을 동시에 열면 저장하지 않은 값이
    쌓이고, 다른 칸을 저장하는 순간 그 값들이 조용히 사라진다.
  */
  const [editingField, setEditingField] = useState<EditableField | null>(null)
  const [isSaving, setIsSaving] = useState(false)
  /** 저장 실패 사유. 편집 중인 행에만 보여준다 (완료 기준 4). */
  const [saveError, setSaveError] = useState<string | null>(null)

  const openEditing = (field: EditableField) => {
    setEditingField(field)
    setSaveError(null)
  }

  const closeEditing = () => {
    setEditingField(null)
    setSaveError(null)
  }

  /**
   * 한 칸을 저장한다.
   *
   * 🔴 **낙관적 갱신을 하지 않는다.** 응답이 온 뒤에만 화면 값을 바꾼다 — 실패하면 이전
   * 값이 그대로 남아야 한다(완료 기준 4). 그리고 **다시 조회하지 않는다** — 서버가 조회와
   * 같은 아홉 필드를 돌려주므로(S15P21A503-621) 그 응답이 곧 새 상태다(완료 기준 5).
   */
  const save = async (request: UpdateMyProfileRequest) => {
    if (isSaving) return

    setIsSaving(true)
    setSaveError(null)
    try {
      const updated = await authAdapter.updateMyProfile(userId, request)
      setProfile(updated)
      setEditingField(null)
    } catch (cause: unknown) {
      setSaveError(toErrorView(cause, '저장하지 못했어요.').message)
    } finally {
      setIsSaving(false)
    }
  }

  useEffect(() => {
    const controller = new AbortController()
    void reloadCount

    void authAdapter
      .getMyBalance(userId, controller.signal)
      .then((value) => {
        if (controller.signal.aborted) return
        setBalance(value)
      })
      .catch((cause: unknown) => {
        if (cause instanceof DOMException && cause.name === 'AbortError') return
        setError(toErrorView(cause, '잔액을 불러오지 못했어요.'))
      })

    void authAdapter
      .getMyProfile(userId, controller.signal)
      .then((value) => {
        if (controller.signal.aborted) return
        setProfile(value)
      })
      .catch((cause: unknown) => {
        if (cause instanceof DOMException && cause.name === 'AbortError') return
        setError(toErrorView(cause, '내 정보를 불러오지 못했어요.'))
      })

    return () => controller.abort()
  }, [userId, reloadCount])

  if (error !== null) {
    return (
      <section className="space-y-4" aria-labelledby="my-profile-heading">
        <h1 className="text-h1" id="my-profile-heading">
          내 정보
        </h1>
        <div className="rounded-lg border border-failed bg-failed-bg p-6" role="alert">
          <p className="text-body-sm break-words text-failed">{error.message}</p>
          {/* 서버가 낸 오류에만 붙는다 (S15P21A503-250). */}
          {error.requestId === undefined ? null : (
            <p className="mt-1 text-body-sm break-all text-failed">오류 번호: {error.requestId}</p>
          )}
          <button
            className="mt-3 rounded-md border border-failed bg-n-0 px-3 py-2 text-body-sm font-medium text-failed hover:bg-n-50"
            onClick={() => {
              setError(null)
              setReloadCount((count) => count + 1)
            }}
            type="button"
          >
            다시 시도
          </button>
        </div>
      </section>
    )
  }

  // 둘 중 하나라도 아직 없으면 기다린다. 잔액 없이 카드를 그리면 숫자 자리가 비어 보인다.
  if (profile === null || balance === null) {
    return (
      <section className="space-y-4" aria-labelledby="my-profile-heading">
        <h1 className="text-h1" id="my-profile-heading">
          내 정보
        </h1>
        <p className="py-12 text-center text-body-sm text-n-400">불러오는 중…</p>
      </section>
    )
  }

  return (
    <section className="space-y-6" aria-labelledby="my-profile-heading">
      <h1 className="text-h1" id="my-profile-heading">
        내 정보
      </h1>

      {/*
        화면을 두 축으로 나눈다 (S15P21A503-289).

          나의 PlayBall 지갑    서비스 안에 있는 내 자산. 포인트·마일리지 잔액
          연결된 MetaMask 지갑  지금 이 브라우저가 열어 둔 지갑

        전에는 "지갑" 카드 하나에 둘이 섞여 있어서, 사용자가 "내 자산이 어디 있나" 와
        "지금 뭘 연결했나" 를 구분하지 못했다. 나란히 두어 대비시킨다.

        MetaMask 를 오른쪽에 둔다 — 확장 팝업이 브라우저 오른쪽에서 열리므로, 화면의 카드와
        실제로 열리는 창의 자리가 맞는다. 그러면 코인의 흐름은 오른쪽에서 왼쪽이 된다.
      */}
      {/*
        좁은 화면에서는 한 칸으로 떨어뜨린다 (S15P21A503-394). 브레이크포인트가 없어서
        375px 에서 카드가 각각 158px 이 됐다 — 잔액·버튼·주소가 그 안에서 줄바꿈됐다.
        인출·베팅 화면은 이미 `md:` 를 쓰고 있다.
      */}
      <div className="grid gap-6 md:grid-cols-2">
        <PlayBallWallet balance={balance} profile={profile} />
        {/*
          각주를 이 화면에 맞게 바꾼다 (S15P21A503-394). 기본 문구는 "충전할 코인은 이
          지갑에서 나갑니다" 인데, 내 정보는 충전과 인출 **둘 다의 출발점**이라 절반만
          설명하는 말이 된다. 인출 화면도 같은 이유로 자기 문구를 넘긴다.
        */}
        <ConnectedWalletCard
          boundAddress={profile.walletAddress}
          note="충전한 코인은 이 지갑에서 나가고, 인출한 코인은 이 지갑으로 들어와요."
        />
      </div>

      <div className={CARD}>
        <h2 className="text-h4">내역</h2>
        <p className="mt-1 text-body-sm text-n-400">충전·인출 기록을 조건으로 찾아볼 수 있어요.</p>
        <div className="mt-4">
          {/*
            확정이 뒤늦게 오는 흐름(충전 민팅·인출 소각)에서 표는 스스로 다시 읽는데,
            잔액 카드는 진입 시 한 번만 읽었다. 그래서 *내역은 실패, 잔액은 아직 묶인 값*
            인 화면이 됐다 (S15P21A503-391). 표가 결말을 보면 여기서 잔액을 다시 읽는다.
          */}
          <WalletHistory onSettled={() => setReloadCount((count) => count + 1)} />
        </div>
      </div>

      {/*
        🔴 **행마다 따로 저장한다** (S15P21A503-730). 서버가 부분 수정을 받으므로
        (`PATCH /users/{userId}`) 화면도 한 칸씩 보낸다. 그래야 *"빈 값"* 과 *"바뀐 것 없음"*
        을 화면이 따로 걸러낼 필요가 없다 — 둘 다 서버가 400 으로 막는 요청이다.

        ⚠️ **주소 행은 없다.** 가입에서 주소를 안 받기로 했으므로(S15P21A503-652) 내 정보
        에서도 보여주지 않는다. 서버는 값을 계속 내려주고 타입·파서도 그대로다.
      */}
      <div className={CARD}>
        <h2 className="text-h4">계정</h2>
        <dl className="mt-2">
          <ProfileFieldRow
            error={editingField === 'nickname' ? saveError : null}
            isEditing={editingField === 'nickname'}
            isLocked={editingField !== null}
            isSaving={isSaving}
            label="닉네임"
            maxLength={NICKNAME_MAX_LENGTH}
            onCancel={closeEditing}
            onEdit={() => openEditing('nickname')}
            onSave={(next) => void save({ nickname: next ?? '' })}
            // 가입과 같은 함수다 (S15P21A503-820) — 길이와 금칙어를 함께 본다.
            validate={validateNickname}
            value={profile.nickname}
          />
          {/*
            권한은 서버가 정한다. 수정 경로에 그 필드가 없고, 보내면 400 이다.

            🔴 **관리자에게만 보인다** (S15P21A503-815). 일반 회원에게 `일반 회원` 이라고
            알려주는 것은 정보가 아니다 — 고를 수도, 바꿀 수도 없는 값이라 읽고 할 일이 없다.
            관리자에게는 자기가 관리자라는 사실이 화면 권한과 이어지므로 남긴다.
          */}
          {profile.role === 'ADMIN' ? (
            <ReadOnlyRow label="권한">{ROLE_LABELS[profile.role] ?? profile.role}</ReadOnlyRow>
          ) : null}
          <ProfileFieldRow
            control="select"
            error={editingField === 'supportedTeam' ? saveError : null}
            isEditing={editingField === 'supportedTeam'}
            isLocked={editingField !== null}
            isSaving={isSaving}
            label="응원 구단"
            onCancel={closeEditing}
            onEdit={() => openEditing('supportedTeam')}
            // 🔴 이 칸만 `null` 이 유효하다 — 지움을 뜻한다 (S15P21A503-665).
            onSave={(next) =>
              void save({ supportedTeam: next === null ? null : (toSupportedTeam(next) ?? null) })
            }
            display={teamName(profile.supportedTeam)}
            value={profile.supportedTeam}
          />
          <ProfileFieldRow
            error={editingField === 'email' ? saveError : null}
            isEditing={editingField === 'email'}
            isLocked={editingField !== null}
            isSaving={isSaving}
            label="이메일"
            maxLength={EMAIL_MAX_LENGTH}
            onCancel={closeEditing}
            onEdit={() => openEditing('email')}
            onSave={(next) => void save({ email: next ?? '' })}
            type="email"
            /*
              🔴 **여기에 오래 "형식 검증은 여기 없다" 고 적혀 있었다** (S15P21A503-730 §4-2).
              2026-09-21 에 뒤집었다 — 오타 도메인(`a@x.comcom`)이 가입은 막히는데 내 정보로는
              들어갔고, 그 사실을 저장을 눌러야 알 수 있었다 (S15P21A503-820).
            */
            validate={validateEmail}
            value={profile.email}
          />
          <ProfileFieldRow
            error={editingField === 'phone' ? saveError : null}
            // 가입과 같은 자동 하이픈을 쓴다. 갈라지면 같은 사람 값이 화면마다 달라 보인다.
            format={formatPhoneNumber}
            isEditing={editingField === 'phone'}
            isLocked={editingField !== null}
            isSaving={isSaving}
            label="전화번호"
            maxLength={13}
            onCancel={closeEditing}
            onEdit={() => openEditing('phone')}
            onSave={(next) => void save({ phone: next ?? '' })}
            type="tel"
            /*
              자동 하이픈이 모양을 맞춰 주므로 이 검사가 실제로 잡는 것은 **자릿수가 덜
              채워진 값**이다 (`0101234`). BE 는 `@Length(1, 20)` 로 형식을 안 보므로
              이것은 화면 단독 규칙이다 (S15P21A503-820).
            */
            validate={validatePhone}
            value={profile.phone}
          />
        </dl>
      </div>
    </section>
  )
}

/**
 * 나의 PlayBall 지갑 — 서비스 안에 있는 내 자산.
 *
 * **두 잔액을 한 번에 보여준다.** 탭으로 갈랐더니 한쪽을 보려면 다른 쪽이 사라져서, "지금
 * 얼마씩 갖고 있나" 를 한눈에 볼 수 없었다. 내역은 조건이 많아 아래 카드로 내렸다.
 *
 * 🔴 **두 화폐를 블록으로 가른다** (S15P21A503-394). 전에는 두 잔액을 2열로 놓고 아래에
 * 충전·인출 버튼을 나란히 뒀는데, 그 버튼이 **마일리지 열 아래까지 걸쳐 보여** 마일리지도
 * 충전·인출되는 것처럼 읽혔다. 열이 아니라 블록으로 가르는 것이 그것을 고친다 — 버튼은
 * 포인트 잔액 아래에 있어도 경계선 위, 즉 포인트 블록 안이다.
 */
function PlayBallWallet({ balance, profile }: { balance: MyBalance; profile: MyProfile }) {
  /*
    인출 가용액은 포인트 잔액과 **다를 수 있다** (S15P21A503-418) — 체인에 실재하는 토큰만
    소각할 수 있어서다. 같을 때는 두 번째 숫자를 숨긴다: 없는 구분을 설명하면 "포인트가 왜
    두 개냐" 를 먼저 묻게 된다.

    ⚠️ **실서버에서는 지금 이 조건이 서지 않는다** — `GET /users/{userId}` 에 인출 가용액이
    없어 파서가 `pointBalance` 로 채우기 때문이다(두 값이 늘 같아진다). 실제 값은 BE 가
    `GET /users/{userId}/balance` 의 `availableForWithdraw` 로 이미 내주고 있고, 그 주소로
    옮기는 것은 별도 티켓이다. 목업은 두 값을 따로 씨앗에 두어 이 화면을 검증한다.
  */
  const showWithdrawable = balance.availableForWithdraw !== balance.availableForBet

  return (
    <div className={CARD}>
      <h2 className="text-h4">나의 PlayBall 지갑</h2>

      {/*
        주소는 제목 바로 아래 접어 둔다. 42자리 hex 를 늘 펼쳐 두면 카드에서 가장 큰
        덩어리가 되는데, 실제로 읽는 일은 지갑을 대조할 때 한 번이다.
      */}
      <WalletAddressReveal address={profile.walletAddress} label="지갑 주소 보기" />

      {/* 화폐마다 한 블록. 경계선이 "여기까지가 포인트" 를 말한다. */}
      <dl className="mt-5 divide-y divide-n-100">
        <div className="pb-5">
          <dt className="text-body-sm text-n-400">{CURRENCY_LABELS.POINT}</dt>
          <dd className="mt-1">
            {/* 자릿수가 세로로 맞도록 tabular-nums 를 쓴다 (design-system.md §7-15). */}
            <span className="text-metric-md tabular-nums">
              {formatBalance(balance.availableForBet)}
            </span>{' '}
            {CURRENCY_UNITS.POINT}
            {showWithdrawable ? (
              /*
                두 숫자를 한 줄에 두고 뒤에 이름을 붙인다. 숫자 크기는 같게 두고 색만 회색으로
                내린다 — 작게 쓰면 "덜 중요한 값" 으로 읽히는데 인출할 때는 이쪽이 기준이다.
                n-300 은 이 글자 크기에서 대비 3:1 을 못 넘어 n-400 을 쓴다 (design-system.md §6).
              */
              <span className="whitespace-nowrap text-n-400">
                {' / '}
                <span className="text-metric-md tabular-nums">
                  {formatBalance(balance.availableForWithdraw)}
                </span>{' '}
                {CURRENCY_UNITS.POINT} <span className="text-body-sm">(인출 가능 포인트)</span>
              </span>
            ) : null}
          </dd>

          {/*
            충전·인출은 포인트만이다. 마일리지는 베팅 보상으로 적립되어 응모에 쓰는
            화폐라 직접 충전하거나 인출하는 경로가 없다. 잔액 아래에 두어도 경계선 위,
            즉 포인트 블록 안이라 마일리지 몫으로 읽히지 않는다.

            인출 진입점은 여기 하나다. 첫 화면에는 두지 않았다 — 잔액을 보고 결정하는
            일이라 내 정보에서 들어가는 것이 자연스럽다.
          */}
          <div className="mt-4 flex flex-wrap gap-2">
            <Link
              className="inline-block rounded-md bg-lime px-4 py-3 font-medium text-navy outline-none hover:bg-lime-d1 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2"
              to={ROUTE_PATHS.charge}
            >
              충전하기
            </Link>
            <Link
              className="inline-block rounded-md border border-navy px-4 py-3 font-medium text-navy outline-none hover:bg-n-50 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2"
              to={ROUTE_PATHS.withdraw}
            >
              인출하기
            </Link>
          </div>

          {/*
            이름은 숫자 옆에 붙였으니 각주는 남는 몫이 어디 갔는지만 말한다.

            🔴 **"처리 중인 건으로 묶여 있습니다" 를 뺐다** (S15P21A503-394, BE 코드로 확인).
            접수된 인출은 `hardReserved` 를 늘리는데 그 칸은 **두 파생값에서 함께 빠진다**
            (`availableForBet` · `availableForWithdraw` 모두 `hard − hardReserved`).
            즉 처리 중인 건은 이미 양쪽에 반영되어 있어 **차이의 원인이 아니다.**

            차이는 정확히 `softBalance − softReserved` 다 — 결제는 끝났지만 민팅이 확정되지
            않은 충전(선지급 S15P21A503-356). 그래서 "블록체인 반영을 기다리고 있습니다" 하나만
            남는 것이 맞다.
          */}
          {showWithdrawable ? (
            <p className="mt-3 flex gap-1 text-body-sm text-n-400">
              <span aria-hidden="true">*</span>
              <span className="break-words">
                인출 가능 포인트를 뺀 나머지는 블록체인 반영을 기다리고 있어요.
              </span>
            </p>
          ) : null}
        </div>

        <div className="pt-5">
          <dt className="text-body-sm text-n-400">{CURRENCY_LABELS.MILEAGE}</dt>
          <dd>
            <span className="text-metric-md tabular-nums">
              {formatBalance(profile.mileageBalance)}
            </span>{' '}
            {CURRENCY_UNITS.MILEAGE}
          </dd>
        </div>
      </dl>
    </div>
  )
}
