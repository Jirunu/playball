import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'

import { REJECT_REASON_MESSAGES, type BetStatus } from '@app/shared'

import { toErrorView, type ErrorView } from '@/app/api/errorView'
import { formatDateTime } from '@/app/datetime'
import { claimPath, eventDetailPath, ROUTE_PATHS } from '@/app/routePaths'
import { authAdapter, useAuth, useCurrentUserId } from '@/features/auth'
import { betsAdapter } from '@/features/bets/adapters/betsAdapter'
/*
  🔴 **배럴(`@/features/betting-events`)이 아니라 파일을 직접 가리킨다** (S15P21A503-735).

  그 배럴은 `PublicEventDetail` 을 내보내고, 그 컴포넌트는 `features/bets` 를 여섯 군데
  import 한다(그쪽도 같은 이유로 `@/features/bets` 배럴을 피해 파일을 직접 부른다). 여기서
  배럴을 거치면 **`bets ↔ betting-events` 순환**이 된다 — `game-info/lib/teamAccent.ts` 가
  같은 함정을 같은 방법으로 피하고 있다.

  `teamColor.ts` 는 사실상 leaf 다 — `betting-events/model/types` 만 보고 그 파일은
  `@app/shared` 만 본다. 파일 수준 순환은 없다.

  ⚠️ 소비처가 **둘**이 되면 `game-info` 처럼 재수출 파일로 모은다. 지금은 하나다 —
  S15P21A503-844 가 셋을 더 가져오지만 **가져오는 파일은 여전히 이 파일 하나**다.
  `settlementResult` · `optionLabel` · `publicBettingEventsAdapter` 셋 다 `features/bets` 를
  import 하지 않아 파일 수준 순환은 없다.
*/
import { publicBettingEventsAdapter } from '@/features/betting-events/adapters/publicBettingEventsAdapter'
import { teamNameOf } from '@/features/betting-events/lib/optionLabel'
import { settlementResultOf } from '@/features/betting-events/lib/settlementResult'
import { teamColorOf } from '@/features/betting-events/lib/teamColor'
// 수령 상태의 문구·색. 주인은 `features/claims` 다 (위 주석 참고, S15P21A503-736).
import { CLAIM_STATUS_LABELS, CLAIM_STATUS_STYLES } from '@/features/claims'
import { formatPoint } from '@/features/bets/lib/betAmount'
// ClaimStatus 의 정의는 features/claims 에 있고, model/types 가 재수출한다.
import type {
  ClaimStatus,
  MyBet,
  MyBetsPage as MyBetsPageData,
  SettlementType,
} from '@/features/bets/model/types'
import { TxHashLink, txHashNotice } from '@/features/wallet'

const CARD = 'rounded-lg border border-n-100 bg-n-0 p-6 shadow-raised'

/**
 * 참가 내역 카드 한 장 (S15P21A503-734).
 *
 * **베팅 목록 카드(`BettingEventCard`)에 맞춘다** — 같은 둥글기·테두리·흰 면이고
 * `shadow-raised` 를 **쓰지 않는다.** 두 화면의 카드가 나란히 기억되는데 한쪽만 떠 있으면
 * 같은 종류로 안 읽힌다. 안쪽 여백은 `p-6` 보다 좁은 `px-4 py-3` 이다(그 카드와 같은 계열).
 *
 * 🔴 **`hover:border-navy-l2` 는 가져오지 않는다.** 그 카드는 **전체가 링크**라 테두리가
 * 밝아지는 것이 "여기를 누르면 어디로 간다" 는 신호다. 이 카드는 전체가 링크가 아니라 누를
 * 것이 안에 여러 개다 — 테두리를 밝히면 카드 아무 데나 눌러도 될 것처럼 거짓말을 한다.
 *
 * `relative` · `overflow-hidden` 은 모서리 칩(`CORNER_CHIP`)을 위한 것이다. 칩은 카드
 * 모서리에 닿아야 하고, 삐져나온 둥근 부분은 카드가 잘라 낸다.
 */
const BET_CARD = 'relative overflow-hidden rounded-lg border border-n-100 bg-n-0 px-4 py-3'

/**
 * 오른쪽 위 모서리 칩. **수령 상태가 여기 붙는다.**
 *
 * 모양은 `BettingEventCard` 의 `CORNER_BADGE` 와 같다 — 카드와 닿는 모서리(오른쪽 위)는
 * 카드의 둥글기를 따르고 반대쪽(왼쪽 아래)만 크게 둥글린다. 두 화면의 칩이 같은 모양이어야
 * "이 자리는 상태 자리" 라는 것이 한 번만 학습된다.
 *
 * 🔴 **라임을 쓰지 않는다.** 그 카드는 `베팅 중`(지금 할 수 있는 것)에 라임을 칠하는데,
 * 이 화면에서 "지금 할 수 있는 것" 은 **수령 버튼**이다. 칩까지 라임이면 한 카드에 라임 면이
 * 둘이 되어 눈이 어디로 가야 할지 잃는다 — 그 카드의 *규칙*(라임은 하나)을 따르는 것이
 * 그 카드의 *색 배정*을 베끼는 것보다 맞다.
 */
const CORNER_CHIP =
  'absolute right-0 top-0 rounded-tr-lg rounded-bl-full py-2 pl-6 pr-4 text-body-sm font-medium'

const BACK_LINK =
  'rounded-md text-body-sm text-navy-l1 underline outline-none focus-visible:ring-3 focus-visible:ring-navy'

const PAGE_BUTTON =
  'rounded-md border border-n-400 bg-n-0 px-3 py-2 text-body-sm font-medium outline-none hover:bg-n-50 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:border-n-100 disabled:bg-n-50 disabled:text-n-300'

/**
 * 수령으로 들어가는 버튼 (S15P21A503-734).
 *
 * 그전에는 `BACK_LINK` 였다 — 바로 아래 "기록 {tx해시}" 링크와 **글자 크기·색·밑줄까지 같아서**
 * 돈을 받으러 가는 자리와 해시 구경하는 자리가 구분되지 않았다. 이 화면에서 사용자가 할 수
 * 있는 유일한 행동인데 가장 약하게 그려져 있었다.
 *
 * 🔴 **`ClaimPage` 의 `PRIMARY_BUTTON` 을 import 하지 않는다.** `features/claims` 내부 상수이고
 * 배럴에 없다. 값만 같게 맞춰 각자 갖는다 — 여기서 눌러 들어간 화면에서 같은 색 버튼을 한 번
 * 더 누르게 되므로 색이 이어져야 한다.
 */
const CLAIM_PRIMARY_BUTTON =
  'inline-block rounded-md bg-lime px-4 py-3 font-medium text-navy outline-none hover:bg-lime-d1 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2'

/**
 * 할 일이 남지 않은 상태(처리 중 · 완료 · 받을 것 없음)의 진입.
 *
 * **라임을 쓰지 않는다.** 카드 안에 라임 면이 하나여야 그게 행동 자리로 읽힌다 — 보조에까지
 * 칠하면 "지금 받을 수 있는 건" 과 "확인만 하는 건" 의 구분이 사라진다.
 */
const CLAIM_SECONDARY_BUTTON =
  'inline-block rounded-md border border-navy px-4 py-3 font-medium text-navy outline-none hover:bg-n-50 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2'

const PAGE_SIZE = 20

/**
 * 접힌 채로 보여 주는 공 수 (S15P21A503-511). 한 줄에 딱 맞는 만큼이다.
 *
 * 나머지는 아래 화살표를 눌러 편다. **쪽을 넘기지 않는다** — 공은 눈으로 흐름을 보는
 * 그림이라 앞뒤로 끊어 놓으면 한눈에 안 들어온다.
 */
const DOT_PREVIEW_COUNT = 15

/**
 * 공이 한 번에 읽어 오는 기록 수.
 *
 * 공은 **전 기록**을 그린다. 목록이 20건씩 끊어 오는 것과 무관해야 하므로(사용자 결정)
 * 카드가 자기 요청을 따로 내서 한 번에 다 읽는다.
 *
 * ⚠️ **서버 `size` 상한은 확인되지 않았다.** 넘으면 잘린 만큼만 공이 되고 퍼센트는
 * 그대로다 — 숫자와 공이 어긋나 보이므로, 연동 때 상한을 물어 이 값을 맞춰야 한다.
 */
const DOT_FETCH_SIZE = 100

/** 원그래프가 채워지는 시간(ms). 퍼센트 숫자도 같은 값을 쓴다 — 따로 두면 둘이 어긋난다. */
const SWEEP_MS = 900

/** 반지름 25 짜리 원의 둘레. `strokeDasharray` 가 이 길이를 기준으로 조각을 자른다. */
const PIE_CIRCUMFERENCE = 157.08

/**
 * 공 한 개. **맞힘과 빗나감을 색이 아니라 `채움 여부` 로 가른다** (S15P21A503-735).
 *
 * 둘 다 응원 구단 색을 쓰고, 맞힌 것은 그 색으로 **채우고** 빗나간 것은 **테두리만** 남긴다.
 * 빗나간 공까지 구단색으로 두는 것은 사용자 결정이다 — 회색으로 두면 "내 팀 색" 이라는
 * 목적에서 한 군데가 빠진다. 구분은 채움이 맡는다.
 *
 * 색은 **호출부가 인라인 `style` 로 채운다.** 구단색은 디자인 토큰이 아니라 데이터라
 * 유틸리티 클래스로 만들 수 없다 (`teamColor.ts` 의 판단).
 */
