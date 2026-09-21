import {
  BET_EIP712_TYPES,
  EIP712_DOMAIN_NAME,
  EIP712_DOMAIN_VERSION,
  issueNonce,
  NO_WINNER_OPTION_INDEX,
} from '@app/shared'

import { ApiError } from '@/app/api/client'
import type { BetsAdapter } from '@/features/bets/adapters/betsAdapterPort'
import {
  parseBetReceipt,
  parseBetSigningDocument,
  parseMyBetsPage,
  parsePayoutQuote,
} from '@/features/bets/api/betsApi'
import type {
  BetIntentRequest,
  BetReceipt,
  BetSigningDocument,
  BetSubmitRequest,
  MyBetsPage,
  MyBetsQuery,
  PayoutQuote,
  PayoutQuoteQuery,
} from '@/features/bets/model/types'
import { readPointBalance, spendPoints } from '@/features/auth'
// 목업들이 공유하는 지난 경기 씨앗 (S15P21A503-384). 풀도 여기서 나온다 — 상세의 배당률과
// 예상 수령액이 같은 판을 봐야 한다 (S15P21A503-419).
import {
  mockEventTitle,
  mockOptionLabel,
  MOCK_OFFCHAIN_EVENT_ID,
  readMockEventPools,
} from '@/features/betting-events'
// 수령 목업이 들고 있는 현재 상태. 목록이 수령 결과를 반영하려면 필요하다.
import { readMockClaimState } from '@/features/claims'
import { getWalletStatus, targetChain } from '@/features/wallet'

/**
 * 백엔드가 mock 모드에서 쓰는 것과 **같은 자리표시자 주소**다
 * (`be/src/modules/bets/bet-signature.ts` 의 `MOCK_VERIFYING_CONTRACT`).
 *
 * mock 에는 대조할 체인이 없어서, 프론트와 백엔드가 같은 문자열만 쓰면 검증이 성립한다.
 * 끝 세 자리가 티켓 번호(185)라 서명 창에서도 가짜임이 드러난다.
 */
const MOCK_VERIFYING_CONTRACT = '0x0000000000000000000000000000000000000185'

/** 지갑이 연결돼 있지 않을 때 문서에 넣는 주소. 목업은 서명자를 대조하지 않는다. */
const MOCK_BETTOR = '0x0000000000000000000000000000000000000000'

/** 배당분으로 남기는 비율. 컨트랙트 `_rake` 의 `95 / 100` 과 같다. */
const PAYOUT_NUMERATOR = 95n
const PAYOUT_DENOMINATOR = 100n
const BASIS_POINT_SCALE = 10_000n

/**
 * 예상 수령액 산식 — **목업 전용이다. 정본은 백엔드**(`be/src/modules/bets/payout-quote.ts`).
 *
 * ## 왜 프론트에 산식이 있는가
 *
 * 규칙 1(도메인 규칙을 프론트에서 재구현하지 않는다)이 겨냥하는 것은 **운영 경로**다. 화면과
 * `httpBetsAdapter` 는 서버가 준 값을 표시만 하고 계산하지 않는다. 여기만 예외인 이유는
 * 로컬이 어댑터를 전부 `mock` 으로 띄우기 때문이다 — 목업이 숫자를 못 내면 이 기능을
 * **아무도 볼 수 없다.** 상세의 배당률 목업도 같은 이유로 같은 자리에서 계산한다
 * (`publicBettingEventsAdapter`). 담당자 확인을 거친 결정이다 (S15P21A503-419 계획서 §7-2).
 *
 * ## 백엔드에서 옮길 때 지킨 것
 *
 * **내 금액은 두 풀에 동시에 들어간다.** 하나만 더하면 실제로 존재할 수 없는 판이 된다.
 *
 * **수수료는 뺄셈으로 만든다.** `totalPool * 5 / 100` 으로 구하지 않는다 — 배당분과 수수료를
 * 각각 내리면 둘의 합이 `totalPool` 보다 작아지는 조합이 생기고(10001 → 9500 + 500 = 10000),
 * 그 1 포인트는 어느 장부에도 없는 돈이 된다.
 *
 * **곱셈을 먼저, 나눗셈은 마지막 한 번만.** 비율을 먼저 내리면 대부분 0 이 된다.
 *
 * @param totalPool 내 금액을 더하기 전 전체 풀
 * @param optionPool 내 금액을 더하기 전 그 선택지 풀
 * @param amount 걸려는 금액. 0보다 크다(`checkBetAmount` 를 통과한 값이다)
 */