const DOT_BASE =
  // 링크는 기본이 inline 이라 size 가 먹지 않는다. block 으로 바꿔야 원이 된다.
  'block size-7 rounded-full border outline-none focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2'
// 실밥 색은 `currentColor` 라 글자색으로 정한다. 채운 공에는 흰 실, 빈 공에는 그 색 그대로.
const DOT_HIT = `${DOT_BASE} text-n-0`
const DOT_MISS = `${DOT_BASE} bg-n-0 hover:bg-n-50`

/**
 * 응원 구단이 없을 때(미선택 · 색표에 없는 팀)의 색. **지금까지의 화면 그대로**다.
 *
 * 맞힘은 네이비 채움, 빗나감은 회색 테두리 + 네이비 실밥. 구단색이 있을 때와 달리 빗나간
 * 공의 테두리가 회색인데, **폴백은 "원래 화면" 이어야** 미선택 회원에게 아무것도 안 바뀐다.
 */
const DOT_HIT_FALLBACK = 'border-navy bg-navy hover:bg-navy-l1'
const DOT_MISS_FALLBACK = 'border-n-400 text-navy'

/**
 * 구단색을 쓸 때의 인라인 `style`.
 *
 * 채운 공은 면과 테두리를 같은 색으로, 빈 공은 테두리와 **실밥(`color`)** 을 그 색으로.
 * `hover:bg-*` 유틸리티는 인라인 `style` 을 못 덮으므로 채운 공의 호버는
 * `hover:brightness-95` 가 맡는다 (`BettingEventCard` 가 같은 문제를 같은 방법으로 풀었다).
 */
function dotStyle(isHit: boolean, accent: string): { [key: string]: string } {
  return isHit
    ? { backgroundColor: accent, borderColor: accent }
    : { borderColor: accent, color: accent }
}

/** 마우스를 올렸을 때만 드러나는 야구공 실밥. 평소에는 민 원이다. */
const DOT_SEAM =
  'size-full opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100 motion-reduce:transition-none'

/**
 * 공 위에 뜨는 경기 이름.
 *
 * `title` 속성을 쓰지 않는다 — 브라우저 기본 툴팁은 1초쯤 머물러야 뜨고, 앱 안에 박힌
 * 브라우저처럼 아예 안 띄우는 환경도 있다. 공은 28px 짜리라 어느 경기인지 알 방법이
 * 이것뿐이므로 직접 그린다. 낭독기는 `aria-label` 로 이미 같은 말을 듣는다.
 */
const DOT_TOOLTIP =
  'pointer-events-none absolute bottom-full left-1/2 z-10 mb-2 hidden -translate-x-1/2 rounded-md bg-navy px-2 py-1 text-body-sm whitespace-nowrap text-n-0 group-hover:block group-focus-within:block'

/** 나머지 공을 펴는 화살표. 글자 없이 방향만 두고, 무슨 뜻인지는 `aria-label` 이 말한다. */
const DOT_TOGGLE =
  'mx-auto flex size-8 items-center justify-center rounded-full text-n-500 outline-none hover:bg-n-50 focus-visible:ring-3 focus-visible:ring-navy'

/*
  수령 상태의 문구·색은 **`features/claims` 가 주인이다** (S15P21A503-736). 여기 있던 두 맵을
  그 feature 의 `lib/claimStatus.ts` 로 옮겼다 — 수령 화면(`ClaimPage`)이 같은 칩을 써야 하고,
  두 곳에 적어 두면 한쪽만 고쳐지는 날 같은 상태가 화면마다 다른 이름으로 나온다.

  방향이 이쪽인 이유는 `ClaimStatus` 의 정의가 `features/claims` 에 있기 때문이다 — 반대로
  두면 `claims → bets` 순환이 된다. import 는 아래 `@/features/claims` 줄에 있다.
*/

/**
 * 상태 배지.
 *
 * `BettingEventStatusChip` 을 재사용하지 않는다 — 그쪽은 **이벤트 상태**(OPEN/CLOSED/…)라
 * 축이 다르다. 색 규칙만 같게 둔다: 대기는 pending(황토), 확정은 success, 거절은 failed.
 * **접수됨에 success 를 쓰지 않는 것이 요점**이다(S15P21A503-334 와 같은 판단).
 */
const STATUS_LABELS: Record<BetStatus, string> = {
  QUEUED: '접수됨',
  CONFIRMED: '확정',
  REJECTED: '거절',
}

const STATUS_STYLES: Record<BetStatus, string> = {
  QUEUED: 'bg-pending-bg text-pending',
  CONFIRMED: 'bg-success-bg text-success',
  REJECTED: 'bg-failed-bg text-failed',
}

/**
 * 무승부 알약 (S15P21A503-837).
 *
 * **베팅 이벤트 목록 카드의 결과 알약과 값을 같게 맞춘다** — 그 카드(`BettingEventCard`)의
 * `RESULT_PILL` + 무승부 변형이다. 같은 경기를 두 화면이 같은 모양으로 불러야 "이 자리는
 * 결과 자리" 라는 것이 한 번만 학습된다 (S15P21A503-824 가 붙인 표시다).
 *
 * 🔴 **import 하지 않고 값만 맞춘다.** 그쪽 상수는 `BettingEventCard` 모듈 내부이고 배럴에
 * 없다 — 배럴(`@/features/betting-events`)을 여는 것은 이 파일 머리 주석이 경고한
 * `bets ↔ betting-events` 순환과 부딪힌다. 같은 파일의 `CLAIM_PRIMARY_BUTTON` 이 수령 화면의
 * 버튼에 대해 이미 같은 판단을 해 두었다.
 *
 * `max-w-full truncate` 는 가져오지 않는다. 그쪽은 팀 이름이 들어가 길이가 데이터에 달렸지만
 * 여기 들어가는 글자는 `무승부` 세 글자로 고정이다.
 */
const NO_WINNER_PILL =
  'rounded-full border border-n-200 bg-n-50 px-3 py-1 text-body-sm font-medium text-n-500'

/**
 * 승리 팀 알약 (S15P21A503-844).
 *
 * 🔴 **구단색은 `내가 맞혔다` 는 강조다.** 두 알약의 글자는 똑같이 `OO 승리` 지만,
 * **내가 맞힌 경기만 그 구단 색으로 채우고** 빗나간 경기는 중립색으로 둔다. 카드를 훑을 때
 * 색이 있는 줄이 곧 내가 맞힌 줄이라, 결과와 내 성적을 한 번에 읽는다 (2026-09-21 결정).
 *
 * 면색이 **클래스가 아니라 인라인 `style`** 인 것은 구단색이 디자인 토큰이 아니라
 * **데이터**이기 때문이다 (`lib/teamColor.ts` 머리말). 같은 파일의 적중/빗나감 공이 이미
 * 같은 방식으로 칠한다.
 *
 * 테두리가 없는 것은 색으로 꽉 찬 면이 이미 경계를 만들어서고, `max-w-full truncate` 는
 * 들어가는 글자가 팀 이름이라 **길이가 데이터에 달렸기** 때문이다 (`BettingEventCard` 의
 * `RESULT_PILL` 과 같은 이유로 같은 선택).
 */
const HIT_WINNER_PILL =
  'inline-block max-w-full truncate rounded-full px-3 py-1 text-body-sm font-medium text-n-0'

/**
 * 빗나간 경기의 승리 팀 알약 (S15P21A503-844).
 *
 * **무승부 알약과 같은 차림이다.** 둘 다 *내가 받을 것이 없는 결과*를 사실로만 전하는
 * 자리라 같은 무게로 둔다 — 구단색을 여기까지 칠하면 색이 뜻을 잃는다(위 주석).
 *
 * 팀 이름이 들어가므로 `max-w-full truncate` 만 더한다. `NO_WINNER_PILL` 이 그것을 빼 둔
 * 것은 `무승부` 가 세 글자로 고정이기 때문이었다 (S15P21A503-837).
 */
const MISSED_WINNER_PILL = `${NO_WINNER_PILL} inline-block max-w-full truncate`

/**
 * 구단색을 못 찾았을 때의 면색. **네이비**다 — `BettingEventCard` 의 결과 알약이 원래
 * 쓰는 색이라, 색을 모를 때 그쪽과 같은 모습으로 떨어진다.
 *
 * ⚠️ **정상 경로로는 여기 오지 않는다.** 관리자 폼은 `KBO_TEAMS` 축약명 드롭다운이고
 * (S15P21A503-694) 경기 수집 워커도 축약명이라, 라벨은 색표의 열쇠와 같은 문자열이다.
 * 그럼에도 남기는 이유는 두 가지다 — `teamColorOf` 가 `undefined` 를 줄 수 있어 그대로
 * 넘기면 **배경이 투명해져 흰 글자가 사라지고**, BE 의 `labels` 검증이 길이만 보므로
 * (`create-betting-event.request.dto.ts`) API 를 직접 부르면 아무 문자열이나 들어온다.
 */
const WINNER_FALLBACK_COLOR = '#17355F'

const SETTLEMENT_LABELS: Record<SettlementType, string> = {
  UNSETTLED: '미정산',
  PAYOUT: '일반 배당',
  NO_WINNER: '적중자 0명 · 미지급',
  NO_PAYOUT: '미적중 · 미지급',
  CANCELLED_REFUND: '이벤트 취소 · 전액 환불',
}

type ListState =
  | { kind: 'loading' }
  | { kind: 'error'; error: ErrorView }
  | { kind: 'ready'; page: MyBetsPageData }