function mockQuotePayout(
  totalPool: bigint,
  optionPool: bigint,
  amount: bigint,
): { expectedPayout: bigint; oddsBp: bigint } {
  const newTotalPool = totalPool + amount
  const newOptionPool = optionPool + amount

  // 적중자 0명 분기는 여기서 탈 수 없다(`amount > 0` 이라 `newOptionPool > 0`). 백엔드·
  // 컨트랙트와 같은 모양을 유지하려고 남긴다 — 나란히 두고 비교할 수 있어야 한다.
  const rake =
    newOptionPool === 0n
      ? newTotalPool
      : newTotalPool - (newTotalPool * PAYOUT_NUMERATOR) / PAYOUT_DENOMINATOR
  const netPool = newTotalPool - rake

  return {
    expectedPayout: (amount * netPool) / newOptionPool,
    oddsBp: (netPool * BASIS_POINT_SCALE) / newOptionPool,
  }
}

/**
 * `eth_signTypedData_v4` 가 요구하는 도메인 타입 정의.
 * 백엔드 `EIP712_DOMAIN_FIELDS` 와 이름·타입·순서가 같아야 한다.
 */
const EIP712_DOMAIN_FIELDS = [
  { name: 'name', type: 'string' },
  { name: 'version', type: 'string' },
  { name: 'chainId', type: 'uint256' },
  { name: 'verifyingContract', type: 'address' },
]

/** 발급하는 서명의 유효 기간(초). 백엔드 `SIGNATURE_TTL_SECONDS` 와 같다. */
const SIGNATURE_TTL_SECONDS = 600

/**
 * 내 참가 내역 목업.
 *
 * **세 참가 상태를 모두 둔다.** 하나라도 빠지면 그 배지·문구는 연동 전까지 한 번도 눌러보지
 * 못한다. 첫 줄을 이벤트 57(목록 목업의 첫 경기)의 `QUEUED` 로 둔 것은 의도다 — 시연에서
 * 그 경기에 걸고 이 화면에 오면 대기 중인 자기 베팅이 보인다.
 *
 * 정산 결과 네 가지(일반 배당·적중자 0명·취소 환불·미정산)도 각각 둔다. 40건이라
 * 20건씩 두 쪽이 된다(페이징 확인용). 시각은 호출 시점 기준 상대값이다 —
 * 고정 문자열로 두면 며칠 뒤에는 전부 옛날 기록으로 굳는다.
 */
/** 지난 기록에 섞인 다른 체인. 탐색기가 있는 체인이라 링크가 붙는지 확인할 수 있다. */
const SEPOLIA_CHAIN_ID = 11155111
const OTHER_CHAIN_EVENT_ID = '50'

function mockMyBetRows(): unknown[] {
  const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()
  const hash = (seed: string) => `0x${seed.repeat(16)}`
  const settlementFields = (
    kind:
      | 'unsettled'
      | 'payout'
      | 'no-payout'
      | 'no-winner'
      | 'cancelled-refund'
      | 'accepted'
      | 'claiming'
      | 'claimed',
    settledAt: string,
    winningOptionIndex = 1,
  ) => {
    if (kind === 'unsettled') {
      return {
        eventStatus: 'OPEN',
        winningOptionIndex: null,
        settledAt: null,
        payoutAmount: null,
        totalPool: null,
        winnerPool: null,
        rake: null,
        // 판정할 것이 없다. `false`(틀렸다)와 다른 값이다.
        isHit: null,
        claimStatus: 'PENDING_SETTLEMENT',
        claimedAt: null,
        claimTxHash: null,
      } as const
    }
    if (kind === 'payout') {
      return {
        eventStatus: 'SETTLED',
        winningOptionIndex,
        settledAt,
        payoutAmount: '2375',
        totalPool: '10000',
        winnerPool: '4000',
        rake: '500',
        isHit: true,
        claimStatus: 'CLAIMABLE',
        claimedAt: null,
        claimTxHash: null,
      } as const
    }
    if (kind === 'no-payout') {
      /*
        미적중 — 적중자는 있는데 내가 틀린 경우다. `no-winner`(적중자 0명)와 payoutAmount 도
        `isHit` 도 똑같고, **`winningOptionIndex` 가 예약 번호냐 진짜 선택지냐**로만 갈린다
        (`settlementTypeOf`).

        취소(`cancelled-refund`)만 마일리지가 없다. 원금이 그대로 돌아와 잃은 것이 없기
        때문이다 — 무승부는 돌아오지 않으므로 적립된다 (§`withMileage`).
      */
      return {
        eventStatus: 'SETTLED',
        // 내가 고른 것과 다른 선택지가 이겼다.
        winningOptionIndex: winningOptionIndex === 0 ? 1 : 0,
        settledAt,
        payoutAmount: '0',
        totalPool: '10000',
        winnerPool: '6000',
        rake: '500',
        isHit: false,
        claimStatus: 'NOTHING_TO_CLAIM',
        claimedAt: null,
        claimTxHash: null,
      } as const
    }
    if (kind === 'no-winner') {
      /*
        무승부(= 적중자 0명). 판돈 전액이 회수되므로 `rake === totalPool` 이다.

        🔴 **여기가 버그를 가리고 있던 자리다** (S15P21A503-659). 전에는
        `winningOptionIndex: null`, `isHit: null` 이었는데 **서버는 둘 다 그렇게 주지
        않는다.** 인덱서가 온체인 예약 번호를 그대로 저장하고(`be` 의 `settle.ts`),
        적중 판정은 `optionIndex === 255` 라 참가자 전원이 `false` 가 된다. 목업이 서버보다
        관대하면 화면 판정 버그가 **로컬에서만 안 보이고 실서버에서만 난다.**

        그래서 이 두 값이 `settlementTypeOf` 의 순서를 실제로 시험한다 — `NO_WINNER` 판정이
        `isHit` 분기 아래로 내려가면 이 시드가 바로 "미적중" 으로 뜬다.
      */
      return {
        eventStatus: 'SETTLED',
        winningOptionIndex: NO_WINNER_OPTION_INDEX,
        settledAt,
        payoutAmount: '0',
        totalPool: '5000',
        winnerPool: '0',
        rake: '5000',
        isHit: false,
        claimStatus: 'NOTHING_TO_CLAIM',
        claimedAt: null,
        claimTxHash: null,
      } as const
    }
    /*
      접수됐지만 아직 체인에 안 보낸 상태 (S15P21A503-693 이 만든 큐 단계).

      🔴 **시드가 없어서 버그가 숨어 있었다** (S15P21A503-734). `CLAIM_LINK_LABELS` 에
      `ACCEPTED` 가 빠져 있어 배지는 "수령 처리 중" 인데 들어갈 버튼이 없는 카드가 됐는데,
      목업이 이 상태를 한 번도 만들지 않아 로컬에서 드러나지 않았다. **목업이 서버 상태
      집합을 덜 덮으면 그만큼이 BE 붙는 날로 미뤄진다.**

      `claiming` 과 한 곳만 다르다 — 아직 안 보냈으니 `claimTxHash` 가 없다.
    */
    if (kind === 'accepted') {
      return {
        eventStatus: 'SETTLED',
        winningOptionIndex,
        settledAt,
        payoutAmount: '2375',
        isHit: true,
        claimStatus: 'ACCEPTED',
        claimedAt: null,
        claimTxHash: null,
      } as const
    }
    if (kind === 'claiming') {
      return {
        eventStatus: 'SETTLED',
        winningOptionIndex,
        settledAt,
        payoutAmount: '2375',
        isHit: true,
        claimStatus: 'CLAIMING',
        claimedAt: null,
        claimTxHash: hash('c1a2'),
      } as const
    }
    if (kind === 'claimed') {
      return {
        eventStatus: 'SETTLED',
        winningOptionIndex,
        settledAt,
        payoutAmount: '2375',
        isHit: true,
        claimStatus: 'CLAIMED',
        claimedAt: settledAt,
        claimTxHash: hash('e78f'),
      } as const
    }
    return {
      eventStatus: 'CANCELLED',
      winningOptionIndex: null,
      settledAt: null,
      payoutAmount: '2000',
      totalPool: '8000',
      winnerPool: '0',
      rake: '0',
      // 취소는 원금이 돌아올 뿐 적중이 아니다. 수령액이 양수여도 `true` 로 쓰지 않는다.
      isHit: null,
      claimStatus: 'CLAIMABLE',
      claimedAt: null,
      claimTxHash: null,
    } as const
  }

  /*
    ⚠️ **53~57 은 제목·라벨을 여기 적어 둘 수밖에 없다.** 그 번호들은 목록 목업의 인라인
    씨앗이라 `MOCK_PAST_EVENTS` 에 없고, 씨앗 파일에서 읽을 수단이 없다. 대신 **목록과
    글자가 같아야 한다** — 제목은 BE 형식 `M/D {원정} vs {홈}` 이고 선택지는 `0` 이 원정이다
    (S15P21A503-590). 52 부터는 씨앗에서 읽는다.
  */
  const rows: unknown[] = [
    {
      eventId: '57',
      eventTitle: '9/30 두산 vs LG',
      optionIndex: 0,
      optionLabel: '두산',
      amount: '3000',
      betStatus: 'QUEUED',
      createdAt: minutesAgo(1),
      betTxHash: null,
      // 아직 체인에 안 실렸다. 해시가 없으면 체인도 없다.
      chainId: null,
      rejectReason: null,
      ...settlementFields('unsettled', minutesAgo(1)),
    },
    {
      eventId: '56',
      eventTitle: '9/28 삼성 vs KIA',
      optionIndex: 1,
      optionLabel: 'KIA',
      amount: '1000',
      betStatus: 'CONFIRMED',
      createdAt: minutesAgo(45),
      betTxHash: hash('a12b'),
      chainId: targetChain.chainId,
      rejectReason: null,
      ...settlementFields('payout', minutesAgo(50)),
    },
    {
      eventId: '55',
      eventTitle: '8/20 롯데 vs 한화',
      optionIndex: 1,
      optionLabel: '한화',
      amount: '500',
      betStatus: 'REJECTED',
      createdAt: minutesAgo(120),
      betTxHash: null,
      // 거절된 베팅은 체인에 실리지 않는다.
      chainId: null,
      // @app/shared 의 REJECT_REASONS 코드다. 화면이 그 문구 맵으로 옮긴다.
      rejectReason: 'EVENT_NOT_OPEN',
      ...settlementFields('unsettled', minutesAgo(120)),
      // 거절된 베팅은 체인에 예치된 금액이 없다 — 수령 상태를 말할 자리가 아니다.
      // spread 뒤에 둔다. 앞에 두면 settlementFields 의 PENDING_SETTLEMENT 가 덮는다.
      claimStatus: null,
    },
    {
      eventId: '54',
      eventTitle: '8/14 NC vs KT',
      optionIndex: 0,
      optionLabel: 'NC',
      amount: '2000',
      betStatus: 'REJECTED',
      createdAt: minutesAgo(200),
      betTxHash: null,
      chainId: null,
      // 서버가 모르는 코드를 줄 수도 있다. 화면이 일반 문구로 떨어지는지 확인하려고 둔다.
      rejectReason: 'SOMETHING_NEW',
      ...settlementFields('unsettled', minutesAgo(200)),
      claimStatus: null,
    },
    {
      eventId: '53',
      eventTitle: '8/31 키움 vs SSG',
      optionIndex: 0,
      optionLabel: '키움',
      amount: '1500',
      betStatus: 'CONFIRMED',
      createdAt: minutesAgo(240),
      betTxHash: hash('b34c'),
      chainId: targetChain.chainId,
      rejectReason: null,
      ...settlementFields('no-winner', minutesAgo(180)),
    },
    {
      eventId: '52',
      // 52 는 `MOCK_PAST_EVENTS` 에 있다. 제목·라벨을 따로 적지 않고 씨앗에서 읽는다 —
      // 적어 두면 목록과 갈린다. 실제로 그렇게 갈려 있었다 (S15P21A503-590).
      eventTitle: mockEventTitle('52') ?? '지난 경기 #52',
      // 원정(두산)에 걸었다. `0` 이 원정이다.
      optionIndex: 0,
      optionLabel: mockOptionLabel('52', 0) ?? '원정 팀',
      amount: '2000',
      betStatus: 'CONFIRMED',
      createdAt: minutesAgo(300),
      betTxHash: hash('d56e'),
      chainId: targetChain.chainId,
      rejectReason: null,
      ...settlementFields('cancelled-refund', minutesAgo(260)),
    },
  ]

  /*
    지난 경기 (S15P21A503-384).

    **경기 하나가 확인할 경우 하나다.** 전에는 똑같은 일반 배당 15행을 채워 두었는데, 그 번호가
    이벤트 목업에 없어서 제목을 누르면 전부 404 였다. 이제 51~42 는 `mockBettingEventsAdapter`
    에 실재하고, 각 행이 서로 다른 것을 재현한다.

    수령 실패 분기(48~43)는 목록에서는 전부 `수령 가능` 으로 같아 보인다 — 갈리는 것은 수령
    화면에 들어간 뒤이고, 어느 번호가 무엇인지는 `mockClaimsAdapter` 의 표에 있다.
  */
  const pastBets: [
    string,
    'accepted' | 'claimed' | 'claiming' | 'no-payout' | 'payout' | 'unsettled',
  ][] = [
    ['51', 'no-payout'], // 0 P 인데 마일리지는 적립 (S15P21A503-338)
    ['50', 'claimed'],
    ['49', 'claiming'],
    ['48', 'payout'], // 접수 409 이미 수령
    ['47', 'payout'], // 접수 409 체인 되돌림
    ['46', 'payout'], // 접수 502 결과 불명
    ['45', 'payout'], // 폴링 상한
    ['44', 'payout'], // 발급 409 미정산
    ['43', 'payout'], // 발급 422 받을 것 없음
    ['42', 'unsettled'], // 정산 전 — 수령 화면이 폴링하지 않는 자리
    /*
      41 아래로는 **분기가 아니라 분량이다** (S15P21A503-511).

      적중률 카드를 눈으로 보려면 판정된 기록이 충분해야 한다. 위 줄까지만 두면 판정된 것이
      10건이라 공이 한 줄을 못 넘기고 퍼센트도 90% 라, 여러 줄로 접히는 모습과 중간대
      퍼센트를 한 번도 확인할 수 없다. 적중과 미적중을 섞어 62% 가 나오게 둔다.

      번호는 51 부터 한 칸씩 내려가는 자리를 이어받는다 — `eventId = 51 - index` 가 끊기면
      수령 목업의 금액 계산(`seedAmount`)이 목록과 다른 값을 말한다.
    */
    /*
      41 만 `accepted` 다 (S15P21A503-734). 채움 행에서 한 자리를 빌린다 — 42~51 은 전부 수령
      실패 분기에 배정돼 있어 하나를 빼앗으면 그 분기를 확인할 수 없게 된다.

      `payout` 이던 자리라 `isHit` 이 그대로 `true` 다 — **적중률 62% 와 공 개수가 흔들리지
      않는다.** 그게 이 자리를 고른 이유다.

      ⚠️ 41 의 **수령 화면**은 `mockClaimsAdapter` 의 `isClaimableEventId` 가 42~51 만 인정해
      "결과 대기 중" 으로 뜬다. 채움 행 전체가 원래 그렇다(두 목업은 서로를 읽지 않는다).
      여기서 확인할 것은 카드의 버튼이다.
    */
    ['41', 'accepted'],
    ['40', 'no-payout'],
    ['39', 'payout'],
    ['38', 'payout'],
    ['37', 'no-payout'],
    ['36', 'no-payout'],
    ['35', 'payout'],
    ['34', 'no-payout'],
    ['33', 'payout'],
    ['32', 'payout'],
    ['31', 'no-payout'],
    ['30', 'payout'],
    ['29', 'no-payout'],
    ['28', 'no-payout'],
    ['27', 'payout'],
    ['26', 'no-payout'],
    ['25', 'payout'],
    ['24', 'no-payout'],
    ['23', 'no-payout'],
    ['22', 'payout'],
    ['21', 'payout'],
    ['20', 'no-payout'],
    ['19', 'no-payout'],
    ['18', 'payout'],
  ]

  pastBets.forEach(([eventId, kind], index) => {
    const optionIndex = index % 2

    rows.push({
      eventId,
      // 제목·선택지는 이벤트 목업과 같은 씨앗에서 온다 — 두 화면이 다른 이름을 말하지 않는다.
      eventTitle: mockEventTitle(eventId) ?? `지난 경기 #${eventId}`,
      optionIndex,
      optionLabel: mockOptionLabel(eventId, optionIndex) ?? '홈 팀',
      amount: String(1000 + index * 100),
      betStatus: 'CONFIRMED',
      createdAt: minutesAgo(300 + index * 60),
      betTxHash: hash(String(1000 + index)),
      /*
        한 줄만 다른 체인에 둔다 (S15P21A503-399).

        설정된 체인이 로컬이면 탐색기가 없어 나머지는 해시만 보이는데, 이 줄에는 Sepolia
        탐색기 링크가 붙는다. 화면이 환경변수 하나가 아니라 **줄마다** 체인을 읽는지
        눈으로 갈라 보는 자리다. 실제로도 개발 중 체인을 오가면 이런 기록이 섞인다.
      */
      chainId: eventId === OTHER_CHAIN_EVENT_ID ? SEPOLIA_CHAIN_ID : targetChain.chainId,
      rejectReason: null,
      ...settlementFields(kind, minutesAgo(330 + index * 60), optionIndex),
    })
  })

  // 적립 규칙은 한 곳에서만 흉내 낸다 (S15P21A503-338).
  return rows.map(withMileage)
}