/**
 * 거절 사유 코드를 문구로 옮긴다.
 *
 * `@app/shared` 의 맵을 쓰고, **모르는 코드는 일반 문구로 떨어진다** — 컨트랙트가 사유를
 * 먼저 늘리고 백엔드·프론트가 나중에 따라가는 것이 정상 순서라, 모르는 값에 화면이 깨지면
 * 그 순서를 지킬 수 없다.
 */
function describeRejectReason(code: string | null): string {
  const known = (REJECT_REASON_MESSAGES as Record<string, string | undefined>)[code ?? '']
  const reason = known ?? '온체인 반영에 실패했어요'
  // 접수는 차감이 아니라 예약이었다(S15P21A503-355). 거절되면 백엔드가 그 예약을 풀므로
  // "차감되지 않았다" 가 아니라 "묶여 있던 것이 풀렸다" 가 실제로 일어난 일이다. 인출 실패
  // 화면(`WithdrawConfirmPage`)이 -391 에서 같은 문장으로 정리했다.
  return `${reason}. 묶여 있던 포인트는 다시 쓸 수 있어요.`
}

function formatSettlementAmount(value: string | null): string {
  return value === null ? '확인할 수 없음' : `${formatPoint(value)} P`
}

function settlementAmountLabel(bet: MyBet): string {
  const amount = formatSettlementAmount(bet.payoutAmount)

  if (bet.settlementType === 'CANCELLED_REFUND') {
    return bet.payoutAmount === null ? '환불 금액을 확인할 수 없음' : `원금 ${amount} 전액 환불`
  }

  if (bet.settlementType === 'NO_WINNER' || bet.settlementType === 'NO_PAYOUT') {
    return `수령액 ${amount}`
  }

  return `수령 가능액 ${amount}`
}

/*
  `NO_WINNER` 만 **판돈이 어떻게 됐는지**까지 말한다 (S15P21A503-659). 나머지 넷은 원금이
  돌아오거나(취소) 남의 배당이 되는데(미적중), 무승부는 전액이 회수돼 아무에게도 가지
  않는다 — 베팅 화면의 고지(`PublicEventDetail`)와 같은 사실이고, 두 자리의 말이 다르면
  사용자가 잃은 이유를 화면에서 되짚을 수 없다.

  아래 `settlementFeeLabel` 의 `수수료 (적중자 0명)` 이 그 회수액을 숫자로 보여준다.
*/
function settlementMessage(type: SettlementType): string {
  if (type === 'PAYOUT') return '수수료 5%가 반영된 서버 정산 결과예요.'
  if (type === 'NO_WINNER') {
    return '수령액 0 P · 무승부처럼 적중자가 없는 정산이라 판돈 전액이 회수돼요.'
  }
  if (type === 'NO_PAYOUT') return '수령액 0 P · 미적중으로 지급되지 않아요.'
  return '이벤트가 취소되어 베팅액이 수수료 없이 전액 환불돼요.'
}

function settlementFeeLabel(type: SettlementType): string {
  if (type === 'NO_WINNER') return '수수료 (적중자 0명)'
  if (type === 'CANCELLED_REFUND') return '수수료'
  return '수수료 (5%)'
}

/**
 * 확정 건의 기록(트랜잭션 해시).
 *
 * 🔴 **해시를 줄이지 않는다** (사용자 지시, 2026-09-17). 한 번 앞 10자·뒤 6자로 줄였다가
 * 되돌렸다 — 온체인 기록은 **그대로여야 쓸 수 있는 값**이고, 줄이면 다른 곳에 붙여 넣어
 * 확인하는 길이 막힌다. 대신 **자리를 옮겨** 카드에서 안 보이게 했다(`SettlementBreakdown`
 * 의 마지막 줄, 접힌 정산 표 안).
 *
 * 해시 글자와 링크는 `TxHashLink` 가 그린다 (S15P21A503-846) — 탐색기 유무 분기와 체인 폴백이
 * 여덟 화면에 똑같이 필요해서 `features/wallet` 로 옮겼다. 라벨(`기록`)과 자리는 여기 남는다.
 *
 * **안내 문구를 한 줄 붙인다.** 해시가 접힌 정산 표 안에 있어서 여기까지 펴 본 사람은 이 값을
 * 궁금해한 사람이고, 그 자리에서 무엇을 할 수 있는지 말하지 않으면 66자는 그냥 문자열로 끝난다.
 */
function TxRecord({ bet }: { bet: MyBet }) {
  if (bet.betTxHash === null) return null

  return (
    <>
      <p className="mt-4 text-body-sm break-all text-n-400">
        기록 <TxHashLink chainId={bet.chainId} txHash={bet.betTxHash} />
      </p>
      <p className="mt-1 text-body-sm break-words text-n-400">{txHashNotice(bet.chainId)}</p>
    </>
  )
}

/**
 * 공 한 묶음. 한 줄에 15개씩 접힌다.
 *
 * **공을 누르면 그 경기의 수령 화면으로 간다.** 적중·빗나감을 가리지 않는다 — 판정이 끝난
 * 경기라면 `ClaimPage` 가 받을 것이 있는지 없는지를 말해 준다. 아래 카드의 버튼도 같은
 * 규칙이다 (`CLAIM_LINK_LABELS`, S15P21A503-734).
 */
function DotRows({
  accent,
  bets,
  className = '',
}: {
  /** 응원 구단 색. `undefined` 면 네이비 폴백 (`DOT_*_FALLBACK`). */
  accent: string | undefined
  bets: MyBet[]
  className?: string
}) {
  return (
    <ul className={`${className} mx-auto grid w-fit grid-cols-15 gap-2.5`}>
      {bets.map((bet) => {
        const isHit = bet.isHit === true
        const base = isHit ? DOT_HIT : DOT_MISS
        const fallback = isHit ? DOT_HIT_FALLBACK : DOT_MISS_FALLBACK

        return (
          <li className="group relative" key={bet.eventId}>
            <Link
              aria-label={`${bet.eventTitle} ${isHit ? '적중' : '빗나감'}`}
              className={
                accent === undefined
                  ? `${base} ${fallback}`
                  : `${base}${isHit ? ' hover:brightness-95' : ''}`
              }
              style={accent === undefined ? undefined : dotStyle(isHit, accent)}
              to={claimPath(bet.eventId)}
            >
              {/* 야구공 실밥 두 줄. 원 안쪽으로 휘어야 공처럼 보인다. */}
              <svg
                aria-hidden="true"
                className={DOT_SEAM}
                fill="none"
                stroke="currentColor"
                strokeLinecap="round"
                strokeWidth="1.6"
                viewBox="0 0 24 24"
              >
                <path d="M7.5 3.5c2.6 4.6 2.6 12.4 0 17" />
                <path d="M16.5 3.5c-2.6 4.6-2.6 12.4 0 17" />
              </svg>
              <span className="sr-only">{bet.eventTitle}</span>
            </Link>
            {/*
            🔴 **툴팁은 구단색을 따르지 않는다** (S15P21A503-735). 네이비 고정이다.

            여기만 **읽어야 하는 글자**라 기준이 다르다 — 도형은 비문자 3:1 이면 되는데
            글자는 본문 4.5:1 이 필요하고, `teamColor.ts` 대비표에서 한화(#FC4E00)가 3.37 ·
            KIA 가 4.64 다. 한화는 글자를 네이비로 바꿔도 3.64 로 여전히 미달이라
            **글자색으로는 풀 수 없다** (S15P21A503-721 이 같은 값을 같은 결론으로 정리했다).
          */}
            <span aria-hidden="true" className={DOT_TOOLTIP}>
              {bet.eventTitle}
            </span>
          </li>
        )
      })}
    </ul>
  )
}

/**
 * 적중 요약 (S15P21A503-511).
 *
 * 서버가 봉투에 실어 주는 세 값을 그린다. **프론트가 다시 계산하지 않는다** — 분모에서 무엇을
 * 빼는지(취소된 경기·QUEUED·REJECTED)는 서버의 판단이고, 두 곳이 각자 세면 갈라진다.
 */