/**
 * 적립 마일리지를 붙인다. **BE 규칙을 그대로 옮긴 것이다** (S15P21A503-197·-291 결과 문서).
 *
 *   정산 확정(`EventSettled`) 시 그 경기의 CONFIRMED 베팅 전원에게 `floor(amount × 10 / 100)`
 *   단, **적중자 0명과 경기 취소는 적립하지 않는다** — 원금이 전액 환불되어 실제 지출이 0이고,
 *   주면 무위험 마일리지 채굴이 된다
 *
 * ⚠️ **화면은 이 계산을 하지 않는다.** 실서버에서는 서버가 준 값을 그대로 쓴다. 여기서
 * 계산하는 것은 목업이 서버 대신 값을 만들어야 해서다.
 */
/**
 * 수령 목업이 들고 있는 현재 상태를 덮어씌운다 (S15P21A503-384).
 *
 * 참가 내역 씨앗은 호출할 때마다 새로 만들어지므로 **수령한 사실을 모른다.** 그래서 수령을
 * 끝내고 목록으로 돌아가면 여전히 `수령 가능` 과 `배당 수령하기` 가 떠 있었다.
 *
 * 실서버에서는 목록도 수령 화면도 같은 `GET /users/{userId}/claims` 를 보므로 이런 어긋남이 없다.
 * 목업이 두 곳으로 나뉘어 있어서 생긴 일이고, 여기서 하나로 되돌린다.
 */
function withClaimState(row: unknown): unknown {
  const bet = row as { eventId: string }
  const claim = readMockClaimState(bet.eventId)
  if (claim === null) return row

  return {
    ...(row as Record<string, unknown>),
    claimStatus: claim.status,
    claimedAt: claim.claimedAt,
    claimTxHash: claim.claimTxHash,
    payoutAmount: claim.payoutAmount,
  }
}

/*
  🔴 **적중자 0명을 제외하지 않는다** (S15P21A503-659). 전에는
  `winningOptionIndex === null` 을 적중자 0명으로 보고 적립에서 뺐는데, 두 가지가 틀려
  있었다 — 무승부의 그 칸은 `null` 이 아니라 예약 번호이고, **서버는 무승부에도 적립한다**
  (`be` 의 `settle.ts` 가 `winnerPool === 0n` 경로에서도 `grantMileageForSettledEvent` 를
  부른다: *"적중자 0명이어도 포인트 지출이 발생했으므로 10% 적립"*).

  제외는 **취소 하나뿐**이다. 원금이 그대로 돌아와 잃은 것이 없고, 취소 핸들러는 적립을
  부르지 않는다.
*/
function withMileage(row: unknown): unknown {
  const bet = row as {
    amount: string
    betStatus: string
    eventStatus: string
    payoutAmount: string | null
  }

  const settled = bet.payoutAmount !== null
  const cancelled = bet.eventStatus === 'CANCELLED'
  const granted = bet.betStatus === 'CONFIRMED' && settled && !cancelled

  return {
    ...(row as Record<string, unknown>),
    mileageAmount: granted ? ((BigInt(bet.amount) * 10n) / 100n).toString() : null,
  }
}