function HitSummary({ page, userId }: { page: MyBetsPageData; userId: string }) {
  /*
    닉네임은 `useCurrentUserId` 와 같은 곳에서 온다 — 이 화면은 `AuthRouteGuard` 아래라
    `user` 가 비어 있을 수 없다. 타입만 `null` 을 허용하므로 문장을 둘로 나누지 않고
    이름 조각만 비운다.
  */
  const { user } = useAuth()
  const namePrefix = user === null ? '' : `${user.nickname}님은 `

  const [expanded, setExpanded] = useState(false)
  // 펴고 접는 동안에만 넘치는 부분을 잘라 낸다. 왜 계속 자르면 안 되는지는 쓰는 자리에 적었다.
  const [clipped, setClipped] = useState(true)
  const [allBets, setAllBets] = useState<MyBet[]>([])

  // 접힌 줄의 실제 높이. 이 값이 있어야 카드가 정확한 지점까지만 늘어난다.
  const restRef = useRef<HTMLDivElement>(null)
  const [restHeight, setRestHeight] = useState(0)

  /*
    공 전용 조회다. **목록과 같은 상태를 쓰지 않는다** — 목록은 20건씩 끊어 오는데 공은
    전 기록을 그려야 하고, 둘의 쪽 이동이 서로를 건드리면 안 된다(사용자 결정).

    실패해도 화면을 깨지 않는다. 퍼센트와 문장은 목록 응답이 이미 들고 있고, 공은 그것을
    거드는 그림이라 없으면 안 그리면 된다. 오류 문구를 하나 더 띄울 자리가 아니다.
  */
  useEffect(() => {
    const controller = new AbortController()

    void betsAdapter.getMyBets(userId, { page: 1, size: DOT_FETCH_SIZE }, controller.signal).then(
      (result) => {
        if (!controller.signal.aborted) setAllBets(result.items)
      },
      () => {
        if (!controller.signal.aborted) setAllBets([])
      },
    )

    return () => controller.abort()
  }, [userId])

  /*
    응원 구단 색 (S15P21A503-735).

    🔴 **`useAuth()` 로는 알 수 없다.** 그 컨텍스트의 `AuthUser` 는 `userId`·`nickname`·
    `walletAddress`·`role` 네 개뿐이고, `supportedTeam` 은 `MyProfile`(본인 조회)에만 있다.

    ⚠️ **필드 하나를 위해 프로필 전체를 한 번 더 읽는다.** `AuthUser` 에 얹으면 이 요청이
    사라지는데 **하지 않았다** — 인증 도메인의 타입·어댑터·파서를 건드리는 일이고 그 파일들은
    S15P21A503-730 이 방금 손댔다. 색 하나 때문에 남의 영역을 고칠 범위가 아니다.

    **실패해도 화면을 깨지 않는다.** 위 공 조회와 같은 판단이다 — 색은 네이비로 떨어지면
    되고, 오류 문구를 하나 더 띄울 자리가 아니다.
  */
  const [supportedTeam, setSupportedTeam] = useState<string | null>(null)

  useEffect(() => {
    const controller = new AbortController()

    void authAdapter.getMyProfile(userId, controller.signal).then(
      (profile) => {
        if (!controller.signal.aborted) setSupportedTeam(profile.supportedTeam)
      },
      () => {
        if (!controller.signal.aborted) setSupportedTeam(null)
      },
    )

    return () => controller.abort()
  }, [userId])

  /*
    🔴 **모르는 팀에는 색을 지어내지 않는다.** `teamColorOf` 가 `undefined` 를 주는 경우는
    둘이다 — 응원 구단 미선택(`null`)과 색표에 없는 팀. 그 함수의 주석이 *"폴백은 부르는 쪽이
    고른다"* 고 정했고, 이 화면의 폴백은 **지금까지의 화면**, 즉 네이비다.
  */
  const accent = teamColorOf(supportedTeam ?? '')

  /*
    접힌 줄이 얼마나 높은지는 **그려 보기 전에는 모른다** — 공 수에 따라 줄 수가 달라진다.
    기록이 들어온 뒤에 한 번 재 둔다. 줄바꿈이 `grid-cols-15` 로 고정이라 창 크기가 바뀌어도
    줄 수는 그대로다.
  */
  useEffect(() => {
    setRestHeight(restRef.current?.offsetHeight ?? 0)
  }, [allBets])

  /*
    원그래프가 차오르는 동작 (S15P21A503-511).

    **CSS transition 을 쓰지 않고 프레임마다 값을 옮긴다.** 조각은 `stroke-dasharray` 로,
    퍼센트는 글자로 그리는데 둘을 따로 움직이면 같은 시간 같은 가속도를 두 벌 맞춰야 하고
    한쪽만 고쳐지는 날 숫자와 그림이 어긋난다. 진행도 하나를 둘이 나눠 쓰면 어긋날 수 없다.
  */
  // 움직임을 줄여 달라고 설정한 사람에게는 처음부터 끝 상태를 보여 주고 아무것도 돌리지 않는다.
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const [progress, setProgress] = useState(reducedMotion ? 1 : 0)
  const frameRef = useRef<number | undefined>(undefined)

  /*
    값을 옮기는 것은 **프레임 안에서만** 한다. 여기서 곧바로 `setProgress(0)` 을 부르면
    렌더가 한 번 더 도는데(oxlint `react/set-state-in-effect`), 첫 프레임의 경과 시간이
    어차피 0 이라 같은 자리에서 시작한다.
  */
  const playSweep = useCallback(() => {
    if (frameRef.current !== undefined) cancelAnimationFrame(frameRef.current)

    const startedAt = performance.now()
    const step = (now: number) => {
      const elapsed = Math.min(1, (now - startedAt) / SWEEP_MS)
      // 끝에서 부드럽게 멎는 가속도(ease-out). 처음에 빠르고 갈수록 느려진다.
      setProgress(1 - (1 - elapsed) ** 3)
      if (elapsed < 1) frameRef.current = requestAnimationFrame(step)
    }

    frameRef.current = requestAnimationFrame(step)
  }, [])

  // 화면에 들어올 때마다 한 번 돈다. 적중률이 바뀌면 새 값으로 다시 찬다.
  useEffect(() => {
    if (reducedMotion) return

    playSweep()
    return () => {
      if (frameRef.current !== undefined) cancelAnimationFrame(frameRef.current)
    }
  }, [playSweep, page.hitRate, reducedMotion])

  /*
    🔴 `hitRate === null` 과 `0` 은 다른 상태다. `null` 은 아직 판정할 것이 없다는 뜻이라
    도넛을 그리지 않는다 — 0% 로 그리면 가입 직후 사용자가 "한 번도 못 맞힌 사람" 이 된다.
  */
  if (page.hitRate === null) {
    return (
      <div className={CARD}>
        <p className="text-center text-body text-n-400">
          아직 정산이 끝난 경기가 없어요. 결과가 나오면 여기에 쌓여요.
        </p>
      </div>
    )
  }

  // 차오르는 도중의 값. 다 차면 `page.hitRate` 와 같아진다.
  const sweptRate = page.hitRate * progress
  const percent = Math.round(sweptRate * 100)
  /*
    판정된 줄만 공이 된다. 최신순이라 앞쪽이 최근이다.

    분모에서 빠지는 것(정산 전·취소된 경기·QUEUED·REJECTED)은 `isHit` 이 `null` 이라
    여기서도 빠진다. 그래서 공 수가 `settledBets` 와 맞는다 — 34경기면 공도 34개다.
  */
  const judged = allBets.filter((bet) => bet.isHit !== null)
  const preview = judged.slice(0, DOT_PREVIEW_COUNT)
  const rest = judged.slice(DOT_PREVIEW_COUNT)

  /*
    카드를 두 면으로 가른다 — 흰 면에 문장과 공, 라임 면에 퍼센트. 각 면 안에서 가운데
    정렬한다. `CARD` 를 쓰지 않는 이유는 그 상수가 안쪽 여백을 들고 있어서다. 여백이
    바깥에 있으면 라임이 카드 끝까지 닿지 못하고 흰 테두리가 남는다.
  */
  return (
    <div className="flex rounded-lg border border-n-100 bg-n-0 shadow-raised">
      {/*
        🔴 **세로 가운데 정렬로 두지 않는다.** 가운데에 두면 공을 펼 때 늘어난 높이의 절반만큼
        문장이 위로 밀려 올라간다 — 누른 곳은 아래인데 읽던 글이 움직인다. 위에 붙여 두면
        문장은 제자리에 있고 공만 아래로 자란다.

        `pt-17`(68px)은 **접힌 상태를 가운데에 뒀을 때 문장이 있던 자리**다. 위에 붙이기만
        하면 그보다 35px 높이 올라붙어 오른쪽 원그래프와 눈높이가 어긋난다. 카드 높이를
        정하는 것은 오른쪽 라임 면이므로, **원그래프 크기를 바꾸면 이 값도 다시 잡아야 한다.**
      */}
      <div className="flex min-w-0 flex-1 flex-col justify-start px-6 pb-8 pt-17">
        <div className="min-w-0 text-center">
          <p className="text-h1">
            {namePrefix}지금까지 {page.settledBets}경기에 참여해 {page.hitBets}번 적중했어요.
          </p>
          {/* 별표는 눈으로만 읽는 기호다. 낭독기가 "별표" 라고 말하지 않게 숨긴다. */}
          <p className="mt-2 flex justify-center gap-1 text-body-sm text-n-400">
            <span aria-hidden="true">*</span>
            <span>정산이 끝난 경기 기준이에요.</span>
          </p>

          {preview.length === 0 ? null : (
            <>
              {/* 각주와의 간격은 공 위에 뜨는 이름이 들어갈 자리다. 좁히면 글자가 겹친다. */}
              <DotRows accent={accent} bets={preview} className="mt-10" />

              {/*
                접히는 자리. **잰 높이로 움직인다.**

                `max-height` 로 하면 넉넉한 값을 찍어 둬야 하고, 내용이 그보다 짧으면 다 펴진
                뒤에도 빈 칸이 계속 자라 카드가 느리게 늘어난 것처럼 보인다. 실제 높이를
                재면 끝점이 정확하다.

                안쪽 여백은 `pt` 다. `mt` 로 두면 바깥으로 새어 나가(margin collapsing)
                잰 높이가 그만큼 모자란다.
              */}
              {rest.length === 0 ? null : (
                <div
                  className={`transition-all duration-300 ease-out motion-reduce:transition-none ${clipped ? 'overflow-hidden' : ''}`}
                  onTransitionEnd={() => setClipped(!expanded)}
                  style={{ height: expanded ? restHeight : 0 }}
                >
                  {/*
                    움직이는 동안에만 잘라 낸다. 다 편 뒤에도 잘라 두면 **공 위에 뜨는 이름이
                    윗줄 쪽에서 잘린다** — 그 글자는 공보다 위에 그려지기 때문이다.
                  */}
                  <div className="pt-2.5" ref={restRef}>
                    <DotRows accent={accent} bets={rest} />
                  </div>
                </div>
              )}

              {rest.length === 0 ? null : (
                <button
                  aria-expanded={expanded}
                  aria-label={expanded ? '공 접기' : `나머지 ${rest.length}경기 더 보기`}
                  className={`${DOT_TOGGLE} mt-3`}
                  onClick={() => {
                    // 접기 시작 전에 다시 잘라 둔다. 안 그러면 줄어드는 동안 넘쳐 보인다.
                    setClipped(true)
                    setExpanded((current) => !current)
                  }}
                  type="button"
                >
                  {/* 펴면 위를 가리킨다. 방향이 바뀌는 것만으로 접기 버튼이 된다. */}
                  <svg
                    aria-hidden="true"
                    className={`transition-transform duration-300 ease-out motion-reduce:transition-none ${expanded ? 'rotate-180' : ''}`}
                    fill="none"
                    height="20"
                    stroke="currentColor"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="2"
                    viewBox="0 0 24 24"
                    width="20"
                  >
                    <path d="m6 9 6 6 6-6" />
                  </svg>
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {/*
        라임 면. `rounded-r-lg` 로 카드의 오른쪽 모서리를 그대로 따라간다 — 없으면 둥근
        모서리 밖으로 라임이 삐져나온다.
      */}
      {/*
        이쪽도 위에 붙인다. 가운데에 두면 공을 펼 때 카드가 높아지면서 원그래프가 같이
        내려간다. 접힌 상태에서도 내용이 면을 거의 채우고 있어 자리는 1px 밖에 안 바뀐다.
      */}
      <div className="flex w-1/3 shrink-0 flex-col items-center justify-start rounded-r-lg bg-lime px-6 py-8">
        {/* 마우스를 올리면 처음부터 다시 찬다. 눌러서 여는 것이 아니라 보기만 하는 그림이다. */}
        <div className="text-center" onMouseEnter={reducedMotion ? undefined : playSweep}>
          {/*
            원그래프는 `stroke-width` 를 반지름의 두 배로 줘서 가운데까지 채운다. 12시에서
            시작하도록 -90도 돌린다. 값은 옆 문장이 말하므로 그림 자체는 숨긴다.

            남은 조각은 흰색이다. 라임으로 두면 바탕에 묻혀 원이 반쪽으로만 보인다.
          */}
          {/*
            🔴 **크기를 픽셀로 못 박지 않는다** (S15P21A503-735). `width="176" height="176"`
            이었는데, 375px 에서 **라임 면보다 넓어 카드 밖으로 삐져나왔다** — 면이
            `w-1/3 shrink-0` 라 약 114px 인데 그 안에 `px-6`(48px) + 176px 이 들어가 있었다.
            `viewBox` 가 비율을 지키므로 `w-full` 로 두면 면에 맞춰 줄어들고, `max-w-44`(176px)
            가 넓은 화면에서 지금 크기를 넘지 않게 막는다.

            ⚠️ **원그래프 크기가 카드 높이를 정한다.** 왼쪽 칸의 `pt-17` 이 이 크기에 맞춰
            잡힌 값이라(그 주석 참고), 크기를 더 바꾸면 그 값도 다시 잡아야 한다. `max-w-44`
            는 지금 크기와 같아서 넓은 화면의 높이는 그대로다.
          */}
          <svg
            aria-hidden="true"
            className="mx-auto block h-auto w-full max-w-44"
            viewBox="0 0 100 100"
          >
            <circle cx="50" cy="50" fill="none" r="25" stroke="#FFFFFF" strokeWidth="50" />
            <circle
              cx="50"
              cy="50"
              fill="none"
              r="25"
              /*
                구단색 채움. 없으면 네이비(`#17355F`)로 떨어진다 — `@theme` 토큰이 아니라
                하드코딩인 것은 `stroke` 가 CSS 변수를 못 받던 자리를 그대로 이어받은 것이다.
              */
              stroke={accent ?? '#17355F'}
              strokeDasharray={`${(sweptRate * PIE_CIRCUMFERENCE).toFixed(2)} ${PIE_CIRCUMFERENCE}`}
              strokeWidth="50"
              transform="rotate(-90 50 50)"
            />
          </svg>
          <p className="mt-3 text-metric-lg tabular-nums">{percent}%</p>
          {/* 라임 위에서는 회색(`n-400`)이 흐려진다. 디자인시스템의 라임 전용 글자색을 쓴다. */}
          <p className="mt-1 text-body-sm text-lime-tx">내 적중률</p>
        </div>
      </div>
    </div>
  )
}

/**
 * 승자 조회 한 번에 받아 오는 경기 수 (S15P21A503-844). **목록 API 의 상한이 100 이다.**
 *
 * ⚠️ 정산된 내 경기가 100건을 넘기면 오래된 줄에는 알약이 안 붙는다. 그래도 줄마다 상세를
 * 부르는 쪽(한 쪽에 최대 {@link PAGE_SIZE} 요청)보다 낫다고 보고 상한을 택했다.
 */
const WINNER_LOOKUP_SIZE = 100

/** 아직 못 읽었거나 조회가 실패한 상태. 모듈 상수여야 한다 — 매 렌더 새 Map 을 만들지 않는다. */
const NO_WINNERS: ReadonlyMap<string, string> = new Map()

export default function MyBetsPage() {
  const userId = useCurrentUserId()
  const [page, setPage] = useState(1)
  const [state, setState] = useState<ListState>({ kind: 'loading' })
  /**
   * `eventId` → **승리 팀 이름** (S15P21A503-844).
   *
   * 내 참가 내역 응답에는 `winningOptionIndex`(번호)만 있고 `options[]` 가 없어 이긴
   * 선택지의 **이름**을 알 수 없다. 이름은 공개 이벤트 목록이 갖고 있고, 그 목록에는
   * `mine=placed` 필터가 있다 (S15P21A503-634) — 내가 건 정산 완료 경기만 받아 이어 붙인다.
   *
   * 🔴 **무승부는 여기 담지 않는다.** 그건 `settlementType` 이 이미 말한다 (S15P21A503-837).
   * 두 경로가 같은 말을 하면 한쪽만 고쳐지는 날 두 화면이 갈라진다.
   */
  const [winners, setWinners] = useState<ReadonlyMap<string, string>>(NO_WINNERS)

  useEffect(() => {
    const controller = new AbortController()

    // 상태 필터를 보내지 않는다 — 전체를 받아 한 화면에서 보여준다(필터는 이 티켓 범위가 아니다).
    void betsAdapter.getMyBets(userId, { page, size: PAGE_SIZE }, controller.signal).then(
      (result) => {
        if (!controller.signal.aborted) setState({ kind: 'ready', page: result })
      },
      (cause: unknown) => {
        if (controller.signal.aborted) return
        setState({ kind: 'error', error: toErrorView(cause, '참가 내역을 불러오지 못했어요.') })
      },
    )

    return () => controller.abort()
  }, [userId, page])

  /*
    승자 조회 (S15P21A503-844).

    🔴 **키가 `[userId]` 다 — `page` 가 없다.** 쪽을 넘길 때마다 다시 읽지 않는다. 한 번
    정산된 경기의 승자는 바뀌지 않고, 한 사람이 한 경기에 한 번만 걸 수 있어 이 맵은 쪽과
    무관하게 내 경기 전체를 덮는다.

    🔴 **실패를 화면에 올리지 않는다.** 이 조회가 실패하면 알약만 안 뜨고 목록은 그대로다 —
    참가 내역 본문이 부가 정보 조회에 인질로 잡히면 안 된다. 헤더 자산 칩이 같은 판단을
    해 두었다 (S15P21A503-661, *"못 불러왔다고 칩째로 비우지 않는다"*).
  */
  useEffect(() => {
    const controller = new AbortController()

    void publicBettingEventsAdapter
      .getPage(
        { page: 1, size: WINNER_LOOKUP_SIZE, mine: 'placed', status: 'SETTLED' },
        controller.signal,
      )
      .then(
        (result) => {
          if (controller.signal.aborted) return

          const next = new Map<string, string>()
          result.items.forEach((event) => {
            // 판정은 이벤트 목록·상세와 같은 함수가 한다 (S15P21A503-824). 여기서
            // winningOptionIndex 를 다시 해석하면 같은 경기를 두 화면이 다르게 부를 수 있다.
            const settlement = settlementResultOf(
              event.status,
              event.winningOptionIndex,
              event.options,
            )
            // 이름까지 깎아서 담는다. 화면은 받은 글자를 그대로 쓴다 —
            // `한화 이글스 승` 을 그냥 두면 `한화 이글스 승 승리` 가 된다.
            if (settlement.kind === 'winner') {
              next.set(event.id, teamNameOf(settlement.option.label))
            }
          })
          setWinners(next)
        },
        () => {
          // 모르는 채로 둔다. 끊긴 요청도 여기로 온다.
        },
      )

    return () => controller.abort()
  }, [userId])

  const totalPages = state.kind === 'ready' ? state.page.totalPages : 0

  return (
    <section aria-labelledby="my-bets-heading" className="max-w-content space-y-6">
      <div>
        <Link className={BACK_LINK} to={ROUTE_PATHS.events}>
          베팅 목록으로
        </Link>
        <h1 className="mt-4 text-h1" id="my-bets-heading">
          내 참가 내역
        </h1>
        {/*
          취소·변경 수단을 두지 않는다(Slice 1.4.7 완료 조건). 규칙을 화면에 적어 두는 것이
          버튼을 찾다 포기하게 두는 것보다 낫다.
        */}
        <p className="mt-2 text-body text-n-400">
          한 경기에 한 번만 걸 수 있고, 접수된 베팅은 취소하거나 바꿀 수 없어요.
        </p>
      </div>

      {state.kind === 'loading' ? <p className="text-body text-n-400">불러오는 중이에요…</p> : null}

      {state.kind === 'error' ? (
        <div className={CARD} role="alert">
          <p className="text-body break-words text-failed">{state.error.message}</p>
        </div>
      ) : null}

      {state.kind === 'ready' && state.page.items.length === 0 ? (
        <div className={CARD}>
          <p className="text-body text-n-400">아직 참가한 경기가 없어요.</p>
          <Link className={`${BACK_LINK} mt-2 inline-block`} to={ROUTE_PATHS.events}>
            참가할 경기 보기
          </Link>
        </div>
      ) : null}

      {state.kind === 'ready' && state.page.items.length > 0 ? (
        <>
          <HitSummary page={state.page} userId={userId} />

          <ul className="space-y-3">
            {/* 한 사람이 한 경기에 한 번만 걸 수 있어 eventId 가 유일 키다(응답에 베팅 id 가 없다). */}
            {state.page.items.map((bet) => (
              <li className={BET_CARD} key={bet.eventId}>
                <MyBetRow bet={bet} winner={winners.get(bet.eventId)} />
              </li>
            ))}
          </ul>

          <div className="flex items-center justify-center gap-3">
            <button
              className={PAGE_BUTTON}
              disabled={page <= 1}
              onClick={() => setPage((current) => current - 1)}
              type="button"
            >
              이전
            </button>
            <p className="text-body-sm tabular-nums text-n-500">
              {page} / {totalPages} 쪽
            </p>
            <button
              className={PAGE_BUTTON}
              disabled={page >= totalPages}
              onClick={() => setPage((current) => current + 1)}
              type="button"
            >
              다음
            </button>
          </div>
        </>
      ) : null}
    </section>
  )
}

/**
 * 수령 화면으로 보내는 버튼 문구. **여기 없는 상태에는 버튼을 두지 않는다.**
 *
 * 🔴 **정산이 끝난 상태는 전부 연다** (S15P21A503-734). 그전에는 `NOTHING_TO_CLAIM` 을 닫아
 * 뒀는데 — *"종결된 판정이라 들어가게 하면 받을 것이 있다는 기대를 준다"* 는 이유였다 — 위쪽
 * 공(`DotRows`)은 같은 경기를 이 화면으로 보내고 있어서 **한 화면이 같은 질문에 두 답을 줬다.**
 * 기대를 만든 것은 진입이 아니라 "배당 수령하기" 라는 문구였고, 문구를 "결과 보기" 로 바꾸면
 * 받을 것이 있다는 말을 하지 않는다. 경기별 내 베팅 상세 화면은 `ClaimPage` 가 유일하므로
 * 빗나간 경기를 닫아 두면 볼 곳이 아예 없어진다.
 *
 * `ACCEPTED` 는 **빠져 있었다.** `-693` 이 큐 방식으로 바꾸며 `ACCEPTED`(접수, 전송 전) →
 * `CLAIMING`(전송됨) 으로 갈랐을 때 배지 맵(`CLAIM_STATUS_LABELS`)에는 넣고 이 맵에는 넣지
 * 않았다. 그래서 배지는 "수령 처리 중" 인데 들어갈 버튼이 없는 카드가 생긴다 — `ClaimPage` 는
 * 두 상태를 똑같이 폴링하는데 거기로 가는 길만 끊겨 있었다. 목업에 시드가 없어 로컬에서는
 * 안 보였다. `CLAIMING` 과 같은 문구로 함께 연다.
 *
 * 여전히 닫아 두는 것 — `PENDING_SETTLEMENT` 와 `null`(거절되어 예치가 없는 베팅)은 정산 전이라
 * 들어가도 할 일이 없다. 공도 `isHit !== null` 로 걸러 **애초에 그려지지 않는다.** 두 자리의
 * 규칙이 여기서 자동으로 맞는다.
 */
const CLAIM_LINK_LABELS: Partial<Record<ClaimStatus | 'NONE', string>> = {
  CLAIMABLE: '배당 수령하기',
  ACCEPTED: '수령 처리 확인',
  CLAIMING: '수령 처리 확인',
  CLAIMED: '수령 내역 보기',
  NOTHING_TO_CLAIM: '결과 보기',
}

/**
 * @param winner 승리 팀 이름. `undefined` 는 **모른다**(정산 전 · 취소 · 무승부 · 조회 실패)는
 *   뜻이고 "승자가 없다" 가 아니다 — 무승부는 `bet.settlementType` 이 따로 말한다.
 */
function MyBetRow({ bet, winner }: { bet: MyBet; winner: string | undefined }) {
  /*
    🔴 **적중한 줄은 맵을 보지 않는다** (S15P21A503-844). 적중이란 곧 *내가 고른 쪽이
    이겼다* 는 뜻이라 승자 이름이 이미 이 줄 안(`optionLabel`)에 있다.

    이 줄의 `isHit` 과 이름이 **같은 응답에서 온다**는 것이 이유다. 맵은 다른 응답(공개
    이벤트 목록)이라 두 응답이 어긋나는 순간 카드가 *"적중"* 이라 말하면서 다른 팀을
    승자로 부르는 자기모순이 된다. 목업에서는 실제로 그렇게 어긋난다 —
    `mockEventSeeds.ts` 의 `mockWinningOptionIndex` 주석이 적어 둔 알려진 괴리다.
  */
  const winnerName = bet.isHit === true ? teamNameOf(bet.optionLabel) : winner
  const claimLabel = CLAIM_LINK_LABELS[bet.claimStatus ?? 'NONE']

  return (
    /*
      🔴 **모서리 칩이 `space-y-2` 흐름 밖이다.** `space-y-*` 는 "첫 자식을 뺀 모두" 에 위쪽
      여백을 주는데, 칩이 그 안에 있으면 칩이 있는 카드와 없는 카드(거절)의 **첫 줄 위쪽
      여백이 달라진다** — 칩은 `absolute` 라 안 보이면서 순서만 차지한다. 조각(fragment)으로
      갈라 두면 흐름은 늘 같다.
    */
    <>
      {/*
        🔴 **수령 상태가 모서리 칩이다** (S15P21A503-734). 배지가 둘(베팅 상태 · 수령 상태)이라
        한 줄에 나란히 두면 목록을 훑을 때 어느 쪽이 어느 축인지 매번 읽어야 했다. 자리를
        갈라 둔다 — **모서리는 항상 돈 얘기, 왼쪽은 항상 내 베팅이 체인에 실렸는지.**

        모서리 뱃지는 `BettingEventCard` 의 `CORNER_BADGE` 와 같은 모양이다. 그 카드는 여기에
        **이벤트 단계**(베팅 중/마감/정산)를 두는데, 이 화면에서 같은 자리가 말할 값은
        이벤트가 아니라 **내 수령 상태**다 — 이벤트 단계는 이미 지난 경기라 알 이유가 적다.

        `claimStatus` 가 `null`(거절된 베팅)이면 칩이 없다. 예치된 돈이 없어 수령을 말할
        자리가 아니다.
      */}
      {bet.claimStatus === null ? null : (
        <span className={`${CORNER_CHIP} ${CLAIM_STATUS_STYLES[bet.claimStatus]}`}>
          {CLAIM_STATUS_LABELS[bet.claimStatus]}
        </span>
      )}

      <div className="space-y-2">
        {/*
        왼쪽 줄 = 베팅 상태. **모서리 칩과 같은 높이대에 나란히 선다.**

        `pr-28` 로 칩 폭만큼 비워 둔다 — 칩은 `absolute` 라 자리를 안 먹으므로, 비워 두지
        않으면 375px 에서 배지와 칩이 겹친다.
      */}
        <div className="flex h-7 items-center pr-28">
          <span
            className={`rounded-full px-3 py-1 text-body-sm font-medium ${STATUS_STYLES[bet.betStatus]}`}
          >
            {STATUS_LABELS[bet.betStatus]}
          </span>
        </div>

        {/*
        제목·경기 정보는 가운데다 (`BettingEventCard` 와 같다).

        🔴 **카드 전체를 링크로 만들지 않는다.** 그 카드는 제목에 투명한 면을 깔아 카드
        전체를 누르게 하는데(stretched link), 이 카드에는 누를 것이 이미 셋이다 — 수령
        버튼 · 정산 표 펼치기 · 탐색기 링크. 전체를 덮으면 그 셋을 하나하나 위로 띄워야
        하고, 잘못 누르면 엉뚱한 곳으로 간다. 제목만 링크로 둔다.

        그래서 **밑줄을 남긴다.** 카드 전체가 링크인 쪽은 밑줄을 뺐지만(제목만 링크처럼
        보이면 안 되니까), 여기서는 반대다 — 밑줄이 없으면 누를 수 있다는 것을 알 수 없다.
      */}
        <h3 className="text-center text-h3">
          <Link
            className="rounded-md break-words text-navy underline decoration-n-300 underline-offset-4 outline-none hover:decoration-navy focus-visible:ring-3 focus-visible:ring-navy"
            to={eventDetailPath(bet.eventId)}
          >
            {bet.eventTitle}
          </Link>
        </h3>
        {/* 내가 고른 것과 건 금액. 이 카드에서 "내 베팅" 을 규정하는 두 값이라 한 줄에 붙인다. */}
        <p className="text-center text-body break-words">
          <span className="font-medium">{bet.optionLabel}</span>
          <span className="text-n-300"> · </span>
          <span className="tabular-nums">{formatPoint(bet.amount)} P</span>
        </p>
        <p className="text-center text-body-sm tabular-nums text-n-400">
          {formatDateTime(bet.createdAt)}
        </p>

        {/*
          🔴 **무승부만 여기서 결과를 말한다** (S15P21A503-837). 위 세 줄이 경기의 사실
          (무슨 경기 · 내가 뭘 얼마에 · 언제)이고 무승부도 그 사실이라 같은 묶음 끝에 붙는다.
          결론(받을 돈)과 근거(정산 표)는 아래다.

          그전에는 카드 어디에도 `무승부` 라는 글자가 없었다 — 접힌 정산 표의 `적중자 0명 ·
          미지급` 이 유일한 단서였는데, 그건 결과가 아니라 결과의 *결과*(그래서 아무도 못
          받았다)라 경기에 무슨 일이 있었는지를 돌려 말한다. 목록 카드와 수령 화면은 둘 다
          `무승부` 라고 부르는데 이 카드만 달랐다.

          🔴 **`OO 승리` 가 S15P21A503-844 에서 붙었다.** 그전에는 이 응답에 `options[]` 가
          없어 이긴 선택지의 **이름**을 알 수 없었다(번호만 온다). 이름은 공개 이벤트 목록이
          갖고 있고 `mine=placed` 로 내 경기만 받을 수 있다 — `winners` 맵이 그것이다.
          그때 적었던 *"BE 에 `winningOptionLabel` 을 요청한다"* 는 필요 없어졌다.

          🔴 **둘은 배타다.** 무승부면 승자가 없고, 승자가 있으면 무승부가 아니다. 한
          `if/else` 로 묶어 **두 알약이 같이 뜨는 모양을 만들 수 없게** 한다.

          `betStatus` 를 함께 보지 않는다 — `NO_WINNER` 는 `settlementTypeOf` 가
          `payoutAmount !== null` 과 취소를 먼저 거른 뒤에야 나오는 값이라 이미 정산된 건이다.
          승자 쪽도 같다: 맵에는 `status === 'SETTLED'` 인 경기만 담긴다.
        */}
        {bet.settlementType === 'NO_WINNER' ? (
          <div className="flex justify-center">
            <span className={NO_WINNER_PILL}>무승부</span>
          </div>
        ) : winnerName === undefined ? null : (
          <div className="flex justify-center">
            {/* 색이 곧 "내가 맞혔다" 다. 문구는 둘이 같다 — 위 알약 상수 주석 참고. */}
            {bet.isHit === true ? (
              <span
                className={HIT_WINNER_PILL}
                style={{ backgroundColor: teamColorOf(winnerName) ?? WINNER_FALLBACK_COLOR }}
              >
                {winnerName} 승리
              </span>
            ) : (
              <span className={MISSED_WINNER_PILL}>{winnerName} 승리</span>
            )}
          </div>
        )}

        {/*
        상태 문구는 **왼쪽 정렬로 남긴다.** 가운데 정렬은 짧은 값(제목·금액·시각)에는 맞지만
        두 줄로 넘어가는 문장에는 읽기 시작점이 매 줄 달라져서 나쁘다.
      */}
        {bet.betStatus === 'QUEUED' ? (
          <p className="text-body-sm text-n-400">
            온체인 확정을 기다리는 중이에요. 금액은 그때까지 묶여 있어요.
          </p>
        ) : null}

        {bet.betStatus === 'REJECTED' ? (
          <p className="text-body-sm break-words text-failed">
            {describeRejectReason(bet.rejectReason)}
          </p>
        ) : null}

        {/*
        🔴 **수령 블록이 정산 표보다 위다** (S15P21A503-734). 전에는 5칸 정산 표가 먼저 와서,
        받을 것이 있는지(결론)를 근거 더미 아래에서 찾아야 했다. 카드가 길어질수록 행동이
        스크롤 밖으로 밀렸다. 근거는 결론 뒤에 둔다.
      */}
        {bet.claimStatus === null ? null : <ClaimStatusSummary bet={bet} claimLabel={claimLabel} />}
        <SettlementBreakdown bet={bet} />

        {/*
          🔴 **기록은 정산 표 안으로 들어갔다** (사용자 지시, 2026-09-17) — `SettlementBreakdown`
          의 마지막 줄이다. 66자짜리 해시가 카드에서 가장 긴 줄인데 **읽을 일이 거의 없는
          값**이라, 접히는 자리로 내리면 값을 줄이지 않고도 카드가 짧아진다.

          여기 남은 것은 **정산 표가 없는 카드**뿐이다 — 접수됨·거절. `betStatus` 로만 갈린다
          (그 함수가 `CONFIRMED` 가 아니면 아무것도 안 그린다). 지금 그 두 상태에는 해시가
          `null` 이라 아무것도 안 나오는데, 서버가 해시를 주는 배포에서 값이 사라지지 않게
          자리를 남겨 둔다.
        */}
        {bet.betStatus === 'CONFIRMED' ? null : <TxRecord bet={bet} />}
      </div>
    </>
  )
}

function SettlementBreakdown({ bet }: { bet: MyBet }) {
  if (bet.betStatus !== 'CONFIRMED') return null

  if (bet.settlementType === 'UNSETTLED') {
    return (
      <>
        <p className="text-body-sm text-n-400" role="status">
          정산 전이에요. 결과가 확정되면 수령 가능 포인트와 산정 근거가 표시돼요.
        </p>
        {/* 정산 전에도 베팅은 체인에 실렸다. 접을 표가 없으니 여기가 마지막 줄이다. */}
        <TxRecord bet={bet} />
      </>
    )
  }

  return (
    /*
      🔴 **접어 둔다** (S15P21A503-734). 5칸 표가 카드에서 가장 큰 덩어리인데 **근거 자료**다 —
      받을 것이 있는지는 위 수령 블록이 이미 말한다. 목록을 훑을 때는 전부 펼쳐져 있을 이유가
      없고, 스무 장이 쌓이면 화면이 표로 덮인다.

      `<details>` 를 쓴다 — 열고 닫기 · 키보드 · 스크린리더의 "확장/축소" 안내가 **브라우저에
      이미 들어 있다.** 랜딩 FAQ(`LandingPage.tsx`)와 같은 방식이고, `useState` 를 쓰면 이
      화면에 여닫는 상태가 적중률 카드와 **두 벌** 생긴다.

      `name` 을 주지 않는다 — 주면 한 장을 펼칠 때 다른 장이 닫힌다(FAQ 는 그걸 노렸다).
      여기서는 두 경기의 정산을 나란히 놓고 비교하는 것이 자연스럽다.
    */
    <details className="group rounded-md bg-n-25 p-4">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-4 outline-none focus-visible:ring-3 focus-visible:ring-navy">
        <span>
          {/*
            `<h3>` 을 쓰지 않는다. 카드마다 하나씩 붙으면 문서 개요에 스무 개가 끼어들고,
            `<summary>` 안의 제목은 낭독기에서 "버튼 안의 표제" 로 이상하게 읽힌다.
          */}
          <span className="text-h5 block">정산 결과</span>
          {/*
            🔴 **받을 것이 없는 정산만 이 줄을 키운다** (S15P21A503-734, 사용자 지시).

            `NO_WINNER`(적중자 0명 · 미지급) · `NO_PAYOUT`(미적중 · 미지급) 두 경우에는 이
            줄이 **카드에서 유일하게 "왜 0원인가" 를 말하는 자리**다. 전에는 수령 블록에
            *"미적중 또는 받을 금액이 없는 정산입니다"* 라는 문장이 따로 있었는데, 이 줄과
            같은 말을 하면서 **이 줄보다 크고 위에 있었다** — 그 문장을 지우고 대신 근거를
            말하는 이 줄을 키웠다. 그쪽 문장은 둘을 뭉개서 `또는` 으로 말했고, 이 줄은
            적중자가 없었는지 내가 틀렸는지를 **갈라서** 말한다.

            나머지 정산(`PAYOUT`·`CANCELLED_REFUND`)은 그대로 둔다. 그 카드들은 위 액션 줄의
            금액이 이미 결론을 말하므로 이 줄이 튀면 볼 곳이 둘이 된다.
          */}
          <span
            className={
              bet.settlementType === 'NO_WINNER' || bet.settlementType === 'NO_PAYOUT'
                ? 'mt-1 block text-body font-medium text-n-500'
                : 'mt-1 block text-body-sm text-n-400'
            }
          >
            {SETTLEMENT_LABELS[bet.settlementType]}
          </span>
          {/*
            🔴 **수령 블록이 있으면 여기서 금액을 말하지 않는다** (S15P21A503-734). 같은
            `payoutAmount` 를 한 카드에 두 번 찍고 있었다. 결론은 위 블록이 말하고 이 표는
            "어떻게 그 금액이 나왔나" 만 말한다.

            `claimStatus` 가 `null` 일 때만 남긴다 — 그때는 위 블록이 아예 그려지지 않아 금액을
            말할 자리가 여기밖에 없다. 지금 목업에서는 거절된 베팅만 `null` 이고 그것은
            `betStatus !== 'CONFIRMED'` 로 이 함수가 먼저 빠져나가므로 실제로는 안 그려진다.
            서버가 다른 조합을 주는 배포에서 금액이 통째로 사라지지 않게 두는 안전장치다.

            **접힌 채로도 보여야 하므로 `<summary>` 안에 둔다.**
          */}
          {bet.claimStatus !== null ? null : (
            <span className="text-metric-sm mt-1 block tabular-nums">
              {settlementAmountLabel(bet)}
            </span>
          )}
        </span>
        {/* `+` 가 열리면 `×` 가 된다 — 45도 돌리기만 하면 아이콘 두 벌이 필요 없다 (랜딩 FAQ 와 같다). */}
        <span
          aria-hidden="true"
          className="text-h3 shrink-0 text-n-300 transition-transform group-open:rotate-45 motion-reduce:transition-none"
        >
          +
        </span>
      </summary>

      <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 text-body-sm">
        <div>
          <dt className="text-n-400">총 풀</dt>
          <dd className="mt-1 tabular-nums">{formatSettlementAmount(bet.totalPool)}</dd>
        </div>
        <div>
          <dt className="text-n-400">승자 측 풀</dt>
          <dd className="mt-1 tabular-nums">{formatSettlementAmount(bet.winnerPool)}</dd>
        </div>
        <div>
          <dt className="text-n-400">{settlementFeeLabel(bet.settlementType)}</dt>
          <dd className="mt-1 tabular-nums">{formatSettlementAmount(bet.rake)}</dd>
        </div>
        <div>
          <dt className="text-n-400">내 베팅액</dt>
          <dd className="mt-1 tabular-nums">{formatPoint(bet.amount)} P</dd>
        </div>
        {/*
          적립 마일리지 (S15P21A503-338).

          **`null` 이면 칸을 그리지 않는다.** 적중자 0명·경기 취소는 원금이 전액 환불되어
          적립 자체가 없다(S15P21A503-291). `0 M` 로 쓰면 "적립됐는데 0" 으로 읽힌다.
          미적중(`NO_PAYOUT`)에는 값이 있다 — 그게 이 칸이 있는 이유다.
        */}
        {bet.mileageAmount === null ? null : (
          <div>
            <dt className="text-n-400">적립 마일리지</dt>
            <dd className="mt-1 tabular-nums">{formatPoint(bet.mileageAmount)} M</dd>
          </div>
        )}
      </dl>

      <p className="mt-4 text-body-sm text-n-500">{settlementMessage(bet.settlementType)}</p>
      {/*
        🔴 **산식은 `PAYOUT` 에만 붙인다** (S15P21A503-846). 위 다섯 칸이 어떻게 그 금액이
        됐는지를 말하는 표인데, 정작 곱하고 나누는 순서는 코드 주석에만 있었다
        (`PayoutQuoteLine`, `mockQuotePayout`, 컨트랙트 `_rake`).

        나머지 셋에는 이 식이 **틀린 말이 된다** — 취소는 원금이 그대로 돌아오고, 적중자 0명과
        미적중은 나눌 것이 없다. 그 셋은 바로 위 `settlementMessage` 가 이미 이유를 말한다.
      */}
      {bet.settlementType === 'PAYOUT' ? (
        <p className="mt-1 text-body-sm break-words text-n-400">
          내 베팅액 × (총 풀 − 수수료) ÷ 승자 측 풀 로 계산했어요.
        </p>
      ) : null}
      <p className="mt-1 text-body-sm text-n-400">정수 나눗셈으로 생긴 잔여분은 분배되지 않아요.</p>
      {/*
        🔴 **기록이 표의 마지막 줄이다** (사용자 지시, 2026-09-17). 해시는 온체인 근거라
        "어떻게 그 금액이 나왔나" 를 말하는 이 표의 마지막 항목으로 맞다 — 총 풀·수수료가
        서버 계산이고 해시가 그 계산이 실린 자리를 가리킨다.

        접혀 있으니 **카드에서는 안 보이고 값은 그대로다.** 줄이지 않은 66자를 그대로 두는
        대신 자리를 옮긴 것이 이 결정의 요점이다.
      */}
      <TxRecord bet={bet} />
    </details>
  )
}

/**
 * 카드에서 수령 금액을 말하는 자리는 **여기 하나다** (S15P21A503-734). 전에는 정산 표 머리에도
 * 같은 `payoutAmount` 가 찍혀 한 카드에 같은 금액이 두 번 나왔다 — 두 번 적혀 있으면 사용자는
 * 먼저 "왜 두 번인가" 를 찾는다.
 *
 * **`payoutAmount` 가 `null` 이면 줄을 그리지 않는다.** 정산 전이 그 경우이고, 그때 할 말은
 * 금액이 아니라 아래 문구다 — 여기서 `settlementAmountLabel` 을 부르면 "수령 가능액 확인할 수
 * 없음" 이 되어 값을 못 읽은 것처럼 보인다.
 */
function claimAmountLabel(bet: MyBet): string | null {
  if (bet.payoutAmount === null) return null
  // 이미 받은 건에 "수령 가능액" 이라고 쓰지 않는다. 시제가 틀린다.
  if (bet.claimStatus === 'CLAIMED') return `수령 완료액 ${formatPoint(bet.payoutAmount)} P`
  return settlementAmountLabel(bet)
}

function ClaimStatusSummary({ bet, claimLabel }: { bet: MyBet; claimLabel: string | undefined }) {
  if (bet.claimStatus === null) return null

  const amountLabel = claimAmountLabel(bet)

  return (
    /*
      🔴 **상태 배지가 여기 없다.** 모서리 칩(`CORNER_CHIP`)으로 올라갔다 — 카드마다 같은
      자리에 있어야 목록을 훑을 때 눈이 한 곳만 본다.

      남은 것은 **금액과 행동**이다. 아래 `ACTION_ROW` 가 그 둘을 한 줄 양 끝에 놓는다.
    */
    <div aria-label="수령 상태" className="space-y-2">
      {bet.claimStatus === 'PENDING_SETTLEMENT' ? (
        <p className="text-body-sm text-n-400">경기 결과가 확정되면 수령 가능 금액이 정해져요.</p>
      ) : null}

      {bet.claimStatus === 'ACCEPTED' || bet.claimStatus === 'CLAIMING' ? (
        <p className="text-body-sm text-pending">
          수령 요청을 처리하고 있어요. 온체인 반영을 기다려 주세요.
        </p>
      ) : null}

      {bet.claimStatus === 'CLAIMED' ? (
        <p className="text-body-sm text-success">
          수령 시각 {bet.claimedAt === null ? '확인할 수 없어요' : formatDateTime(bet.claimedAt)}
        </p>
      ) : null}

      {/*
        🔴 `NOTHING_TO_CLAIM` 에는 설명 문장을 두지 않는다 (사용자 지시, 2026-09-17).

        *"미적중 또는 받을 금액이 없는 정산입니다"* 가 있었는데 **정산 표 머리가 이미 같은 말을
        한다** — 게다가 그쪽은 `적중자 0명 · 미지급` / `미적중 · 미지급` 으로 **갈라서** 말하고
        이 문장은 `또는` 으로 뭉갰다. 덜 정확한 쪽을 지우고 정확한 쪽을 키웠다
        (`SettlementBreakdown` 의 `<summary>`).
      */}

      {/*
        🔴 **금액과 행동을 가운데로 모은다** (S15P21A503-734). **이 카드에서 제일 잘 보여야 할
        줄이다** (사용자 지시).

        한때 양 끝(`justify-between`)이었다 — `BettingEventCard` 의 마지막 줄이 참여 인원
        (왼쪽)과 마감(오른쪽)을 그렇게 놓기 때문이다. 그런데 **그 카드에서 양 끝인 두 값은
        서로 무관한 값**(몇 명 참여했나 / 언제 마감인가)이고, 여기 두 값은 **하나의 일**이다 —
        `2,375 P` 를 `받는다`. 떼어 놓으면 눈이 카드 폭을 한 번 건너야 하고, 위의 제목·선택지
        ·시각이 전부 가운데라 이 줄만 양 끝으로 벌어져 축이 어긋났다.

        `gap-x-4` 로 붙여 두면 금액과 버튼이 한 덩어리로 읽힌다.

        `flex-wrap` 은 375px 대비다 — 한 줄에 다 안 들어가면 버튼이 아래로 떨어지고,
        `justify-center` 라 그때도 가운데에 선다.

        금액은 `text-metric-md`(24px)로 **카드에서 가장 큰 글자**다 — 제목(`text-h3`)이 20px 라
        경기 이름보다 크다. 의도한 것이다(사용자 지시): 이 화면에 온 이유는 경기 이름을 읽는
        것이 아니라 **받을 것이 있는지 확인하는 것**이고, 그 값 옆이 카드의 유일한 라임 면이다.

        어느 상태에 버튼이 있는지는 `CLAIM_LINK_LABELS` 한 곳이 정한다. `claimStatus` 는
        서버가 준 값을 그대로 읽는다.
      */}
      {amountLabel === null && claimLabel === undefined ? null : (
        <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2 pt-1">
          {amountLabel === null ? null : (
            <p className="text-metric-md tabular-nums">{amountLabel}</p>
          )}
          {claimLabel === undefined ? null : (
            <Link
              className={
                bet.claimStatus === 'CLAIMABLE' ? CLAIM_PRIMARY_BUTTON : CLAIM_SECONDARY_BUTTON
              }
              to={claimPath(bet.eventId)}
            >
              {/* 취소 환불에 "배당" 이라고 쓰지 않는다. 받는 것이 원금이라 뜻이 다르다. */}
              {bet.settlementType === 'CANCELLED_REFUND'
                ? claimLabel.replace('배당', '환불')
                : claimLabel}
            </Link>
          )}
        </div>
      )}
    </div>
  )
}