/**
 * 마일리지 목업이 읽어 가는 적립 줄 (S15P21A503-400).
 *
 * **적립 규칙을 두 목업이 각자 계산하지 않게 한다.** 내 정보의 마일리지 탭과 참가 내역 행이
 * 다른 금액을 말하면, 실서버에서는 있을 수 없는 어긋남을 목업이 만들어 낸다 —
 * S15P21A503-384 가 수령 상태에서 겪은 것과 같은 종류다.
 *
 * 실서버에서는 두 화면이 각자 자기 API 를 보고, 그 값을 만드는 곳은 인덱서 하나다.
 * 여기서 참가 내역 씨앗을 정본으로 삼는 것이 그 구조에 가장 가깝다.
 *
 * `betId` 는 목업에 없다 — 참가 내역이 베팅 줄 id 를 갖지 않기 때문이다(응답에 없다).
 * 목록 화면이 쓰지 않는 값이라 `eventId` 를 그대로 채운다.
 */
export function readMockMileageGrants(): {
  id: string
  amount: string
  betId: string
  eventTitle: string
  createdAt: string
}[] {
  return mockMyBetRows()
    .map((row) => row as Record<string, unknown>)
    .filter((row) => typeof row.mileageAmount === 'string')
    .map((row) => ({
      id: String(row.eventId),
      amount: String(row.mileageAmount),
      betId: String(row.eventId),
      eventTitle: String(row.eventTitle),
      // 적립은 정산 확정 시점에 생긴다. 참가 시각이 아니다.
      createdAt: typeof row.settledAt === 'string' ? row.settledAt : String(row.createdAt),
    }))
}

/**
 * 베팅 목업.
 *
 * **서명은 진짜로 받는다.** 자리표시자 주소로나마 지갑 창이 뜨므로, 서명 거절 경로를
 * S15P21A503-333 에서 목업으로도 눌러볼 수 있다.
 *
 * 재현하는 오류는 **로컬에서 알 수 있는 것만**이다.
 *
 *   BET_ALREADY_PLACED      같은 이벤트에 두 번 (발급 단계에서 막는다 — 백엔드와 같은 자리)
 *   BET_NONCE_DUPLICATED    같은 문서로 접수를 두 번
 *   BET_INSUFFICIENT_BALANCE  목업 잔액을 넘는 금액
 *
 * `BET_EVENT_CLOSED`·`BET_AMOUNT_OUT_OF_RANGE` 는 재현하지 않는다 — 목업이 이벤트를 모르고,
 * 그 둘은 폼 검증(S15P21A503-332)이 먼저 막는 값이다.
 */
export class MockBetsAdapter implements BetsAdapter {
  private nextId = 31
  private readonly placedEventIds = new Set<string>()
  private readonly usedNonces = new Set<string>()

  async getPayoutQuote(query: PayoutQuoteQuery, signal?: AbortSignal): Promise<PayoutQuote> {
    await Promise.resolve()
    // 목업도 취소를 지킨다. 지키지 않으면 화면의 취소 처리가 연동 전까지 확인되지 않는다.
    if (signal?.aborted) throw new DOMException('요청이 취소되었습니다.', 'AbortError')

    const echo = {
      eventId: query.eventId,
      optionIndex: query.optionIndex,
      amount: query.amount,
    }

    // 온체인 경기가 아니면 체인에 물어볼 것이 없다. 실서버가 시드 데이터에서 하는 답과 같다.
    if (query.eventId === MOCK_OFFCHAIN_EVENT_ID) {
      return parsePayoutQuote({
        ...echo,
        available: false,
        expectedPayout: null,
        oddsBp: null,
        oddsBlockNumber: null,
      })
    }

    const pools = readMockEventPools(query.eventId)
    const optionPool = pools[query.optionIndex] ?? 0n
    const quote = mockQuotePayout(pools[0] + pools[1], optionPool, BigInt(query.amount))

    return parsePayoutQuote({
      ...echo,
      available: true,
      expectedPayout: quote.expectedPayout.toString(),
      oddsBp: quote.oddsBp.toString(),
      // 목업에는 체인이 없다. 자리를 비우지 않는 것은 화면이 이 칸을 받는 모양을 확인해야
      // 하기 때문이고, 값 자체에 뜻은 없다.
      oddsBlockNumber: '1',
    })
  }

  async createIntent(request: BetIntentRequest): Promise<BetSigningDocument> {
    if (this.placedEventIds.has(request.eventId)) {
      throw new ApiError('BET_ALREADY_PLACED', 409, '이미 참여한 경기입니다.')
    }
    if (BigInt(request.amount) > BigInt(readPointBalance() ?? '0')) {
      throw new ApiError('BET_INSUFFICIENT_BALANCE', 422, '포인트가 부족합니다.')
    }

    const status = await getWalletStatus()
    const nowSeconds = Math.floor(Date.now() / 1000)

    // 목업도 같은 파서를 거친다. 우회하면 연동 시점에 검증 안 된 채로 붙는다.
    return parseBetSigningDocument({
      primaryType: 'Bet',
      domain: {
        name: EIP712_DOMAIN_NAME,
        version: EIP712_DOMAIN_VERSION,
        chainId: targetChain.chainId,
        verifyingContract: MOCK_VERIFYING_CONTRACT,
      },
      // 지갑에 넘길 문서라 EIP712Domain 을 넣는다. 빼면 지갑이 도메인을 해석하지 못한다.
      types: { EIP712Domain: EIP712_DOMAIN_FIELDS, Bet: [...BET_EIP712_TYPES.Bet] },
      message: {
        // ⚠️ 요청의 eventId(DB 기본키)가 아니라 온체인 번호가 들어가는 자리다.
        // 목업에는 체인이 없어 대응표도 없으므로, 값이 다르다는 사실만 흉내 낸다.
        eventId: String(BigInt(request.eventId) + 1000n),
        bettor: status.kind === 'CONNECTED' ? status.address : MOCK_BETTOR,
        optionIndex: request.optionIndex,
        amount: request.amount,
        // 백엔드와 같은 함수로 만든다 — 자릿수·표기가 실제와 같아야 파서가 의미를 갖는다.
        nonce: issueNonce(),
        deadline: nowSeconds + SIGNATURE_TTL_SECONDS,
      },
    })
  }

  async placeBet(request: BetSubmitRequest): Promise<BetReceipt> {
    await Promise.resolve()

    if (this.usedNonces.has(request.nonce)) {
      throw new ApiError(
        'BET_NONCE_DUPLICATED',
        409,
        '이미 사용된 서명입니다. 서명 재료를 다시 받아 주세요.',
      )
    }
    if (this.placedEventIds.has(request.eventId)) {
      throw new ApiError('BET_ALREADY_PLACED', 409, '이미 참여한 경기입니다.')
    }

    const amount = BigInt(request.amount)

    /*
      실제 서버도 예약과 접수를 한 트랜잭션으로 확정한다. 목업도 순서를 같게 둔다 —
      거절 경로에서 잔액이 깎이지 않아야 한다.

      목업이 `spendPoints` 로 잔액을 빼는 것이 예약과 어긋나 보이지만, 이 필드는 백엔드의
      `availableForBet`(예약이 빠진 가용 베팅액)과 같은 값이라 화면에 보이는 결과가 같다.
      묶인 금액을 따로 들고 있는 원장은 프론트가 볼 수 없다.

      잔액의 정본은 인증 목업의 프로필이다(S15P21A503-384). 전에는 이 어댑터가 자기 카운터를
      들고 있어서 **베팅해도 내 정보 잔액이 그대로**였다.
    */
    if (!spendPoints(amount)) {
      throw new ApiError('BET_INSUFFICIENT_BALANCE', 422, '포인트가 부족합니다.')
    }
    this.usedNonces.add(request.nonce)
    this.placedEventIds.add(request.eventId)
    this.nextId += 1

    return parseBetReceipt({
      id: String(this.nextId),
      status: 'QUEUED',
      eventId: request.eventId,
      optionIndex: request.optionIndex,
      amount: request.amount,
      nonce: request.nonce,
      deadlineAt: new Date(request.deadline * 1000).toISOString(),
      // 예약이 빠진 가용 베팅액. 원장이 정본이라 여기서 다시 계산하지 않는다.
      pointBalance: readPointBalance() ?? '0',
    })
  }

  // `userId` 는 포트가 요구해서 받을 뿐 쓰지 않는다. 목업에는 계정 구분이 없다 (S15P21A503-415).
  async getMyBets(_userId: string, query: MyBetsQuery, signal?: AbortSignal): Promise<MyBetsPage> {
    await Promise.resolve()
    if (signal?.aborted) throw new DOMException('요청이 취소되었습니다.', 'AbortError')

    // 수령을 마친 건은 목록도 그 결과를 말해야 한다 (S15P21A503-384).
    const all = mockMyBetRows().map(withClaimState)
    // 상태 필터는 서버가 할 일이지만, 목업도 같은 계약을 만족해야 화면이 그대로 돈다.
    const filtered =
      query.status === undefined
        ? all
        : all.filter((row) => (row as { betStatus: string }).betStatus === query.status)
    const start = (query.page - 1) * query.size

    /*
      적중 집계는 **거른 것이 아니라 전체**에서 센다 (S15P21A503-511). 서버가 그렇게 준다 —
      상태 필터를 걸어도 전적 전체를 가리킨다. 여기서 `filtered` 를 쓰면 필터를 걸 때마다
      숫자가 흔들려 목업과 실서버가 다르게 동작한다.

      `isHit` 이 `null` 인 줄은 분모에서 빠진다 — 정산 전·취소된 경기·QUEUED·REJECTED 다.
    */
    const judged = all.filter((row) => (row as { isHit: boolean | null }).isHit !== null)
    const hitBets = judged.filter((row) => (row as { isHit: boolean | null }).isHit === true).length

    // 목업도 같은 파서를 거친다. 우회하면 연동 시점에 검증 안 된 채로 붙는다.
    return parseMyBetsPage({
      items: filtered.slice(start, start + query.size),
      page: query.page,
      size: query.size,
      totalElements: filtered.length,
      totalPages: Math.ceil(filtered.length / query.size),
      settledBets: judged.length,
      hitBets,
      // 분모가 0 이면 null 이다. 0 은 "다 틀렸다" 라서 뜻이 다르다.
      hitRate: judged.length === 0 ? null : Number((hitBets / judged.length).toFixed(4)),
    })
  }
}
