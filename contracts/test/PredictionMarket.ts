import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { time } from '@nomicfoundation/hardhat-network-helpers';
import { expect } from 'chai';
import { artifacts, ethers } from 'hardhat';
import { Interface, type InterfaceAbi, type Signer } from 'ethers';

// 헬퍼가 받는 컨트랙트 타입. `ethers.deployContract` 가 typechain 타입을 돌려주므로
// 범용 `Contract` 로 받으면 인덱스 시그니처가 없다는 이유로 타입체크가 깨진다.
import type { PredictionMarket } from '../typechain-types';

/**
 * PredictionMarket 검증.
 *
 * 두 층으로 나뉜다 (`PointToken.ts` 와 같은 구성).
 *
 *   1. **계약(ABI)** — §1~9. S15P21A503-151 이 확정한 표면을 지킨다.
 *   2. **동작** — §10~17. 쓰기 함수 6개와 조회 둘이 전부 여기 있다 —
 *      `createEvent`(§10, `-176`) · `placeBetBatch`(§11, `-184`) · 비트맵 논스(§12, `-183`) ·
 *      `settle`/`cancel`(§13, `-190`) · `claimFor`(§14, `-195`) · `withdrawFor`(§15, `-198`) ·
 *      `previewOdds`(§16, `-316`) · `previewOddsMany`(§17, `-707`).
 *
 * ABI 를 리터럴로 못 박는 것이 왜 값어치가 있나: 백엔드는 전체 ABI 를 런타임에 들고 오지
 * 않고 필요한 조각만 문자열로 선언한다(`be/.../rpc-admin-tx.adapter.ts` 의
 * `ADMIN_FUNCTIONS`, `rpc-chain.adapter.ts` 의 `WATCHED_EVENTS`). 백엔드 이미지에
 * `contracts/` 가 없기 때문이다. 그 대가로 "컨트랙트가 바뀌었는데 백엔드는 모르는" 상태가
 * 가능해진다. 여기서 값을 못 박아 그 틈을 막는다.
 *
 * 매번 새 인메모리 체인에서 돌기 때문에 `pnpm chain:node` 가 떠 있지 않아도 된다.
 */
describe('PredictionMarket', () => {
  const ABI_PATH = join(__dirname, '..', 'abi', 'PredictionMarket.json');

  /** 커밋된 ABI 파일. 백엔드가 대조하는 바로 그 파일이다. */
  function committedInterface(): Interface {
    return new Interface(
      JSON.parse(readFileSync(ABI_PATH, 'utf8')) as InterfaceAbi,
    );
  }

  // ───────────────────────────────────────────────────────────
  // 공용 테스트 벡터 — S15P21A503-192
  //
  // **백엔드와 같은 파일을 읽는다.** `be/src/indexer/handlers/settle.spec.ts` 와
  // `be/test/bet-placement.e2e-spec.ts` 가 같은 두 파일을 읽는다.
  //
  // 왜 파일이어야 하나: 정산 산식은 컨트랙트(Solidity)와 인덱서(TypeScript)에 **각각**
  // 구현되어 있고 서로를 부르지 않는다 — 인덱서는 조회 없이 로그만 본다(ADR-0002).
  // 두 식이 갈라져도 각자의 테스트는 통과하고, 화면에 뜬 금액과 지갑에 들어온 금액만
  // 달라진다. 양쪽이 하나의 정답표를 읽는 것이 그 사고를 잡는 유일한 장치다.
  //
  // ⚠️ **값을 리터럴로 옮겨 적지 말 것.** 그러면 벡터가 바뀌어도 이쪽은 옛날 값으로
  //    조용히 통과한다 — `-192` 이전이 정확히 그 상태였다.
  // ───────────────────────────────────────────────────────────

  /** 정산 벡터의 베팅 한 건. 금액은 문자열이고 `BigInt` 로 파싱한다. */
  interface BetVector {
    betId: string;
    optionIndex: number;
    amount: string;
    expectedPayout: string;
  }

  /** 정산 시나리오 하나. `winningOptionIndex` 와 `isCancelled` 는 배타적이다. */
  interface SettlementScenario {
    name: string;
    totalPool: string;
    winnerPool: string;
    rake: string;
    netPool: string;
    winningOptionIndex?: number;
    isCancelled?: boolean;
    bets: BetVector[];
    totalDistributed: string;
    dust: string;
  }

  function loadVector<T>(...segments: readonly string[]): T {
    return JSON.parse(
      readFileSync(
        join(__dirname, '..', '..', 'packages', 'test-vectors', ...segments),
        'utf8',
      ),
    ) as T;
  }

  const SETTLEMENT_VECTORS = loadVector<{
    description: string;
    scenarios: SettlementScenario[];
  }>('payout', 'settlement.json');

  /** 시나리오를 1-기반 번호로 집는다 — 벡터 파일·문서·백엔드 테스트가 쓰는 번호와 같다. */
  function scenario(number: number): SettlementScenario {
    const found = SETTLEMENT_VECTORS.scenarios[number - 1];
    if (!found) throw new Error(`공용 벡터 시나리오 ${number} 누락`);

    return found;
  }

  /** 시나리오에서 기대 지급액을 집는다. 베팅 순번은 1-기반이다. */
  function expectedPayout(scenarioNumber: number, betIndex: number): bigint {
    const bet = scenario(scenarioNumber).bets[betIndex - 1];
    if (!bet) {
      throw new Error(`시나리오 ${scenarioNumber} 의 ${betIndex}번 베팅 누락`);
    }

    return BigInt(bet.expectedPayout);
  }

  // ── 예상 배당 벡터 — S15P21A503-316 ──
  //
  // 팀별 배당률 벡터. 정산 산식 대조는 settlement.json의 시나리오 번호를 참조한다.

  interface PreviewOption {
    optionIndex: number;
    optionPool: string;
    available: boolean;
    rake: string;
    netPool: string;
    expectedOddsBp: string;
  }

  interface PreviewSnapshot {
    name: string;
    minBet: string;
    maxBet: string;
    optionCount: number;
    bets: { betId: string; optionIndex: number; amount: string }[];
    totalPool: string;
    wrongRakeIfFloored?: string;
    options: PreviewOption[];
  }

  const PREVIEW_VECTORS = loadVector<{
    returns: { order: string[] };
    snapshots: PreviewSnapshot[];
    terminalStates: {
      cases: {
        name: string;
        snapshot: string;
        state: string;
        winningOptionIndex?: number;
        options: { optionIndex: number; available: boolean }[];
      }[];
    };
    unavailableInputs: {
      cases: { name: string; eventId: string; optionIndex: number }[];
    };
    settlementConsistency: { settlementScenarioNumbers: number[] };
  }>('payout', 'preview.json');

  /** 스냅샷을 이름 첫 글자(`A`·`B`·`C`)로 집는다. 벡터 파일의 `name` 이 그 글자로 시작한다. */
  function snapshot(key: string): PreviewSnapshot {
    const found = PREVIEW_VECTORS.snapshots.find((s) =>
      s.name.startsWith(`${key} `),
    );
    if (!found) throw new Error(`예상 배당 스냅샷 ${key} 누락`);

    return found;
  }

  /** 스냅샷의 선택지를 인덱스로 집는다. */
  function snapshotOption(key: string, optionIndex: number): PreviewOption {
    const found = snapshot(key).options.find(
      (o) => o.optionIndex === optionIndex,
    );
    if (!found) throw new Error(`스냅샷 ${key} 의 선택지 ${optionIndex} 누락`);

    return found;
  }

  /** 금액 범위 경계 한 점. 양 끝은 포함이라 `accepted` 가 참인 점이 둘 있다. */
  interface AmountCase {
    name: string;
    amount: string;
    accepted: boolean;
    rejectReasonCode: string | null;
  }

  /**
   * 마감 경계 한 시점. **`chainOpen` 과 `backendOpen` 이 다를 수 있다** —
   * 컨트랙트는 온체인 마감(`closesAt`)을, 백엔드는 화면 마감
   * (`closesAt - CLOSE_MARGIN_SECONDS`)을 본다. 의도된 차이다.
   */
  interface ClosingCase {
    name: string;
    offsetFromClosesAt: number;
    chainOpen: boolean;
    backendOpen: boolean;
    chainRejectReasonCode: string | null;
  }

  const ACCEPTANCE_VECTORS = loadVector<{
    description: string;
    amountRange: {
      note: string;
      minBet: string;
      maxBet: string;
      cases: AmountCase[];
    };
    closing: {
      note: string;
      chainRule: string;
      backendRule: string;
      closeMarginSeconds: number;
      closeMarginNote: string;
      cases: ClosingCase[];
    };
  }>('betting', 'acceptance.json');

  // ── 서명 규약 거울 — S15P21A503-558 (감사 XPT-01) ──
  //
  // **여기 한 벌만 둔다.** 전에는 같은 값이 describe 마다 리터럴로 박혀 있었다 —
  // 타입 8블록, 도메인 7곳, 거절 사유 3곳. 그 리터럴은 `packages/shared` 를 손으로 옮겨
  // 적은 것이었고, 대조하는 장치가 없었다.
  //
  // 무엇이 문제였나: 이 파일은 **자기가 적은 값으로 서명해 컨트랙트에 넣어 본다.** 그래서
  // 테스트와 `.sol` 이 같기만 하면 통과한다. `packages/shared` 가 혼자 바뀌어도
  // 여기는 전부 초록이고, 실제로 깨지는 것은 BE 가 만들어 사용자에게 서명시키는 요청뿐이다
  // (`be/.../bet-signature.ts` 가 `@app/shared` 를 import 한다).
  //
  // 이제 셋이 한 줄로 묶인다.
  //
  //   packages/shared/src/eip712.ts        ← 원천. 사람이 고치는 곳
  //        ↕ packages/shared/src/eip712.spec.ts 가 같은지 단언 (be 레인)
  //   packages/test-vectors/eip712/*.json  ← 거울
  //        ↓ 아래가 그 거울로 서명한다 (contracts 레인)
  //   contracts/contracts/PredictionMarket.sol 의 typehash 가 검증한다
  //
  // ⚠️ **값을 리터럴로 옮겨 적지 말 것.** 정산 벡터에 붙은 경고와 같은 이유다 —
  //    옮겨 적는 순간 거울이 바뀌어도 이쪽은 옛 값으로 조용히 통과한다.

  /** `signTypedData` 의 types 인자 한 종류. 필드 **순서**가 typehash 를 정한다. */
  type TypeFields = { name: string; type: string }[];

  const SIGNING_VECTORS = loadVector<{
    description: string;
    domain: { name: string; version: string };
    types: { Bet: TypeFields; Claim: TypeFields; Withdraw: TypeFields };
  }>('eip712', 'signing.json');

  const DOMAIN_NAME = SIGNING_VECTORS.domain.name;
  const DOMAIN_VERSION = SIGNING_VECTORS.domain.version;

  const BET_TYPES = { Bet: SIGNING_VECTORS.types.Bet };
  const CLAIM_TYPES = { Claim: SIGNING_VECTORS.types.Claim };
  const WITHDRAW_TYPES = { Withdraw: SIGNING_VECTORS.types.Withdraw };

  const REJECT_REASON_VECTORS = loadVector<{
    description: string;
    reasons: { reason: number; code: string }[];
  }>('eip712', 'reject-reasons.json');

  /**
   * 거절 사유 코드 → 온체인 uint8. `BetRejected(bettor, nonce, reason)` 의 셋째 인자다.
   *
   * 컨트랙트를 `packages/shared` 의 표에 맞춘 것이 `-184` 의 결정이고
   * (`RejectReason` enum), 인덱서는 같은 번호를 `rejectReasonFromNumber` 로 조회한다.
   * 표에는 9개가 있지만 배치 거절로 방출되는 것은 1~7 이다 — 8·9 는 `claimFor` 의 revert 다.
   */
  const REASON: Record<string, number> = Object.fromEntries(
    REJECT_REASON_VECTORS.reasons.map(({ code, reason }) => [code, reason]),
  );

  /**
   * 배포 헬퍼. constructor 인자 3개가 S15P21A503-173 에서 생겼다.
   *
   * 토큰 주소 자리에 임의 주소를 넣는다 — 이 컨트랙트는 아직 토큰을 **호출하지 않는다**
   * (저장만 한다). 실제 토큰과 이어지는 것은 `scripts/deploy-local.ts` 이고,
   * 호출은 `-184`·`-195`·`-198` 이 구현한다.
   */
  async function deployMarket() {
    const [admin, relayer, token] = await ethers.getSigners();

    return ethers.deployContract('PredictionMarket', [
      token!.address,
      admin!.address,
      relayer!.address,
    ]);
  }

  // ───────────────────────────────────────────────────────────
  // 1. 커밋된 ABI 가 최신인가
  //
  // 이걸 먼저 두는 이유: 이 테스트가 깨진 상태에서 아래 테스트들이 통과해도
  // 의미가 없다. `.sol` 만 고치고 `export-abi` 를 잊은 커밋을 잡는다.
  // ───────────────────────────────────────────────────────────

  it('abi/PredictionMarket.json 이 컴파일 산출물과 같다', async () => {
    const { abi } = await artifacts.readArtifact('PredictionMarket');
    const committed = JSON.parse(readFileSync(ABI_PATH, 'utf8')) as unknown;

    // 깨졌다면 `pnpm --filter contracts export-abi` 를 돌리면 된다.
    expect(committed).to.deep.equal(
      abi,
      'abi/PredictionMarket.json 이 낡았다. pnpm --filter contracts export-abi 를 실행하라.',
    );
  });

  // ───────────────────────────────────────────────────────────
  // 2. 관리자 함수 셀렉터 — S15P21A503-153 이 백엔드에 박아 둔 값과 같아야 한다
  //
  // -153 은 이 티켓을 기다리면 -177·-191 까지 밀리는 상황이라 시그니처를
  // **추정해서** 선언하고 먼저 진행했다(MR !67, 머지 완료).
  // 아래 세 값은 그 추정치이고, `rpc-admin-tx.adapter.spec.ts` 에도 같은 값이 있다.
  //
  // 셀렉터는 keccak256(시그니처) 의 앞 4바이트다. 인자 타입이 하나만 달라도 값이 바뀐다.
  // ───────────────────────────────────────────────────────────

  const ADMIN_SELECTORS: Record<string, string> = {
    'createEvent(bytes32,uint64,uint8,uint256,uint256)': '0xb1dadca5',
    'settle(uint256,uint8)': '0xf0d82e27',
    'cancel(uint256)': '0x40e58ee5',
  };

  Object.entries(ADMIN_SELECTORS).forEach(([sighash, selector]) => {
    it(`${sighash} 의 셀렉터가 ${selector} 다`, () => {
      const fragment = committedInterface().getFunction(sighash);

      expect(fragment).to.not.equal(null);
      expect(fragment?.selector).to.equal(selector);
    });
  });

  // ───────────────────────────────────────────────────────────
  // 3. 함수 표면 — 이름·시그니처·stateMutability 전체 고정
  //
  // stateMutability 를 함께 고정하는 이유가 중요하다. 그것은 **JSON ABI 의 일부**이고,
  // ethers 는 `view`/`pure` 로 선언된 함수를 트랜잭션이 아니라 `eth_call` 로 보낸다.
  // 즉 셀렉터가 맞아도 mutability 가 틀리면 목 어댑터가 조용히 다르게 동작한다.
  // 컴파일러가 자리에 따라 "pure 로 좁혀라" 고 권하는데, 그 권유를 따르면 여기서 깨진다.
  // ───────────────────────────────────────────────────────────

  const FUNCTIONS: Record<string, string> = {
    'createEvent(bytes32,uint64,uint8,uint256,uint256)': 'nonpayable',
    'settle(uint256,uint8)': 'nonpayable',
    'cancel(uint256)': 'nonpayable',
    'placeBetBatch((uint256,address,uint8,uint256,uint256,uint64,bytes)[])':
      'nonpayable',
    'claimFor(uint256,address,uint256,uint64,bytes)': 'nonpayable',
    'withdrawFor(address,uint256,uint256,uint64,bytes)': 'nonpayable',
    'isNonceUsed(address,uint256)': 'view',
    // 권한·의존 주소 조회 — S15P21A503-173 이 추가했다 (`-159` 에서 이관된 항목).
    // 배포 스크립트가 권한 연결을 검증하려면 읽을 수단이 있어야 한다.
    'token()': 'view',
    'admin()': 'view',
    'relayer()': 'view',
    // 예상 배당 조회 — S15P21A503-316. `-151` 이 확정한 표면을 **처음으로 늘린 항목**이다.
    // 아래 개수 고정이 10 → 11 이 된 이유이고, 그 잠금이 노린 것(조회 헬퍼가 슬쩍 늘어나는
    // 것)과 이번 추가는 다르다 — **백엔드가 기대는 것이 목적**이다 (`-317` 이 이 값을 내려준다).
    'previewOdds(uint256,uint8)': 'view',
    // 수수료 회수 — S15P21A503-557 (ADR-0012). 감사 `PM-01` 이 지적한 "마켓에 쌓이는 돈을
    // 꺼낼 경로가 없다" 를 해소한다. 11 → 12 가 된 이유다. 조회 헬퍼가 아니라 **관리자
    // 쓰기 경로**이므로 위 잠금의 취지에 어긋나지 않는다.
    'sweepRake(address)': 'nonpayable',
    // 배당률 묶음 조회 — S15P21A503-707 (ADR-0017). 12 → 13 이 된 이유다.
    //
    // 🔴 **이것은 위 잠금이 막으려던 "조회용 헬퍼가 슬쩍 느는 것" 에 정확히 해당한다.**
    // 그럼에도 통과시키는 이유는 `previewOdds`(`-316`) 때와 같다 — **백엔드가 기대는 것이
    // 목적**이고, 그 기댐이 감사 `CHN-10` 이 지목한 결함(목록 한 쪽에 eth_call N건)의
    // 유일한 근본 해법이기 때문이다. 판단 근거는 ADR-0017 에 있다.
    //
    // 새 표면은 **함수 하나뿐**이다. 입력을 두 배열이 아니라 구조체 배열로 받아 길이
    // 불일치 검증과 그에 딸린 `error` 를 없앴다 (ADR-0017 §기각한 대안).
    'previewOddsMany((uint256,uint8)[])': 'view',
    // ERC-5267 도메인 조회 — S15P21A503-713. 13 → 14 가 된 이유다.
    //
    // **우리가 더한 함수가 아니다.** OpenZeppelin `EIP712` 를 상속하면 그것이 구현하는
    // `IERC5267` 이 이 함수를 요구한다. 빼려면 OZ `EIP712` 를 안 쓰는 수밖에 없고,
    // 그러면 도메인 분리자 구현이 저장소에 두 벌로 남는다 — 이 티켓이 없애려던 것이다.
    //
    // 위 잠금("조회용 헬퍼가 슬쩍 느는 것")의 취지에 어긋나지 않는다. 백엔드가 기대는
    // 함수가 아니고 우리 도메인 값을 하나도 노출하지 않는다 — 지갑·서명 도구가 도메인을
    // 스스로 읽게 하는 표준 조회일 뿐이다.
    'eip712Domain()': 'view',
  };

  it('external 함수는 계획한 14개뿐이다', () => {
    const found: string[] = [];
    committedInterface().forEachFunction((f) => found.push(f.format('sighash')));

    // 초과도 실패시킨다. 조회용 헬퍼가 슬쩍 늘면 백엔드가 그것에 기대기 시작한다.
    expect(found.sort()).to.deep.equal(Object.keys(FUNCTIONS).sort());
  });

  Object.entries(FUNCTIONS).forEach(([sighash, mutability]) => {
    it(`${sighash} 의 stateMutability 가 ${mutability} 다`, () => {
      expect(
        committedInterface().getFunction(sighash)?.stateMutability,
      ).to.equal(mutability);
    });
  });

  // ───────────────────────────────────────────────────────────
  // 4. 이벤트 8종 — topicHash 고정
  //
  // 인덱서는 topic0 으로 로그를 골라 받는다. 이벤트 시그니처가 바뀌면 topic0 이
  // 바뀌고, 인덱서는 **에러 없이** 아무 로그도 받지 못한다. 조용한 실패라서
  // 리터럴로 못 박는 값어치가 가장 큰 곳이다.
  //
  // indexed 여부는 시그니처에 들어가지 않으므로 topicHash 로는 잡히지 않는다.
  // 그래서 아래 5번에서 따로 본다.
  // ───────────────────────────────────────────────────────────

  // 이 값들은 develop 의 be/src/clients/chain/watched-events.ts 와 같은 원천
  // (Phase 0 합의 가이드 D1)에서 나왔다. rpc-chain.adapter.spec.ts 의 FROZEN_TOPIC0 과
  // 대조해 전부 일치하는 것을 확인했다 — 어느 한쪽이 바뀌면 그쪽 테스트가 먼저 깨진다.
  const EVENT_TOPICS: Record<string, string> = {
    'EventCreated(uint256,bytes32,uint64,uint8,uint256,uint256)':
      '0xe14b7e8329ada7dd8d79ef7726e5a4c080af9c4c0f1ffa2dbf0909f8cb0375a8',
    'BetPlaced(uint256,address,uint8,uint256,uint256)':
      '0xbfcd8f4e47cc529f86cdc7eab8fb80e015a298e021fcaee72df1f76dd57cf487',
    'BetRejected(address,uint256,uint8)':
      '0x53c50020be48a1e8238c11cc7cdf97dc9cd401b6f35f0136abd8d93f9669e5b4',
    'EventSettled(uint256,uint8,uint256,uint256,uint256)':
      '0x6b978324d7d0c11d42767c875544ad834f704d4f86a36a659424b71f66dbaaad',
    'EventCancelled(uint256)':
      '0xdc3cb569b066460f4a22dffa05317bdcce5d3826382ed49a21f13e5fa2063d39',
    'Claimed(uint256,address,uint256)':
      '0x4ec90e965519d92681267467f775ada5bd214aa92c0dc93d90a5e880ce9ed026',
    'Refunded(uint256,address,uint256)':
      '0x7ca5472b7ea78c2c0141c5a12ee6d170cf4ce8ed06be3d22c8252ddfc7a6a2c4',
    'Withdrawn(address,uint256,uint256)':
      '0x92ccf450a286a957af52509bc1c9939d1a6a481783e142e41e2499f0bb66ebc6',
    // 수수료 회수 — S15P21A503-557 (ADR-0012). 인덱서가 아직 구독하지 않는다.
    // 회수는 사용자 잔액을 바꾸지 않아 프로젝션에 반영할 것이 없기 때문이다.
    'RakeSwept(address,uint256)':
      '0x7e46a54c7b8433736a8a6fd016b7cb9f64120d933791ca28c6cd0f084f84f1c0',
  };

  /**
   * 상속받은 표준 이벤트. **우리 도메인 이벤트가 아니다.**
   *
   * S15P21A503-713 이 OpenZeppelin `EIP712` 를 상속하면서 `IERC5267` 의 선언이
   * 따라 들어왔다. OZ 는 이것을 **한 번도 emit 하지 않는다** — 도메인을 이루는 값
   * (name·version·chainId·verifyingContract)이 전부 immutable 이라 바뀔 일이 없다.
   *
   * 그래서 인덱서가 받을 로그는 늘지 않는다. 아래 개수 고정이 지키려는 것은
   * "도메인 이벤트가 소리 없이 느는 것" 이고, 이것은 그 대상이 아니다.
   */
  const INHERITED_EVENTS: readonly string[] = ['EIP712DomainChanged()'];

  it('도메인 이벤트는 9종뿐이다', () => {
    const found: string[] = [];
    committedInterface().forEachEvent((e) => found.push(e.format('sighash')));

    expect(
      found.filter((sighash) => !INHERITED_EVENTS.includes(sighash)).sort(),
    ).to.deep.equal(Object.keys(EVENT_TOPICS).sort());
  });

  it('상속받은 표준 이벤트는 선언한 것뿐이다', () => {
    // 위 필터가 **면제 목록으로 자라지 않게** 잠근다. OZ 를 올렸을 때 새 표준 이벤트가
    // 따라 들어오면 여기서 먼저 걸린다 — 필터가 조용히 그것까지 덮으면 안 된다.
    const found: string[] = [];
    committedInterface().forEachEvent((e) => found.push(e.format('sighash')));

    expect(
      found.filter((sighash) => !(sighash in EVENT_TOPICS)).sort(),
    ).to.deep.equal([...INHERITED_EVENTS].sort());
  });

  Object.entries(EVENT_TOPICS).forEach(([sighash, topicHash]) => {
    it(`${sighash} 의 topic0 이 고정값과 같다`, () => {
      expect(committedInterface().getEvent(sighash)?.topicHash).to.equal(
        topicHash,
      );
    });
  });

  // ───────────────────────────────────────────────────────────
  // 5. indexed 배치
  //
  // indexed 는 topicHash 에 반영되지 않는다. 그런데 틀리면 디코딩이 조용히 어긋난다 —
  // 값이 topics 로 갈지 data 로 갈지가 달라지기 때문이다.
  // (`rpc-chain.adapter.spec.ts` 가 커밋된 ABI 와 대조하며 같은 이유로 같은 검사를 한다)
  // ───────────────────────────────────────────────────────────

  const INDEXED: Record<string, string[]> = {
    EventCreated: ['eventId'],
    BetPlaced: ['eventId', 'bettor'],
    // eventId 가 없다 — 서명 검증 전에 거절되는 항목은 대상 이벤트를 신뢰할 수 없다.
    BetRejected: ['bettor'],
    EventSettled: ['eventId'],
    EventCancelled: ['eventId'],
    Claimed: ['eventId', 'user'],
    Refunded: ['eventId', 'user'],
    Withdrawn: ['user'],
    // 수령 주소별로 걸러 볼 수 있어야 한다 — eventId 가 없어 다른 축이 없다.
    RakeSwept: ['to'],
  };

  Object.entries(INDEXED).forEach(([name, indexedNames]) => {
    it(`${name} 의 indexed 인자가 [${indexedNames.join(', ')}] 다`, () => {
      const actual = committedInterface()
        .getEvent(name)
        ?.inputs.filter((input) => input.indexed)
        .map((input) => input.name);

      expect(actual).to.deep.equal(indexedNames);
    });
  });

  // ───────────────────────────────────────────────────────────
  // 6. 커스텀 에러 — S15P21A503-153 코멘트 2번이 요청한 항목
  //
  // "관리자 권한 실패를 지금은 REVERTED 하나로 뭉쳐서 detail 에 사유 문자열만 담고
  // 있습니다. 사유 문자열이나 커스텀 에러가 확정되면 AdminTxFailure 에 NOT_ADMIN 을
  // 쪼개겠습니다." → 커스텀 에러로 확정했고, 그 셀렉터를 여기서 고정한다.
  //
  // 전체 목록을 고정하지 않는다. 후속 티켓이 구현하면서 에러를 **추가**하는 것은
  // 정상이고, 그때마다 이 테스트를 고치게 만들면 테스트가 방해물이 된다.
  // 백엔드가 실제로 분기할 값만 못 박는다.
  // ───────────────────────────────────────────────────────────

  const ERROR_SELECTORS: Record<string, string> = {
    'NotAdmin()': '0x7bfa4b9f',
    'NotRelayer()': '0xc64891a5',
    'NonceAlreadyUsed()': '0x1fb09b80',
    'SignatureExpired()': '0x0819bdcd',
    'AlreadyClaimed()': '0x646cf558',
  };

  Object.entries(ERROR_SELECTORS).forEach(([sighash, selector]) => {
    it(`error ${sighash} 의 셀렉터가 ${selector} 다`, () => {
      expect(committedInterface().getError(sighash)?.selector).to.equal(
        selector,
      );
    });
  });

  // ───────────────────────────────────────────────────────────
  // 7. 완료 기준 — "B가 ABI만으로 목 어댑터를 만들 수 있다"
  // ───────────────────────────────────────────────────────────

  it('커밋된 ABI 만으로 인코딩·디코딩이 성립한다', () => {
    const iface = committedInterface();

    // 관리자 경로: 인자를 실어 calldata 를 만들 수 있어야 한다.
    const calldata = iface.encodeFunctionData('settle', [1n, 2]);
    expect(calldata.slice(0, 10)).to.equal('0xf0d82e27');
    expect(iface.decodeFunctionData('settle', calldata)[0]).to.equal(1n);

    // 릴레이어 경로: 구조체 배열이 인코딩돼야 목 릴레이어를 만들 수 있다.
    // 이 한 줄이 통과하지 않으면 -186(배치 릴레이어)이 시작할 수 없다.
    expect(
      iface.encodeFunctionData('placeBetBatch', [
        [
          {
            eventId: 1n,
            bettor: ethers.ZeroAddress,
            optionIndex: 0,
            amount: 1_000n,
            nonce: 7n,
            deadline: 1_800_000_000n,
            signature: '0x00',
          },
        ],
      ]),
    ).to.be.a('string');

    // 인덱서 경로: 로그를 디코딩할 수 있어야 한다.
    const created = iface.getEvent('EventCreated');
    expect(created).to.not.equal(null);
    const encodedLog = iface.encodeEventLog(created!, [
      1n,
      ethers.id('meta'),
      1_800_000_000n,
      2,
      1_000n,
      10_000n,
    ]);
    const decoded = iface.decodeEventLog(
      created!,
      encodedLog.data,
      encodedLog.topics,
    );
    expect(decoded.optionCount).to.equal(2n);

    // 정산 로그: 인덱서가 산식에 쓸 값 셋을 다 꺼낼 수 있어야 한다.
    const settled = iface.getEvent('EventSettled');
    expect(settled).to.not.equal(null);
    const settledLog = iface.encodeEventLog(settled!, [
      1n,
      1,
      100_000n,
      40_000n,
      5_000n,
    ]);
    const settledArgs = iface.decodeEventLog(
      settled!,
      settledLog.data,
      settledLog.topics,
    );
    expect(settledArgs.totalPool).to.equal(100_000n);
    expect(settledArgs.winnerPool).to.equal(40_000n);
    expect(settledArgs.rake).to.equal(5_000n);
  });

  // ───────────────────────────────────────────────────────────
  // 8. 스텁은 더 이상 없다
  //
  // `cancel`·`claimFor`·`withdrawFor` 를 `NotImplemented` 로 부르던 자리다.
  // `-190`·`-195`·`-198` 이 셋을 차례로 구현하면서 **마지막 스텁이 사라졌고**,
  // 그와 함께 `_stub()`·`error NotImplemented()` 도 컨트랙트에서 제거됐다.
  // 그 사실은 §1(ABI 대조)과 §3(함수 10개 고정)이 지킨다 — 없는 에러를 쓰는 코드가
  // 남아 있으면 컴파일이 안 되고, 표면이 바뀌면 §1 이 먼저 깨진다.
  // ───────────────────────────────────────────────────────────

  it('isNonceUsed 는 아무것도 쓰이지 않은 컨트랙트에서 전부 false 다', async () => {
    const market = await deployMarket();
    const [signer] = await ethers.getSigners();

    // 비트맵은 순서를 요구하지 않는다. 큰 값·작은 값 모두 조회만은 성립해야 한다.
    expect(await market.isNonceUsed(signer!.address, 0n)).to.equal(false);
    expect(await market.isNonceUsed(signer!.address, 255n)).to.equal(false);
    expect(await market.isNonceUsed(signer!.address, 2n ** 255n)).to.equal(
      false,
    );
  });

  // ───────────────────────────────────────────────────────────
  // 9. 권한·의존 주소 — S15P21A503-173 (`-159` 에서 이관된 항목 3)
  //
  // 저장만 확인한다. 이 주소들로 **판정하는** 코드는 아직 없다 —
  // `onlyAdmin`·`onlyRelayer` 와 토큰 호출은 후속 티켓의 몫이다.
  // ───────────────────────────────────────────────────────────

  it('constructor 가 token·admin·relayer 를 저장한다', async () => {
    const [admin, relayer, token] = await ethers.getSigners();
    const market = await deployMarket();

    expect(await market.token()).to.equal(token!.address);
    expect(await market.admin()).to.equal(admin!.address);
    expect(await market.relayer()).to.equal(relayer!.address);
  });

  it('세 인자 중 하나라도 0 주소면 배포를 거부한다', async () => {
    const [admin, relayer, token] = await ethers.getSigners();
    const factory = await ethers.getContractFactory('PredictionMarket');

    // 0 주소가 들어가면 그 경로는 영구히 죽는다 — immutable 이라 고칠 수 없고,
    // 컨트랙트를 다시 배포해야 한다. 그래서 배포 시점에 막는다.
    for (const args of [
      [ethers.ZeroAddress, admin!.address, relayer!.address],
      [token!.address, ethers.ZeroAddress, relayer!.address],
      [token!.address, admin!.address, ethers.ZeroAddress],
    ]) {
      await expect(
        factory.deploy(args[0]!, args[1]!, args[2]!),
      ).to.be.revertedWithCustomError(factory, 'ZeroAddress');
    }
  });

  // ───────────────────────────────────────────────────────────
  // 10. createEvent 동작 — S15P21A503-176
  //
  // 여기부터는 계약이 아니라 **본문**을 본다. 티켓 완료 기준 셋을 그대로 따라간다.
  //
  //   ① 표시 문자열을 올리지 않고 해시만 커밋한다  → 10-1
  //   ② 관리자만 호출할 수 있다                   → 10-3
  //   ③ 생성 로그에 선택지 개수가 포함된다         → 10-2
  // ───────────────────────────────────────────────────────────

  describe('createEvent (S15P21A503-176)', () => {
    const META = ethers.id('두산 베어스 vs LG 트윈스');
    const OPTIONS = 2;
    const MIN = 1_000n;
    const MAX = 10_000n;

    /**
     * 마감은 미래여야 한다. 지금 블록 시각에서 1시간 뒤로 잡는다.
     *
     * 리터럴(`1800000000`)을 쓰지 않는 이유는 그 값이 언젠가 과거가 되어
     * 테스트가 **날짜 때문에** 깨지기 때문이다.
     */
    async function futureClosesAt(): Promise<bigint> {
      const block = await ethers.provider.getBlock('latest');

      return BigInt(block!.timestamp) + 3_600n;
    }

    // ── 10-1. 완료 기준 ① — 표시 문자열이 올라갈 자리가 없다 ──
    //
    // 동작이 아니라 표면으로 지킨다. 나중에 누가 "제목도 같이 올리자" 며 인자를
    // 더하면 여기서 깨진다. 그 순간 metadataHash 설계 전체가 무의미해지므로
    // 조용히 지나가면 안 된다.

    it('createEvent 인자와 EventCreated 로그에 문자열 타입이 없다', () => {
      const iface = committedInterface();

      const inputTypes = [
        ...iface.getFunction('createEvent')!.inputs,
        ...iface.getEvent('EventCreated')!.inputs,
      ].map((input) => input.type);

      expect(inputTypes).to.not.include('string');
      // 가변 길이 bytes 도 문자열을 실어 나를 수 있다. bytes32 는 해시라 통과한다.
      expect(inputTypes).to.not.include('bytes');
    });

    // ── 10-2. 완료 기준 ③ — 로그에 선택지 개수가 실린다 ──

    it('관리자가 부르면 EventCreated 를 인자 그대로 발행한다', async () => {
      const market = await deployMarket();
      const closesAt = await futureClosesAt();

      // optionCount 를 포함해 6개 값을 전부 대조한다. 인덱서는 이 로그만 보고
      // betting_events 한 줄과 betting_options 를 optionCount 만큼 만든다.
      await expect(market.createEvent(META, closesAt, OPTIONS, MIN, MAX))
        .to.emit(market, 'EventCreated')
        .withArgs(1n, META, closesAt, OPTIONS, MIN, MAX);
    });

    it('반환값이 로그의 eventId 와 같다', async () => {
      const market = await deployMarket();
      const closesAt = await futureClosesAt();

      // 반환값은 **트랜잭션으로 부르면 호출자에게 오지 않는다** — 영수증에는 로그만 남는다.
      // 읽을 수 있는 것은 다른 컨트랙트와 `eth_call`(= staticCall) 뿐이다.
      // 그래서 이 테스트가 지키는 것은 "미리 떠본 값과 실제 로그가 같다" 는 성질이고,
      // 백엔드가 eventId 를 얻는 경로는 어디까지나 로그다 (결과 문서 §4-3-1).
      const returned = await market.createEvent.staticCall(
        META,
        closesAt,
        OPTIONS,
        MIN,
        MAX,
      );

      await expect(market.createEvent(META, closesAt, OPTIONS, MIN, MAX))
        .to.emit(market, 'EventCreated')
        .withArgs(returned, META, closesAt, OPTIONS, MIN, MAX);
    });

    it('eventId 는 1부터 1씩 늘어난다', async () => {
      const market = await deployMarket();
      const closesAt = await futureClosesAt();

      // 0 을 쓰지 않는다 — uint256 의 기본값과 겹치면 "없는 이벤트" 와
      // "0번 이벤트" 가 구분되지 않는다.
      for (const expected of [1n, 2n, 3n]) {
        await expect(market.createEvent(META, closesAt, OPTIONS, MIN, MAX))
          .to.emit(market, 'EventCreated')
          .withArgs(expected, META, closesAt, OPTIONS, MIN, MAX);
      }
    });

    // ── 10-3. 완료 기준 ② — 관리자만 ──

    it('관리자가 아니면 NotAdmin 으로 되돌린다', async () => {
      const market = await deployMarket();
      const closesAt = await futureClosesAt();
      const [, relayer, , outsider] = await ethers.getSigners();

      // 릴레이어도 막힌다. 대납 경로와 관리자 경로는 다른 권한이다.
      for (const signer of [relayer!, outsider!]) {
        await expect(
          market
            .connect(signer)
            .createEvent(META, closesAt, OPTIONS, MIN, MAX),
        ).to.be.revertedWithCustomError(market, 'NotAdmin');
      }
    });

    it('권한 실패는 이벤트를 만들지 않는다', async () => {
      const market = await deployMarket();
      const closesAt = await futureClosesAt();
      const [, relayer] = await ethers.getSigners();

      await expect(
        market.connect(relayer!).createEvent(META, closesAt, OPTIONS, MIN, MAX),
      ).to.be.revertedWithCustomError(market, 'NotAdmin');

      // 되돌렸으므로 카운터가 늘지 않았어야 한다 — 다음 이벤트가 1번이다.
      await expect(market.createEvent(META, closesAt, OPTIONS, MIN, MAX))
        .to.emit(market, 'EventCreated')
        .withArgs(1n, META, closesAt, OPTIONS, MIN, MAX);
    });

    // ── 10-4. 입력 검증 ──
    //
    // 전부 "이 값으로 만들어지면 그 이벤트는 영영 쓸모없다" 는 경우다.
    // 로그는 되돌릴 수 없고 컨트랙트에 수정 함수가 없다(ADR-0002).

    it('마감이 과거면 InvalidClosesAt 으로 되돌린다', async () => {
      const market = await deployMarket();
      const block = await ethers.provider.getBlock('latest');
      const now = BigInt(block!.timestamp);

      // 같은 초도 거부한다 — 트랜잭션이 실릴 블록은 반드시 그보다 뒤다.
      for (const closesAt of [0n, now - 1n, now]) {
        await expect(
          market.createEvent(META, closesAt, OPTIONS, MIN, MAX),
        ).to.be.revertedWithCustomError(market, 'InvalidClosesAt');
      }
    });

    it('선택지가 2개 미만이면 InvalidOptionCount 로 되돌린다', async () => {
      const market = await deployMarket();
      const closesAt = await futureClosesAt();

      for (const optionCount of [0, 1]) {
        await expect(
          market.createEvent(META, closesAt, optionCount, MIN, MAX),
        ).to.be.revertedWithCustomError(market, 'InvalidOptionCount');
      }

      // 2 는 통과한다. 상한은 두지 않았다 — uint8 의 255 가 자연 상한이고
      // 그보다 좁히는 정책이 기획에 없다.
      await expect(market.createEvent(META, closesAt, 2, MIN, MAX)).to.emit(
        market,
        'EventCreated',
      );
      await expect(market.createEvent(META, closesAt, 255, MIN, MAX)).to.emit(
        market,
        'EventCreated',
      );
    });

    it('베팅 범위가 성립하지 않으면 InvalidBetRange 로 되돌린다', async () => {
      const market = await deployMarket();
      const closesAt = await futureClosesAt();

      for (const [min, max] of [
        [0n, MAX], // 0 포인트 베팅이 허용된다
        [0n, 0n],
        [MAX, MIN], // 어떤 금액도 범위를 통과할 수 없다
      ] as const) {
        await expect(
          market.createEvent(META, closesAt, OPTIONS, min, max),
        ).to.be.revertedWithCustomError(market, 'InvalidBetRange');
      }

      // 최소 = 최대(정액 베팅)는 성립한다. 막을 이유가 없다.
      await expect(
        market.createEvent(META, closesAt, OPTIONS, MIN, MIN),
      ).to.emit(market, 'EventCreated');
    });
  });

  // ───────────────────────────────────────────────────────────
  // 11. placeBetBatch 동작 — S15P21A503-184
  //
  // 여기부터는 **토큰이 실제로 움직인다.** 위쪽 `deployMarket()` 은 토큰 자리에 임의
  // 주소를 넣으므로 예치를 확인할 수 없다. 그래서 `PointToken` 을 함께 배포하고
  // `setMarket` 으로 이어 주는 헬퍼를 따로 둔다 (`deployWired`).
  //
  // 티켓 완료 기준을 그대로 따라간다.
  //
  //   ① 서명 묶음을 받아 항목별로 검증한다        → 11-4 · 11-5
  //   ② 통과분만 예치한다                        → 11-2
  //   ③ 한 건이 실패해도 되돌리지 않는다          → 11-3
  //   ④ 마감·금액 범위·중복 참가·잔액 부족을
  //      각각 사유 코드로 구분한다                → 11-4
  //
  // 여기에 ADR-0006 §결과 3 이 요구한 만료 거부(11-5)가 더해진다.
  // ───────────────────────────────────────────────────────────

  describe('placeBetBatch (S15P21A503-184)', () => {
    // EIP-712 도메인·타입과 거절 사유 번호는 파일 맨 위의 공용 거울 한 벌을 쓴다
    // (`DOMAIN_NAME` · `BET_TYPES` · `REASON` — S15P21A503-558).

    const META = ethers.id('두산 베어스 vs LG 트윈스');
    const OPTIONS = 2;
    const MIN = 1_000n;
    const MAX = 10_000n;
    /** 넉넉히 발행해 둔다. 잔액 부족은 `poor` 계정으로 따로 만든다. */
    const MINTED = 100_000n;
    /** 잔액 부족 계정. MIN 보다 적게 갖는다 — 금액 범위는 통과하고 잔액에서 걸린다. */
    const POOR_BALANCE = 500n;

    /** 서명 대상. `BET_TYPES` 와 필드가 일대일로 맞는다 (signature 는 서명 대상이 아니다). */
    type BetFields = {
      eventId: bigint;
      bettor: string;
      optionIndex: number;
      amount: bigint;
      nonce: bigint;
      deadline: bigint;
    };

    /**
     * 배포 + 권한 연결 + 발행까지 끝낸 상태를 만든다.
     *
     * 계정 배정은 `scripts/deploy-local.ts` · `PointToken.ts` 와 같다 —
     * #0 관리자(= 민터), #1 릴레이어, #2 이후 일반 사용자.
     *
     * `setMarket` 을 부르지 않으면 `transferFrom` 이 `NotMarket` 으로 되돌고
     * **배치 전체가 무효가 된다.** 실제 배포 순서(①②③)를 그대로 따른다.
     */
    async function deployWired() {
      const [admin, relayer, alice, bob, poor] = await ethers.getSigners();

      const token = await ethers.deployContract('PointToken', [admin!.address]);
      const market = await ethers.deployContract('PredictionMarket', [
        await token.getAddress(),
        admin!.address,
        relayer!.address,
      ]);

      await token.setMarket(await market.getAddress());
      await token.mint(alice!.address, MINTED);
      await token.mint(bob!.address, MINTED);
      await token.mint(poor!.address, POOR_BALANCE);

      return {
        token,
        market,
        admin: admin!,
        relayer: relayer!,
        alice: alice!,
        bob: bob!,
        poor: poor!,
      };
    }

    /** 지금 블록 시각. 마감·만료를 상대값으로 잡기 위한 기준이다. */
    async function now(): Promise<bigint> {
      const block = await ethers.provider.getBlock('latest');

      return BigInt(block!.timestamp);
    }

    /**
     * 이벤트를 `count` 개 만들고 id 목록을 돌려준다.
     *
     * **여러 개가 필요한 이유가 논스 테스트에 있다.** 한 사람은 한 이벤트에 한 번만 걸 수
     * 있으므로(ALREADY_PARTICIPATED), 같은 계정으로 논스를 여러 개 쓰려면 이벤트가 그만큼
     * 있어야 한다. 하나뿐이면 두 번째 항목이 논스에 닿기 전에 중복 참가에서 걸린다.
     */
    async function createEvents(
      market: PredictionMarket,
      count: number,
    ): Promise<bigint[]> {
      const closesAt = (await now()) + 3_600n;
      const ids: bigint[] = [];

      for (let i = 0; i < count; i++) {
        await market.createEvent(META, closesAt, OPTIONS, MIN, MAX);
        ids.push(BigInt(i + 1));
      }

      return ids;
    }

    /** 서명해서 `BetRequest` 한 건을 만든다. */
    async function signBet(
      market: PredictionMarket,
      signer: Signer,
      bet: BetFields,
    ): Promise<BetFields & { signature: string }> {
      const { chainId } = await ethers.provider.getNetwork();

      const signature = await signer.signTypedData(
        {
          name: DOMAIN_NAME,
          version: DOMAIN_VERSION,
          chainId,
          verifyingContract: await market.getAddress(),
        },
        BET_TYPES,
        bet,
      );

      return { ...bet, signature };
    }

    /**
     * 기본값이 채워진 정상 요청 한 건.
     *
     * 테스트마다 "무엇이 다른지" 만 적게 하려는 헬퍼다. 기본값은 전부 통과하는 값이라
     * 하나를 어긋나게 하면 그 사유가 나온다.
     */
    async function validBet(
      market: PredictionMarket,
      signer: Signer,
      overrides: Partial<BetFields> = {},
    ) {
      const bettor = await signer.getAddress();

      return signBet(market, signer, {
        eventId: 1n,
        bettor,
        optionIndex: 0,
        amount: MIN,
        nonce: 1n,
        deadline: (await now()) + 3_600n,
        ...overrides,
      });
    }

    // ── 11-1. 릴레이어만 부를 수 있다 ──
    //
    // 이 함수의 **유일한 revert** 다. 항목 실패는 전부 로그로 처리하므로,
    // 여기서 되돌지 않으면 권한 없는 호출이 조용히 성공한 것처럼 보인다.

    it('릴레이어가 아니면 NotRelayer 로 되돌린다', async () => {
      const { market, admin, alice } = await deployWired();

      // 관리자도 막힌다. 대납 경로와 관리자 경로는 다른 권한이다 (`-173` 주석).
      for (const signer of [admin, alice]) {
        await expect(
          market.connect(signer).placeBetBatch([]),
        ).to.be.revertedWithCustomError(market, 'NotRelayer');
      }
    });

    it('빈 배열은 되돌지 않는다 — 아무 일도 일어나지 않는다', async () => {
      const { market, relayer } = await deployWired();

      // 릴레이어가 편성한 묶음이 비는 상황은 정상이다(만료 임박분을 전부 제외한 경우).
      // 여기서 되돌면 릴레이어가 그것을 실패로 기록한다.
      await expect(market.connect(relayer).placeBetBatch([])).to.not.be.reverted;
    });

    // ── 11-2. 완료 기준 ② — 통과분을 예치한다 ──

    it('통과한 항목을 예치하고 BetPlaced 를 남긴다', async () => {
      const { token, market, relayer, alice } = await deployWired();
      await createEvents(market, 1);

      const bet = await validBet(market, alice, { amount: 2_000n, nonce: 77n });

      await expect(market.connect(relayer).placeBetBatch([bet]))
        .to.emit(market, 'BetPlaced')
        .withArgs(1n, alice.address, 0, 2_000n, 77n);

      // **포인트가 실제로 옮겨졌는지**가 이 테스트의 본체다. 로그만 맞고 예치가 안 되면
      // 인덱서는 체결로 기록하는데 풀에는 돈이 없다.
      expect(await token.balanceOf(alice.address)).to.equal(MINTED - 2_000n);
      expect(await token.balanceOf(await market.getAddress())).to.equal(2_000n);

      // 논스가 소비됐다 — 같은 서명을 다시 쓸 수 없다.
      expect(await market.isNonceUsed(alice.address, 77n)).to.equal(true);
    });

    it('거절된 항목은 예치하지 않는다', async () => {
      const { token, market, relayer, alice } = await deployWired();
      await createEvents(market, 1);

      const bet = await validBet(market, alice, { amount: MAX + 1n });

      await expect(market.connect(relayer).placeBetBatch([bet])).to.not.emit(
        market,
        'BetPlaced',
      );

      expect(await token.balanceOf(alice.address)).to.equal(MINTED);
      expect(await token.balanceOf(await market.getAddress())).to.equal(0n);
    });

    // ── 11-3. 완료 기준 ③ — 한 건이 실패해도 되돌리지 않는다 ──
    //
    // 이 티켓에서 가장 중요한 성질이다. 배치가 통째로 되돌아가면 **접수 때 이미 깎인
    // 포인트를 되돌려 줄 로그가 하나도 나오지 않는다** (`be/src/indexer/handlers/bet.ts`).

    it('한 건이 실패해도 나머지 항목을 그대로 처리한다', async () => {
      const { token, market, relayer, alice, bob, poor } = await deployWired();
      await createEvents(market, 1);

      const batch = [
        await validBet(market, alice, { nonce: 1n }),
        // 가운데가 실패한다. 앞뒤 항목이 둘 다 살아남아야 한다.
        await validBet(market, poor, { nonce: 2n }),
        await validBet(market, bob, { nonce: 3n }),
      ];

      const tx = await market.connect(relayer).placeBetBatch(batch);

      await expect(tx).to.emit(market, 'BetPlaced').withArgs(1n, alice.address, 0, MIN, 1n);
      await expect(tx).to.emit(market, 'BetPlaced').withArgs(1n, bob.address, 0, MIN, 3n);
      await expect(tx)
        .to.emit(market, 'BetRejected')
        .withArgs(poor.address, 2n, REASON.INSUFFICIENT_BALANCE);

      // 통과 2건의 돈만 풀에 들어왔다.
      expect(await token.balanceOf(alice.address)).to.equal(MINTED - MIN);
      expect(await token.balanceOf(bob.address)).to.equal(MINTED - MIN);
      expect(await token.balanceOf(poor.address)).to.equal(POOR_BALANCE);
      expect(await token.balanceOf(await market.getAddress())).to.equal(MIN * 2n);
    });

    it('로그 개수가 항목 수와 같다 — 조용히 사라지는 항목이 없다', async () => {
      const { market, relayer, alice, bob, poor } = await deployWired();
      await createEvents(market, 1);

      // 서명이 깨진 항목도 로그를 남긴다. 남기지 않으면 그 접수 건은 만료될 때까지
      // 대기 상태로 방치된다 — 완료 기준의 "거절 로그를 남긴 뒤" 가 그것을 막는다.
      const broken = { ...(await validBet(market, alice, { nonce: 9n })), signature: '0x00' };

      const batch = [
        broken,
        await validBet(market, bob, { nonce: 10n }),
        await validBet(market, poor, { nonce: 11n }),
      ];

      const receipt = await (
        await market.connect(relayer).placeBetBatch(batch)
      ).wait();

      // BetPlaced 1 + BetRejected 2 + PointToken.Transfer 1 = 4.
      // 마켓 로그만 세면 3이고, 그것이 항목 수와 같다.
      const marketAddress = (await market.getAddress()).toLowerCase();
      const marketLogs = receipt!.logs.filter(
        (log) => log.address.toLowerCase() === marketAddress,
      );

      expect(marketLogs.length).to.equal(batch.length);
    });

    // ── 11-4. 완료 기준 ④ — 사유 코드 구분 ──
    //
    // 티켓이 열거한 네 가지(마감·금액 범위·중복 참가·잔액 부족)에 서명·만료·논스가 더해져
    // 일곱이다. 번호는 `packages/shared` 의 표를 따른다.

    it('서명이 맞지 않으면 SIGNATURE_INVALID(1) 로 거절한다', async () => {
      const { market, relayer, alice, bob } = await deployWired();
      await createEvents(market, 1);

      // ① 다른 사람이 서명했다 — 릴레이어가 남의 이름으로 걸 수 없다.
      const impersonated = {
        ...(await validBet(market, bob, { nonce: 1n })),
        bettor: alice.address,
      };

      // ② 서명 뒤에 금액을 바꿨다 — **릴레이어가 금액을 고쳐 제출할 수 없다.**
      //    `-151` 이 `withdrawFor` 주석에 적어 둔 그 위험이다.
      const tampered = {
        ...(await validBet(market, alice, { nonce: 2n, amount: MIN })),
        amount: MAX,
      };

      // ③ 서명 형식 자체가 깨졌다 — 65바이트가 아니다.
      const malformed = {
        ...(await validBet(market, alice, { nonce: 3n })),
        signature: '0xdead',
      };

      for (const [bet, nonce] of [
        [impersonated, 1n],
        [tampered, 2n],
        [malformed, 3n],
      ] as const) {
        await expect(market.connect(relayer).placeBetBatch([bet]))
          .to.emit(market, 'BetRejected')
          .withArgs(bet.bettor, nonce, REASON.SIGNATURE_INVALID);
      }
    });

    // ── 11-4-1. 손으로 구현한 서명 검사 ──
    //
    // 아래 두 테스트는 **정상 입력으로는 절대 깨지지 않는 코드**를 겨냥한다.
    // ethers 는 항상 규격에 맞는 서명(아래쪽 절반 `s`, `v ∈ {27,28}`)을 만들기 때문에,
    // `_recoverBetSigner` 의 가변성 검사를 **지워도 위쪽 테스트 전부가 통과한다.**
    // 그래서 **비정상 서명을 손으로 만들어** 넣는다.
    //
    // 라이브러리(OpenZeppelin `ECDSA`) 대신 직접 구현한 대가가 정확히 여기다.
    // digest 조립부는 ethers 가 만든 서명을 받아들이는 것으로 이미 교차검증된다 —
    // 접두사·패딩·타입 문자열·필드 순서 중 하나만 틀리면 **모든** 서명이 거부되므로
    // 위쪽 테스트가 전부 빨개진다. 검증이 비어 있던 곳은 이 아래뿐이었다.
    //
    // ⚠️ 이 테스트를 추가할 때 컨트랙트에서 검사를 지워 보고 **실제로 빨개지는지** 확인했다.
    //    가변성 검사는 빨개졌고, 함께 있던 `v != 27 && v != 28` 검사는 지워도 초록이었다 —
    //    `ecrecover` 가 이미 같은 일을 하기 때문이다. 그래서 그 줄은 컨트랙트에서 지웠다.
    //    아래 `v` 테스트는 남겨 둔다. 검사하는 주체가 우리 코드가 아니라 `ecrecover` 로
    //    바뀐 것이고, 누군가 `v` 를 보정하는 코드(예: `v += 27`)를 넣으면 여기서 깨진다.

    /** secp256k1 위수. `s` 를 뒤집을 때 쓴다. */
    const CURVE_ORDER =
      0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;

    /** 65바이트 서명을 r·s·v 로 쪼갠다. ethers 헬퍼를 쓰지 않는다 — 그쪽이 규격 밖 값을 거부한다. */
    function splitSignature(signature: string) {
      return {
        r: signature.slice(2, 66),
        s: BigInt(`0x${signature.slice(66, 130)}`),
        v: Number.parseInt(signature.slice(130, 132), 16),
      };
    }

    it('s 를 뒤집은 서명(가변성)을 거부한다', async () => {
      const { market, relayer, alice } = await deployWired();
      await createEvents(market, 1);

      const bet = await validBet(market, alice, { nonce: 1n });
      const { r, s, v } = splitSignature(bet.signature);

      // `(r, s)` 가 유효하면 `(r, n-s)` 도 **같은 주소로 복원되는 유효한 서명**이다.
      // 즉 서명 하나에 65바이트 표현이 둘 존재한다. 위쪽 절반을 거부해 하나로 고정한다.
      const flipped = {
        ...bet,
        signature: `0x${r}${(CURVE_ORDER - s).toString(16).padStart(64, '0')}${(
          v === 27 ? 28 : 27
        )
          .toString(16)
          .padStart(2, '0')}`,
      };

      // **가변성 검사를 지우면 이 테스트가 BetPlaced 로 통과한다** — `ecrecover` 가 alice 를
      // 그대로 돌려주기 때문이다. 그래서 이 한 줄이 그 검사의 유일한 방어선이다.
      await expect(market.connect(relayer).placeBetBatch([flipped]))
        .to.emit(market, 'BetRejected')
        .withArgs(alice.address, 1n, REASON.SIGNATURE_INVALID);

      // 원본은 통과한다 — 거부된 것이 "s 가 위쪽 절반" 이라는 사실 때문임을 못 박는다.
      await expect(market.connect(relayer).placeBetBatch([bet])).to.emit(
        market,
        'BetPlaced',
      );
    });

    it('v 가 27·28 이 아니거나 길이가 65바이트가 아니면 거부한다', async () => {
      const { market, relayer, alice } = await deployWired();
      await createEvents(market, 1);

      const bet = await validBet(market, alice, { nonce: 1n });
      const { r, s, v } = splitSignature(bet.signature);
      const sHex = s.toString(16).padStart(64, '0');

      // `v` 는 복원할 두 후보 중 하나를 고르는 값이라 27·28 뿐이다.
      // (0·1 표기를 쓰는 라이브러리도 있지만 `ecrecover` 는 27·28 만 받고
      //  그 밖의 값에는 `address(0)` 을 돌려준다 — 그래서 컨트랙트에 별도 검사가 없다)
      const badV = { ...bet, signature: `0x${r}${sHex}1d` }; // 0x1d = 29

      // 64바이트 압축 서명(EIP-2098)은 **지원하지 않는다.** ethers·MetaMask 가 65바이트를
      // 만들므로 필요가 없고, 받아들이면 분해 코드가 두 벌이 된다.
      const compact = { ...bet, signature: `0x${r}${sHex}` };

      // v 를 뒤집기만 한 것 — 형식은 옳지만 다른 주소로 복원된다.
      const wrongV = {
        ...bet,
        signature: `0x${r}${sHex}${(v === 27 ? 28 : 27).toString(16)}`,
      };

      for (const forged of [badV, compact, wrongV]) {
        await expect(market.connect(relayer).placeBetBatch([forged]))
          .to.emit(market, 'BetRejected')
          .withArgs(alice.address, 1n, REASON.SIGNATURE_INVALID);
      }
    });

    it('서명 실패는 논스를 소비하지 않는다', async () => {
      const { market, relayer, alice } = await deployWired();
      await createEvents(market, 1);

      const tampered = {
        ...(await validBet(market, alice, { nonce: 5n })),
        amount: MAX,
      };
      await market.connect(relayer).placeBetBatch([tampered]);

      // 서명자를 확인하지 못한 요청으로 남의 논스를 태울 수 있으면 그 자체가 공격이다.
      expect(await market.isNonceUsed(alice.address, 5n)).to.equal(false);
    });

    it('만료된 요청은 DEADLINE_EXPIRED(2) 로 거절하고 예치하지 않는다', async () => {
      const { token, market, relayer, alice } = await deployWired();
      await createEvents(market, 1);

      // ADR-0006 §결과 3 이 요구한 검사다. 받아들이면 릴레이어가 이미 만료 처리해
      // 잔액을 복구한 건에 온체인 차감이 겹쳐 **포인트가 새로 생겨난다.**
      const expired = await validBet(market, alice, {
        nonce: 4n,
        deadline: (await now()) - 1n,
      });

      await expect(market.connect(relayer).placeBetBatch([expired]))
        .to.emit(market, 'BetRejected')
        .withArgs(alice.address, 4n, REASON.DEADLINE_EXPIRED);

      expect(await token.balanceOf(alice.address)).to.equal(MINTED);
      // 만료 서명은 논스를 태우지 않는다 — 어차피 다시 쓸 수 없는 서명이다.
      expect(await market.isNonceUsed(alice.address, 4n)).to.equal(false);
    });

    it('없는 이벤트·마감된 이벤트·범위 밖 선택지를 EVENT_NOT_OPEN(4) 로 거절한다', async () => {
      const { market, relayer, alice } = await deployWired();
      const closesAt = (await now()) + 3_600n;
      await market.createEvent(META, closesAt, OPTIONS, MIN, MAX);

      // 0번은 존재할 수 없다 — id 는 1부터다.
      const zero = await validBet(market, alice, { eventId: 0n, nonce: 1n });
      const missing = await validBet(market, alice, { eventId: 99n, nonce: 2n });
      // 선택지가 2개면 유효한 인덱스는 0·1 이다. 표에 INVALID_OPTION 이 없어
      // "열려 있지 않다" 로 묶었다 (`_checkBet` 주석).
      const badOption = await validBet(market, alice, { optionIndex: 2, nonce: 3n });

      for (const [bet, nonce] of [
        [zero, 1n],
        [missing, 2n],
        [badOption, 3n],
      ] as const) {
        await expect(market.connect(relayer).placeBetBatch([bet]))
          .to.emit(market, 'BetRejected')
          .withArgs(alice.address, nonce, REASON.EVENT_NOT_OPEN);
      }

      // 마감 이후 — 서명은 아직 유효하지만 이벤트가 닫혔다.
      const afterClose = await validBet(market, alice, {
        nonce: 4n,
        deadline: closesAt + 3_600n,
      });
      await time.increaseTo(closesAt);

      await expect(market.connect(relayer).placeBetBatch([afterClose]))
        .to.emit(market, 'BetRejected')
        .withArgs(alice.address, 4n, REASON.EVENT_NOT_OPEN);
    });

    it('같은 이벤트에 두 번 걸면 ALREADY_PARTICIPATED(5) 로 거절한다', async () => {
      const { token, market, relayer, alice } = await deployWired();
      await createEvents(market, 1);

      await market
        .connect(relayer)
        .placeBetBatch([await validBet(market, alice, { nonce: 1n })]);

      // 논스가 다르므로 논스 검사는 통과한다 — 중복 참가에서 걸려야 한다.
      // `bets` 의 `@@unique([eventId, walletAddress])` 와 짝을 이루는 이중 방어다.
      await expect(
        market
          .connect(relayer)
          .placeBetBatch([await validBet(market, alice, { nonce: 2n })]),
      )
        .to.emit(market, 'BetRejected')
        .withArgs(alice.address, 2n, REASON.ALREADY_PARTICIPATED);

      // 한 번만 걷혔다.
      expect(await token.balanceOf(alice.address)).to.equal(MINTED - MIN);
    });

    it('한 배치 안의 중복도 잡는다', async () => {
      const { token, market, relayer, alice } = await deployWired();
      await createEvents(market, 1);

      // 앞 항목이 상태를 쓰고 뒤 항목이 그것을 본다. 루프 안에서 기록이 즉시 반영되지
      // 않으면(예: 마지막에 몰아서 쓰면) 여기서 깨진다.
      const tx = await market.connect(relayer).placeBetBatch([
        await validBet(market, alice, { nonce: 1n }),
        await validBet(market, alice, { nonce: 2n }),
      ]);

      await expect(tx).to.emit(market, 'BetPlaced').withArgs(1n, alice.address, 0, MIN, 1n);
      await expect(tx)
        .to.emit(market, 'BetRejected')
        .withArgs(alice.address, 2n, REASON.ALREADY_PARTICIPATED);

      expect(await token.balanceOf(alice.address)).to.equal(MINTED - MIN);
    });

    it('금액 범위 경계 4점 — 공용 벡터 betting/acceptance.json', async () => {
      const { amountRange } = ACCEPTANCE_VECTORS;

      // 이 describe 의 MIN·MAX 가 벡터와 같아야 아래 기대가 성립한다.
      // 어긋나면 "왜 통과해야 할 값이 거절되는가" 를 한참 뒤진다.
      expect(MIN).to.equal(BigInt(amountRange.minBet));
      expect(MAX).to.equal(BigInt(amountRange.maxBet));

      const { market, relayer, alice } = await deployWired();
      // 한 계정은 한 이벤트에 한 번만 걸 수 있으므로(ALREADY_PARTICIPATED)
      // 경계 4점에 이벤트도 4개가 필요하다.
      await createEvents(market, amountRange.cases.length);

      for (const [index, testCase] of amountRange.cases.entries()) {
        const nonce = BigInt(index + 1);
        const bet = await validBet(market, alice, {
          eventId: BigInt(index + 1),
          amount: BigInt(testCase.amount),
          nonce,
        });
        const submitted = market.connect(relayer).placeBetBatch([bet]);

        if (testCase.accepted) {
          // 양 끝은 포함이다 — `amount < min || amount > max` 라 경계 자체는 통과한다.
          await expect(submitted, testCase.name).to.emit(market, 'BetPlaced');
          continue;
        }

        expect(testCase.rejectReasonCode, testCase.name).to.equal(
          'AMOUNT_OUT_OF_RANGE',
        );
        await expect(submitted, testCase.name)
          .to.emit(market, 'BetRejected')
          .withArgs(alice.address, nonce, REASON.AMOUNT_OUT_OF_RANGE);
      }
    });

    it('마감 경계 — 공용 벡터 betting/acceptance.json (같은 초부터 닫힌다)', async () => {
      const { closing } = ACCEPTANCE_VECTORS;

      // ⚠️ 벡터의 `backendOpen` 은 여기서 검증하지 않는다. 컨트랙트에는 화면 마감
      //    (CLOSE_MARGIN_SECONDS) 개념 자체가 없다 — 그 열은 백엔드
      //    (`be/test/bet-placement.e2e-spec.ts`)가 읽는다. 두 열이 다른 것이
      //    이 벡터의 요점이고, 이 테스트는 `chainOpen` 열만 책임진다.
      for (const testCase of closing.cases) {
        const { market, relayer, alice } = await deployWired();
        const closesAt = (await now()) + 3_600n;
        await market.createEvent(META, closesAt, OPTIONS, MIN, MAX);

        // 서명은 마감 뒤까지 유효하게 둔다 — 거절 사유가 만료가 아니라
        // 이벤트 상태여야 경계를 본 것이 된다.
        const bet = await validBet(market, alice, {
          nonce: 1n,
          deadline: closesAt + 3_600n,
        });

        // ⚠️ `increaseTo` 가 아니라 `setNextBlockTimestamp` 다. `increaseTo(t)` 는
        //    블록을 하나 채굴해 시각을 t 로 만들고, 우리 트랜잭션은 **그 다음 블록**
        //    (t + 1) 에 들어간다. 1초가 밀리므로 경계를 정확히 짚을 수 없다.
        await time.setNextBlockTimestamp(
          closesAt + BigInt(testCase.offsetFromClosesAt),
        );

        const submitted = market.connect(relayer).placeBetBatch([bet]);

        if (testCase.chainOpen) {
          expect(testCase.chainRejectReasonCode, testCase.name).to.equal(null);
          await expect(submitted, testCase.name).to.emit(market, 'BetPlaced');
          continue;
        }

        expect(testCase.chainRejectReasonCode, testCase.name).to.equal(
          'EVENT_NOT_OPEN',
        );
        await expect(submitted, testCase.name)
          .to.emit(market, 'BetRejected')
          .withArgs(alice.address, 1n, REASON.EVENT_NOT_OPEN);
      }
    });

    it('잔액이 모자라면 INSUFFICIENT_BALANCE(7) 로 거절한다 — 배치는 살아남는다', async () => {
      const { market, relayer, poor } = await deployWired();
      await createEvents(market, 1);

      // 이 검사를 컨트랙트가 먼저 하지 않으면 `PointToken._transfer` 가 되돌아
      // **배치 전체가 무효가 된다.** 그래서 "거절되고 트랜잭션은 성공" 이 핵심이다.
      await expect(
        market
          .connect(relayer)
          .placeBetBatch([await validBet(market, poor, { nonce: 1n })]),
      )
        .to.emit(market, 'BetRejected')
        .withArgs(poor.address, 1n, REASON.INSUFFICIENT_BALANCE);
    });

    it('거절돼도 논스는 소비된다 — 같은 서명이 두 번 판정되지 않는다', async () => {
      const { market, relayer, poor } = await deployWired();
      await createEvents(market, 1);

      const bet = await validBet(market, poor, { nonce: 8n });
      await market.connect(relayer).placeBetBatch([bet]);

      // 서명이 진짜이고 만료도 아니면 그 요청은 그 자리에서 결론이 난다.
      // 소비하지 않으면 같은 서명이 다시 판정돼 `BetRejected` 가 두 번 나오고,
      // 인덱서가 같은 접수 건을 두 번 본다.
      expect(await market.isNonceUsed(poor.address, 8n)).to.equal(true);

      await expect(market.connect(relayer).placeBetBatch([bet]))
        .to.emit(market, 'BetRejected')
        .withArgs(poor.address, 8n, REASON.NONCE_ALREADY_USED);
    });
  });

  // ───────────────────────────────────────────────────────────
  // 12. 비트맵 논스 동작 — S15P21A503-183 에서 이관받은 검증
  //
  // `_tryUseNonce` 는 `private` 이라 부를 external 함수가 없어 `-183` 이 **테스트 없이**
  // 넘겼다. 그 결정의 조건이 "`-184` 가 함께 검증한다" 였다
  // (`docs/plan/blockchain/S15P21A503-183-bitmap-nonce.md` §3-2·§3-3).
  //
  // 목록 일곱 가지를 그대로 옮긴다. `placeBetBatch` 는 되돌리지 않고 로그를 남기므로
  // 논스 거절을 관찰할 수 있다.
  //
  // ⚠️ **왜 이것을 테스트하는가.** 비트 인덱싱이 틀려도 — `>> 8` 을 `>> 9` 로 썼다면 —
  // 컴파일도 되고 되돌지도 않는다. 그냥 **서명 재사용이 조용히 뚫린다.**
  //
  // 한 사람은 한 이벤트에 한 번만 걸 수 있으므로, 같은 계정으로 논스를 여러 개 쓰는
  // 테스트는 이벤트를 그만큼 만들어 나눠 건다.
  // ───────────────────────────────────────────────────────────

  describe('비트맵 논스 (S15P21A503-183 이관)', () => {
    const META = ethers.id('논스 검증용 이벤트');
    const OPTIONS = 2;
    const MIN = 1_000n;
    const MAX = 10_000n;
    const MINTED = 1_000_000n;

    /** 이벤트 `count` 개까지 만들어 둔 상태. 논스마다 다른 이벤트에 걸기 위해서다. */
    async function deployWithEvents(count: number) {
      const [admin, relayer, alice, bob] = await ethers.getSigners();

      const token = await ethers.deployContract('PointToken', [admin!.address]);
      const market = await ethers.deployContract('PredictionMarket', [
        await token.getAddress(),
        admin!.address,
        relayer!.address,
      ]);
      await token.setMarket(await market.getAddress());
      await token.mint(alice!.address, MINTED);
      await token.mint(bob!.address, MINTED);

      const block = await ethers.provider.getBlock('latest');
      const closesAt = BigInt(block!.timestamp) + 3_600n;
      for (let i = 0; i < count; i++) {
        await market.createEvent(META, closesAt, OPTIONS, MIN, MAX);
      }

      return { market, relayer: relayer!, alice: alice!, bob: bob!, closesAt };
    }

    /** 논스와 이벤트만 지정해 정상 요청 한 건을 만든다. */
    async function bet(market: PredictionMarket, signer: Signer, nonce: bigint, eventId: bigint) {
      const { chainId } = await ethers.provider.getNetwork();
      const block = await ethers.provider.getBlock('latest');

      const fields = {
        eventId,
        bettor: await signer.getAddress(),
        optionIndex: 0,
        amount: MIN,
        nonce,
        deadline: BigInt(block!.timestamp) + 3_600n,
      };

      const signature = await signer.signTypedData(
        {
          name: DOMAIN_NAME,
          version: DOMAIN_VERSION,
          chainId,
          verifyingContract: await market.getAddress(),
        },
        BET_TYPES,
        fields,
      );

      return { ...fields, signature };
    }

    // ── 1 ──
    it('처음 쓰는 논스는 통과하고 그 뒤 isNonceUsed 가 true 가 된다', async () => {
      const { market, relayer, alice } = await deployWithEvents(1);

      expect(await market.isNonceUsed(alice.address, 42n)).to.equal(false);

      await expect(
        market.connect(relayer).placeBetBatch([await bet(market, alice, 42n, 1n)]),
      ).to.emit(market, 'BetPlaced');

      expect(await market.isNonceUsed(alice.address, 42n)).to.equal(true);
    });

    // ── 2 ──
    it('같은 논스를 다시 쓰면 거절된다 — 조회는 여전히 true', async () => {
      const { market, relayer, alice } = await deployWithEvents(2);

      await market.connect(relayer).placeBetBatch([await bet(market, alice, 42n, 1n)]);

      // 이벤트를 바꿔 중복 참가를 피한다. 그래야 논스에서 걸리는 것이 확인된다.
      await expect(
        market.connect(relayer).placeBetBatch([await bet(market, alice, 42n, 2n)]),
      )
        .to.emit(market, 'BetRejected')
        .withArgs(alice.address, 42n, REASON.NONCE_ALREADY_USED);

      expect(await market.isNonceUsed(alice.address, 42n)).to.equal(true);
    });

    // ── 3. 이 티켓(-183)의 존재 이유 ──
    it('큰 값을 먼저 쓴 뒤 작은 값을 써도 통과한다', async () => {
      const { market, relayer, alice } = await deployWithEvents(2);

      // 순차 논스라면 여기서 실패한다. 비트맵은 순서를 요구하지 않는다.
      // 만료로 버려진 큰 값이 다음 요청을 막지 않는다는 것이 완료 기준 ③ 이다.
      await expect(
        market.connect(relayer).placeBetBatch([await bet(market, alice, 500n, 1n)]),
      ).to.emit(market, 'BetPlaced');

      await expect(
        market.connect(relayer).placeBetBatch([await bet(market, alice, 3n, 2n)]),
      ).to.emit(market, 'BetPlaced');

      expect(await market.isNonceUsed(alice.address, 500n)).to.equal(true);
      expect(await market.isNonceUsed(alice.address, 3n)).to.equal(true);
    });

    // ── 4 ──
    it('쓰지 않고 건너뛴 값은 계속 미사용이다', async () => {
      const { market, relayer, alice } = await deployWithEvents(2);

      await market.connect(relayer).placeBetBatch([await bet(market, alice, 500n, 1n)]);
      await market.connect(relayer).placeBetBatch([await bet(market, alice, 3n, 2n)]);

      for (const unused of [0n, 7n, 2n ** 255n]) {
        expect(await market.isNonceUsed(alice.address, unused)).to.equal(false);
      }
    });

    // ── 5 ──
    it('워드 경계를 넘어도 서로 간섭하지 않는다', async () => {
      const { market, relayer, alice } = await deployWithEvents(4);

      // 255 와 256 은 다른 워드(255 >> 8 = 0, 256 >> 8 = 1)의 같은 비트 위치다.
      // `>> 8` 과 `& 0xff` 중 하나만 어긋나도 여기서 겹친다.
      const nonces = [255n, 256n, 511n, 512n];

      for (const [index, nonce] of nonces.entries()) {
        await expect(
          market
            .connect(relayer)
            .placeBetBatch([await bet(market, alice, nonce, BigInt(index + 1))]),
        ).to.emit(market, 'BetPlaced');
      }

      for (const nonce of nonces) {
        expect(await market.isNonceUsed(alice.address, nonce)).to.equal(true);
      }
    });

    // ── 6 ──
    it('계정이 다르면 같은 논스 값을 각자 쓸 수 있다', async () => {
      const { market, relayer, alice, bob } = await deployWithEvents(1);

      const tx = await market
        .connect(relayer)
        .placeBetBatch([
          await bet(market, alice, 42n, 1n),
          await bet(market, bob, 42n, 1n),
        ]);

      // 비트맵의 첫 키가 계정이다. 계정을 빼먹으면 두 번째가 거절된다.
      await expect(tx).to.emit(market, 'BetPlaced').withArgs(1n, alice.address, 0, MIN, 42n);
      await expect(tx).to.emit(market, 'BetPlaced').withArgs(1n, bob.address, 0, MIN, 42n);
    });

    // ── 7 ──
    it('같은 워드의 다른 비트를 세워도 앞서 세운 비트가 남는다', async () => {
      const { market, relayer, alice } = await deployWithEvents(2);

      // 1 과 2 는 같은 워드(0)의 다른 비트다. `bits | bit` 의 `bits |` 를 빠뜨려
      // 슬롯을 통째로 덮어쓰면 앞 비트가 지워지고 이 테스트가 깨진다.
      await market.connect(relayer).placeBetBatch([await bet(market, alice, 1n, 1n)]);
      await market.connect(relayer).placeBetBatch([await bet(market, alice, 2n, 2n)]);

      expect(await market.isNonceUsed(alice.address, 1n)).to.equal(true);
      expect(await market.isNonceUsed(alice.address, 2n)).to.equal(true);
    });
  });

  // ───────────────────────────────────────────────────────────
  // 13. 결과 확정·취소 — S15P21A503-190
  //
  // 이 블록이 **`-184` 가 넘긴 풀 집계의 첫 독자**다. `_events[].totalPool` 과 `_optionPool`
  // 은 조회 함수가 없어서 `EventSettled` 로그로만 관찰된다 — 그것이 `-184` 가 집계를 미룬
  // 이유였고(검증 수단 없음), 여기서 닫힌다.
  //
  // ⚠️ **적중자 0명은 전원 미지급이다.** 아무도 맞추지 못했으므로 풀 전체가 마켓에 남고
  //    `rake = totalPool` 이 실린다. DB 쪽 전환은 `-290`·`-291` 이다.
  // ───────────────────────────────────────────────────────────

  describe('settle · cancel (S15P21A503-190)', () => {
    const META = ethers.id('정산 검증용 이벤트');
    /** 3개인 이유: 아무도 걸지 않은 선택지를 남겨 "적중자 0명" 을 만들 수 있다. */
    const OPTIONS = 3;
    const MIN = 1_000n;
    const MAX = 10_000n;
    const MINTED = 1_000_000n;

    /** 한 이벤트에 걸 항목. 계정이 서로 달라야 한다 — 1인 1이벤트 1회다. */
    type Entry = { signer: Signer; optionIndex: number; amount: bigint };

    async function deployWired() {
      const [admin, relayer, alice, bob, carol] = await ethers.getSigners();

      const token = await ethers.deployContract('PointToken', [admin!.address]);
      const market = await ethers.deployContract('PredictionMarket', [
        await token.getAddress(),
        admin!.address,
        relayer!.address,
      ]);

      await token.setMarket(await market.getAddress());
      for (const user of [alice, bob, carol]) {
        await token.mint(user!.address, MINTED);
      }

      return {
        token,
        market,
        admin: admin!,
        relayer: relayer!,
        alice: alice!,
        bob: bob!,
        carol: carol!,
      };
    }

    async function now(): Promise<bigint> {
      const block = await ethers.provider.getBlock('latest');

      return BigInt(block!.timestamp);
    }

    /**
     * 이벤트를 하나 만든다. 마감을 인자로 받는 이유는 **여러 이벤트의 마감을 한 시각으로
     * 맞춰야** `time.increaseTo` 한 번으로 전부 확정 가능해지기 때문이다.
     */
    async function openEvent(
      market: PredictionMarket,
      closesAt: bigint,
      optionCount = OPTIONS,
    ) {
      await market.createEvent(META, closesAt, optionCount, MIN, MAX);
    }

    async function signBet(
      market: PredictionMarket,
      signer: Signer,
      eventId: bigint,
      entry: Entry,
      nonce: bigint,
    ) {
      const { chainId } = await ethers.provider.getNetwork();

      const fields = {
        eventId,
        bettor: await signer.getAddress(),
        optionIndex: entry.optionIndex,
        amount: entry.amount,
        nonce,
        deadline: (await now()) + 7_200n,
      };

      const signature = await signer.signTypedData(
        {
          name: DOMAIN_NAME,
          version: DOMAIN_VERSION,
          chainId,
          verifyingContract: await market.getAddress(),
        },
        BET_TYPES,
        fields,
      );

      return { ...fields, signature };
    }

    /**
     * 항목들을 한 배치로 보낸다.
     *
     * 논스를 `eventId * 100 + 순번` 으로 만드는 이유: 같은 계정이 여러 이벤트에 걸 때
     * 논스가 겹치면 두 번째가 `NONCE_ALREADY_USED` 로 조용히 거절되고, 그러면 풀 합계가
     * 예상과 달라진다.
     */
    async function place(
      market: PredictionMarket,
      relayer: Signer,
      eventId: bigint,
      entries: readonly Entry[],
    ) {
      const requests = [];

      for (const [index, entry] of entries.entries()) {
        requests.push(
          await signBet(
            market,
            entry.signer,
            eventId,
            entry,
            eventId * 100n + BigInt(index + 1),
          ),
        );
      }

      return market.connect(relayer).placeBetBatch(requests);
    }

    // ── 13-1. 권한과 대상 ──

    it('관리자가 아니면 settle·cancel 둘 다 NotAdmin 으로 되돌린다', async () => {
      const { market, relayer, alice } = await deployWired();
      await openEvent(market, (await now()) + 3_600n);

      // 릴레이어도 막힌다 — 대납 경로와 관리자 경로는 다른 권한이다.
      for (const signer of [relayer, alice]) {
        await expect(
          market.connect(signer).settle(1n, 0),
        ).to.be.revertedWithCustomError(market, 'NotAdmin');
        await expect(
          market.connect(signer).cancel(1n),
        ).to.be.revertedWithCustomError(market, 'NotAdmin');
      }
    });

    it('없는 이벤트는 EventNotFound 로 되돌린다', async () => {
      const { market } = await deployWired();
      await openEvent(market, (await now()) + 3_600n);

      // 0번은 존재할 수 없다(id 는 1부터) 그리고 2번은 아직 만들지 않았다.
      for (const eventId of [0n, 2n]) {
        await expect(market.settle(eventId, 0)).to.be.revertedWithCustomError(
          market,
          'EventNotFound',
        );
        await expect(market.cancel(eventId)).to.be.revertedWithCustomError(
          market,
          'EventNotFound',
        );
      }
    });

    // ── 13-2. 확정은 마감 이후에만 (완료 기준 ①) ──

    it('마감 전 확정은 EventNotClosed 로 되돌린다', async () => {
      const { market } = await deployWired();
      await openEvent(market, (await now()) + 3_600n);

      await expect(market.settle(1n, 0)).to.be.revertedWithCustomError(
        market,
        'EventNotClosed',
      );
    });

    it('마감 시각과 같은 초부터 확정할 수 있다', async () => {
      const { market } = await deployWired();
      const closesAt = (await now()) + 3_600n;
      await openEvent(market, closesAt);

      // `_checkBet` 이 `>= closesAt` 을 "닫힘" 으로 보므로 그 경계를 그대로 뒤집었다.
      // 두 함수가 다른 경계를 쓰면 아무도 걸 수 없고 확정도 안 되는 1초가 생긴다.
      await time.increaseTo(closesAt);

      await expect(market.settle(1n, 0)).to.emit(market, 'EventSettled');
    });

    it('선택지 범위를 벗어난 확정은 InvalidOption 으로 되돌린다', async () => {
      const { market } = await deployWired();
      const closesAt = (await now()) + 3_600n;
      await openEvent(market, closesAt);
      await time.increaseTo(closesAt);

      // 선택지가 3개면 유효한 값은 0·1·2 다.
      await expect(market.settle(1n, 3)).to.be.revertedWithCustomError(
        market,
        'InvalidOption',
      );
      // ⚠️ 여기 있던 255 검사를 254 로 옮겼다. **255 는 `-557` 이 "적중자 없음" 예약
      // 번호(`_NO_WINNER`)로 가져갔다** — 이제 되돌리지 않는다. 그 동작은 아래
      // "무승부 정산" describe 가 고정한다. 254 는 여전히 그냥 범위 밖이다.
      await expect(market.settle(1n, 254)).to.be.revertedWithCustomError(
        market,
        'InvalidOption',
      );
    });

    // ── 13-3. 확정 로그와 풀 집계 ──

    it('확정 로그에 totalPool·winnerPool·rake 를 그대로 싣는다', async () => {
      const { market, relayer, alice, bob, carol } = await deployWired();
      const closesAt = (await now()) + 3_600n;
      await openEvent(market, closesAt);

      // 공용 벡터(`packages/test-vectors/payout/settlement.json`) 시나리오 1이다.
      //   총 10000 · 승자 선택지(0) 4000 · 수수료 500 · netPool 9500
      const s1 = scenario(1);
      const [aliceBet, bobBet, carolBet] = s1.bets;

      await place(market, relayer, 1n, [
        { signer: alice, optionIndex: 0, amount: BigInt(aliceBet!.amount) },
        { signer: bob, optionIndex: 0, amount: BigInt(bobBet!.amount) },
        { signer: carol, optionIndex: 1, amount: BigInt(carolBet!.amount) },
      ]);

      await time.increaseTo(closesAt);

      // 로그의 세 값이 벡터의 세 값과 같아야 한다. 인덱서는 이 로그만 보고
      // netPool 을 되짚으므로(`totalPool - rake`), 여기가 어긋나면 화면 금액이 틀어진다.
      await expect(market.settle(1n, 0))
        .to.emit(market, 'EventSettled')
        .withArgs(
          1n,
          0,
          BigInt(s1.totalPool),
          BigInt(s1.winnerPool),
          BigInt(s1.rake),
        );
    });

    it('winnerPool 이 선택지별로 갈린다 — 같은 배분에 승자만 바꾸면 값이 바뀐다', async () => {
      const { market, relayer, alice, bob, carol } = await deployWired();
      const closesAt = (await now()) + 3_600n;

      // 같은 배분의 이벤트 둘. 마감을 한 시각으로 맞춰 한 번에 확정 가능하게 한다.
      await openEvent(market, closesAt);
      await openEvent(market, closesAt);

      const entries: readonly Entry[] = [
        { signer: alice, optionIndex: 0, amount: 1_000n },
        { signer: bob, optionIndex: 0, amount: 3_000n },
        { signer: carol, optionIndex: 1, amount: 6_000n },
      ];
      await place(market, relayer, 1n, entries);
      await place(market, relayer, 2n, entries);

      await time.increaseTo(closesAt);

      // `_optionPool` 의 두 번째 키(선택지)를 빼먹었다면 두 값이 같아진다.
      await expect(market.settle(1n, 0))
        .to.emit(market, 'EventSettled')
        .withArgs(1n, 0, 10_000n, 4_000n, 500n);
      await expect(market.settle(2n, 1))
        .to.emit(market, 'EventSettled')
        .withArgs(2n, 1, 10_000n, 6_000n, 500n);
    });

    it('참가가 없으면 세 값이 모두 0 이다', async () => {
      const { market } = await deployWired();
      const closesAt = (await now()) + 3_600n;
      await openEvent(market, closesAt);
      await time.increaseTo(closesAt);

      // `totalPool == 0` 이라 수수료 식도 0 이 된다 — 특수 분기가 필요 없다.
      await expect(market.settle(1n, 0))
        .to.emit(market, 'EventSettled')
        .withArgs(1n, 0, 0n, 0n, 0n);
    });

    it('적중자가 0명이면 풀 전체가 수수료다 — 전원 미지급', async () => {
      const { market, relayer, alice, bob } = await deployWired();
      const closesAt = (await now()) + 3_600n;
      await openEvent(market, closesAt);

      await place(market, relayer, 1n, [
        { signer: alice, optionIndex: 0, amount: 2_000n },
        { signer: bob, optionIndex: 1, amount: 3_000n },
      ]);

      await time.increaseTo(closesAt);

      // 아무도 걸지 않은 2번이 적중이다. 나눠줄 대상이 없으므로 풀이 그대로 남는다.
      // 인덱서는 `netPool = totalPool - rake` 로 되짚으므로 `rake = totalPool` 이면
      // netPool 이 0 이 되어 "나눠줄 돈이 없다" 가 산식으로 표현된다.
      await expect(market.settle(1n, 2))
        .to.emit(market, 'EventSettled')
        .withArgs(1n, 2, 5_000n, 0n, 5_000n);
    });

    it('수수료는 배당분을 내린 뒤 뺀 나머지다 — 5% 를 따로 내리지 않는다', async () => {
      const { market, relayer, alice, bob, carol } = await deployWired();
      const closesAt = (await now()) + 3_600n;

      for (let i = 0; i < 3; i++) {
        await openEvent(market, closesAt);
      }

      // 1번 총 10000 → net 9500 · rake 500   (공용 벡터 시나리오 1)
      await place(market, relayer, 1n, [
        { signer: alice, optionIndex: 0, amount: 1_000n },
        { signer: bob, optionIndex: 0, amount: 3_000n },
        { signer: carol, optionIndex: 1, amount: 6_000n },
      ]);
      // 2번 총 5000  → net 4750 · rake 250   (공용 벡터의 5000 행)
      await place(market, relayer, 2n, [
        { signer: alice, optionIndex: 0, amount: 2_000n },
        { signer: bob, optionIndex: 1, amount: 3_000n },
      ]);
      // 3번 총 10001 → net 9500 · rake 501
      //
      // **이 행이 산식을 가른다.** `totalPool * 5 / 100` 으로 구하면 500 이 나와
      // net(9500) + rake(500) = 10000 이 되고 1 포인트가 어느 장부에도 없는 돈이 된다.
      await place(market, relayer, 3n, [
        { signer: alice, optionIndex: 0, amount: 5_001n },
        { signer: bob, optionIndex: 1, amount: 5_000n },
      ]);

      await time.increaseTo(closesAt);

      const expected = [
        { eventId: 1n, winner: 0, totalPool: 10_000n, winnerPool: 4_000n, rake: 500n },
        { eventId: 2n, winner: 0, totalPool: 5_000n, winnerPool: 2_000n, rake: 250n },
        { eventId: 3n, winner: 0, totalPool: 10_001n, winnerPool: 5_001n, rake: 501n },
      ];

      for (const row of expected) {
        await expect(market.settle(row.eventId, row.winner))
          .to.emit(market, 'EventSettled')
          .withArgs(row.eventId, row.winner, row.totalPool, row.winnerPool, row.rake);
      }
    });

    it('거절된 항목은 풀에 들어가지 않는다', async () => {
      const { market, relayer, alice, bob } = await deployWired();
      const closesAt = (await now()) + 3_600n;
      await openEvent(market, closesAt);

      // 두 번째 항목은 금액 범위를 벗어나 거절된다. 집계를 거절 분기에도 넣었다면
      // 예치되지 않은 금액이 풀에 섞여 지급 총액이 컨트랙트 잔액을 넘어선다.
      const tx = await place(market, relayer, 1n, [
        { signer: alice, optionIndex: 0, amount: 2_000n },
        { signer: bob, optionIndex: 0, amount: MAX + 1n },
      ]);
      await expect(tx).to.emit(market, 'BetRejected');

      await time.increaseTo(closesAt);

      await expect(market.settle(1n, 0))
        .to.emit(market, 'EventSettled')
        .withArgs(1n, 0, 2_000n, 2_000n, 100n);
    });

    // ── 13-4. 확정은 이벤트당 한 번 (완료 기준 ②③) ──

    it('두 번째 확정은 AlreadySettled 로 되돌린다', async () => {
      const { market } = await deployWired();
      const closesAt = (await now()) + 3_600n;
      await openEvent(market, closesAt);
      await time.increaseTo(closesAt);

      await market.settle(1n, 0);

      // 되돌리는 함수가 없으므로 이 상태를 벗어날 방법이 없다.
      // 승자를 바꿔 다시 불러도 같다 — "한 번" 은 인자와 무관하다.
      await expect(market.settle(1n, 0)).to.be.revertedWithCustomError(
        market,
        'AlreadySettled',
      );
      await expect(market.settle(1n, 1)).to.be.revertedWithCustomError(
        market,
        'AlreadySettled',
      );
    });

    it('확정된 이벤트는 취소할 수 없다 — AlreadySettled', async () => {
      const { market } = await deployWired();
      const closesAt = (await now()) + 3_600n;
      await openEvent(market, closesAt);
      await time.increaseTo(closesAt);

      await market.settle(1n, 0);

      // 완료 기준 ④ "취소는 확정 이전에만".
      await expect(market.cancel(1n)).to.be.revertedWithCustomError(
        market,
        'AlreadySettled',
      );
    });

    // ── 13-5. 취소 (완료 기준 ④⑤) ──

    it('취소가 EventCancelled 를 발행한다', async () => {
      const { market } = await deployWired();
      const closesAt = (await now()) + 3_600n;
      await openEvent(market, closesAt);
      await time.increaseTo(closesAt);

      await expect(market.cancel(1n))
        .to.emit(market, 'EventCancelled')
        .withArgs(1n);
    });

    it('마감 전에도 취소된다 — 경기 시작 전 우천 취소', async () => {
      const { market } = await deployWired();
      await openEvent(market, (await now()) + 3_600n);

      // 시각 조건을 넣으면 이 경우(마감 전)나 노게임(마감 후) 중 한쪽을 못 담는다.
      await expect(market.cancel(1n))
        .to.emit(market, 'EventCancelled')
        .withArgs(1n);
    });

    it('두 번째 취소는 AlreadyCancelled 로 되돌린다', async () => {
      const { market } = await deployWired();
      await openEvent(market, (await now()) + 3_600n);

      await market.cancel(1n);

      await expect(market.cancel(1n)).to.be.revertedWithCustomError(
        market,
        'AlreadyCancelled',
      );
    });

    it('취소된 이벤트는 확정할 수 없다 — AlreadyCancelled', async () => {
      const { market } = await deployWired();
      const closesAt = (await now()) + 3_600n;
      await openEvent(market, closesAt);

      await market.cancel(1n);
      await time.increaseTo(closesAt);

      // 두 로그가 모두 발행되면 인덱서는 나중에 온 것을 버리고, 그 순간 체인과 DB 의
      // 사실이 갈라진다. 막을 수 있는 자리는 컨트랙트뿐이다.
      await expect(market.settle(1n, 0)).to.be.revertedWithCustomError(
        market,
        'AlreadyCancelled',
      );
    });

    it('취소 후에도 예치금이 컨트랙트에 그대로 남는다 — 수수료를 떼지 않는다', async () => {
      const { token, market, relayer, alice, bob } = await deployWired();
      const closesAt = (await now()) + 3_600n;
      await openEvent(market, closesAt);

      await place(market, relayer, 1n, [
        { signer: alice, optionIndex: 0, amount: 2_000n },
        { signer: bob, optionIndex: 1, amount: 3_000n },
      ]);

      const marketAddress = await market.getAddress();
      expect(await token.balanceOf(marketAddress)).to.equal(5_000n);

      await market.cancel(1n);

      // 완료 기준 ⑤ "수수료 없이 전액 환불 대상". 실제 환불 지급은 `-195` 다.
      expect(await token.balanceOf(marketAddress)).to.equal(5_000n);
    });

    it('취소된 이벤트는 마감 전이라도 새 참가를 받지 않는다', async () => {
      const { token, market, relayer, alice } = await deployWired();
      await openEvent(market, (await now()) + 3_600n);

      await market.cancel(1n);

      // 받아들이면 인덱서의 환불 산출이 이미 끝난 뒤라 이 베팅의 payoutAmount 가
      // 영영 비어 있고, 사용자 화면에 환불액이 뜨지 않는다.
      await expect(
        place(market, relayer, 1n, [
          { signer: alice, optionIndex: 0, amount: 2_000n },
        ]),
      )
        .to.emit(market, 'BetRejected')
        .withArgs(alice.address, 101n, REASON.EVENT_NOT_OPEN);

      expect(await token.balanceOf(await market.getAddress())).to.equal(0n);
      expect(await token.balanceOf(alice.address)).to.equal(MINTED);
    });

    it('거절 사유가 금액 범위와 구분된다 — 취소는 EVENT_NOT_OPEN(4) 다', async () => {
      const { market, relayer, alice, bob } = await deployWired();
      await openEvent(market, (await now()) + 3_600n);
      await openEvent(market, (await now()) + 3_600n);

      await market.cancel(1n);

      // 같은 배치에 취소된 이벤트 항목과 금액 범위 위반 항목을 함께 넣는다.
      // 두 사유가 같은 번호로 뭉개지면 인덱서의 failReason 이 틀린다.
      const tx = await place(market, relayer, 1n, [
        { signer: alice, optionIndex: 0, amount: 2_000n },
      ]);
      await expect(tx)
        .to.emit(market, 'BetRejected')
        .withArgs(alice.address, 101n, REASON.EVENT_NOT_OPEN);

      await expect(
        place(market, relayer, 2n, [
          { signer: bob, optionIndex: 0, amount: MAX + 1n },
        ]),
      )
        .to.emit(market, 'BetRejected')
        .withArgs(bob.address, 201n, REASON.AMOUNT_OUT_OF_RANGE);
    });

    // ── 13-4. sweepRake — S15P21A503-557 (ADR-0012) ──
    //
    // `settle` 안에 있는 describe 다. `_sweepable` 을 올리는 유일한 경로가 `settle` 이라
    // 이 블록의 픽스처(`deployWired`·`openEvent`·`place`)가 그대로 필요하다. 밖으로 빼면
    // 100줄짜리 헬퍼를 6벌째 복제하게 된다 (감사 `TST-02`, 정리는 `-568`).
    describe('sweepRake (S15P21A503-557)', () => {
      /** 회수 지갑. 관리자·릴레이어와 별개다 (ADR-0012 §결정 3). */
      async function treasury(): Promise<Signer> {
        const signers = await ethers.getSigners();

        return signers[5]!;
      }

      it('관리자가 아니면 NotAdmin 으로 되돌린다', async () => {
        const { market, relayer, alice } = await deployWired();
        const to = await treasury();

        // 릴레이어도 막힌다 — 회수는 관리자 경로다.
        for (const signer of [relayer, alice]) {
          await expect(
            market.connect(signer).sweepRake(await to.getAddress()),
          ).to.be.revertedWithCustomError(market, 'NotAdmin');
        }
      });

      it('수령 주소가 0 이면 ZeroAddress 로 되돌린다', async () => {
        const { market } = await deployWired();

        await expect(
          market.sweepRake(ethers.ZeroAddress),
        ).to.be.revertedWithCustomError(market, 'ZeroAddress');
      });

      it('정산 전에는 회수할 것이 없어 NothingToSweep 으로 되돌린다', async () => {
        const { market } = await deployWired();
        const to = await treasury();

        // 0 을 전송하고 RakeSwept(to, 0) 을 남기면 "회수했다" 는 기록만 남는다.
        await expect(
          market.sweepRake(await to.getAddress()),
        ).to.be.revertedWithCustomError(market, 'NothingToSweep');
      });

      it('정산이 뗀 rake 5% 를 지정한 주소로 옮긴다', async () => {
        const { token, market, relayer, alice, bob } = await deployWired();
        const to = await treasury();
        const toAddress = await to.getAddress();

        const closesAt = (await now()) + 3_600n;
        await openEvent(market, closesAt);
        await place(market, relayer, 1n, [
          { signer: alice, optionIndex: 0, amount: 6_000n },
          { signer: bob, optionIndex: 1, amount: 4_000n },
        ]);
        await time.increaseTo(closesAt + 1n);
        await market.settle(1n, 0);

        // totalPool 10,000 → rake = 10,000 − floor(10,000 × 95 / 100) = 500
        const rake = 500n;

        await expect(market.sweepRake(toAddress))
          .to.emit(market, 'RakeSwept')
          .withArgs(toAddress, rake);

        expect(await token.balanceOf(toAddress)).to.equal(rake);
        // 적중자(alice)의 배당 9,500 은 그대로 남아 있어야 한다.
        expect(await token.balanceOf(await market.getAddress())).to.equal(
          9_500n,
        );
      });

      it('적중자 0명 정산에서는 판돈 전체를 회수한다', async () => {
        const { token, market, relayer, alice, bob } = await deployWired();
        const to = await treasury();
        const toAddress = await to.getAddress();

        const closesAt = (await now()) + 3_600n;
        await openEvent(market, closesAt);
        await place(market, relayer, 1n, [
          { signer: alice, optionIndex: 0, amount: 6_000n },
          { signer: bob, optionIndex: 1, amount: 4_000n },
        ]);
        await time.increaseTo(closesAt + 1n);

        // 아무도 걸지 않은 2번을 적중으로 확정한다. winnerPool == 0 이라 rake == totalPool 이다.
        await market.settle(1n, 2);

        await expect(market.sweepRake(toAddress))
          .to.emit(market, 'RakeSwept')
          .withArgs(toAddress, 10_000n);

        expect(await token.balanceOf(toAddress)).to.equal(10_000n);
        expect(await token.balanceOf(await market.getAddress())).to.equal(0n);
      });

      it('취소된 이벤트의 예치금은 회수 대상이 아니다', async () => {
        const { token, market, relayer, alice, bob } = await deployWired();
        const to = await treasury();

        await openEvent(market, (await now()) + 3_600n);
        await place(market, relayer, 1n, [
          { signer: alice, optionIndex: 0, amount: 6_000n },
          { signer: bob, optionIndex: 1, amount: 4_000n },
        ]);
        await market.cancel(1n);

        // `cancel` 은 `_rake` 를 부르지 않는다 — 전액 환불이라는 `-190` 완료 기준이
        // 회수 경로에서도 지켜지는지 본다.
        await expect(
          market.sweepRake(await to.getAddress()),
        ).to.be.revertedWithCustomError(market, 'NothingToSweep');

        expect(await token.balanceOf(await market.getAddress())).to.equal(
          10_000n,
        );
      });

      it('여러 정산의 rake 가 누적되고, 회수 후에는 0 에서 다시 쌓인다', async () => {
        const { token, market, relayer, alice, bob, carol } =
          await deployWired();
        const to = await treasury();
        const toAddress = await to.getAddress();

        const closesAt = (await now()) + 3_600n;
        await openEvent(market, closesAt);
        await openEvent(market, closesAt);

        await place(market, relayer, 1n, [
          { signer: alice, optionIndex: 0, amount: 6_000n },
          { signer: bob, optionIndex: 1, amount: 4_000n },
        ]);
        await place(market, relayer, 2n, [
          { signer: carol, optionIndex: 0, amount: 2_000n },
        ]);
        await time.increaseTo(closesAt + 1n);

        await market.settle(1n, 0); // rake 500
        await market.settle(2n, 0); // rake 100

        await expect(market.sweepRake(toAddress))
          .to.emit(market, 'RakeSwept')
          .withArgs(toAddress, 600n);

        // 두 번째 회수는 남은 것이 없다. 누적값이 0 으로 돌아갔다는 증거다.
        await expect(
          market.sweepRake(toAddress),
        ).to.be.revertedWithCustomError(market, 'NothingToSweep');

        expect(await token.balanceOf(toAddress)).to.equal(600n);
      });

      it('회수해도 적중자가 배당을 그대로 받는다', async () => {
        const { token, market, relayer, alice, bob } = await deployWired();
        const to = await treasury();

        const closesAt = (await now()) + 3_600n;
        await openEvent(market, closesAt);
        await place(market, relayer, 1n, [
          { signer: alice, optionIndex: 0, amount: 6_000n },
          { signer: bob, optionIndex: 1, amount: 4_000n },
        ]);
        await time.increaseTo(closesAt + 1n);
        await market.settle(1n, 0);

        // 회수를 **먼저** 한다. `_sweepable` 이 사용자 몫을 침범했다면 아래 수령이 깨진다.
        // 이 테스트가 `마켓 잔액 ≥ Σ rake` 부등식의 실측판이다.
        await market.sweepRake(await to.getAddress());

        // `claimFor` 서명. 그 블록의 `signClaim` 은 이 스코프에서 안 보여 여기서 만든다
        // (`CLAIM_TYPES` 는 최상위에 있다).
        const { chainId } = await ethers.provider.getNetwork();
        const fields = {
          eventId: 1n,
          bettor: alice.address,
          nonce: 1_001n,
          deadline: (await now()) + 7_200n,
        };
        const signature = await alice.signTypedData(
          {
            name: DOMAIN_NAME,
            version: DOMAIN_VERSION,
            chainId,
            verifyingContract: await market.getAddress(),
          },
          CLAIM_TYPES,
          fields,
        );

        await expect(
          market
            .connect(relayer)
            .claimFor(
              fields.eventId,
              fields.bettor,
              fields.nonce,
              fields.deadline,
              signature,
            ),
        )
          .to.emit(market, 'Claimed')
          .withArgs(1n, alice.address, 9_500n);

        expect(await token.balanceOf(alice.address)).to.equal(
          MINTED - 6_000n + 9_500n,
        );
      });
    });

    // ── 13-5. 무승부 정산 — S15P21A503-557 (ADR-0012) ──
    //
    // 무승부는 "선택지" 가 아니라 **"승자가 없다"** 다. KBO 이벤트의 선택지는 2개뿐이고
    // 무승부면 양쪽 다 틀리는데, 그 사실을 넣을 값이 없었다. 예약 번호 255 가 그 자리다.
    describe('무승부 정산 (S15P21A503-557)', () => {
      /** 컨트랙트의 `_NO_WINNER`. `packages/shared` 의 NO_WINNER_OPTION_INDEX 와 같은 값이다. */
      const NO_WINNER = 255;

      async function treasury(): Promise<Signer> {
        const signers = await ethers.getSigners();

        return signers[5]!;
      }

      /** 2지선다 이벤트를 열고 양쪽에 한 명씩 건다. 무승부의 전형적인 모양이다. */
      async function bothSidesBacked() {
        const wired = await deployWired();
        const closesAt = (await now()) + 3_600n;

        await openEvent(wired.market, closesAt, 2);
        await place(wired.market, wired.relayer, 1n, [
          { signer: wired.alice, optionIndex: 0, amount: 6_000n },
          { signer: wired.bob, optionIndex: 1, amount: 4_000n },
        ]);
        await time.increaseTo(closesAt + 1n);

        return wired;
      }

      it('판돈 전체가 회수 대상이 된다', async () => {
        const { token, market } = await bothSidesBacked();
        const toAddress = await (await treasury()).getAddress();

        await expect(market.settle(1n, NO_WINNER))
          .to.emit(market, 'EventSettled')
          // winnerPool = 0, rake = totalPool. 기존 "적중자 0명" 산식 그대로다.
          .withArgs(1n, NO_WINNER, 10_000n, 0n, 10_000n);

        await expect(market.sweepRake(toAddress))
          .to.emit(market, 'RakeSwept')
          .withArgs(toAddress, 10_000n);

        expect(await token.balanceOf(await market.getAddress())).to.equal(0n);
      });

      it('양쪽에 건 사람이 **둘 다** 수령하지 못한다', async () => {
        const { market, relayer, alice, bob } = await bothSidesBacked();
        await market.settle(1n, NO_WINNER);

        // 이긴 쪽이 없으므로 `bet.optionIndex != winningOptionIndex` 가 전원에게 참이다.
        for (const [index, bettor] of [alice, bob].entries()) {
          const { chainId } = await ethers.provider.getNetwork();
          const fields = {
            eventId: 1n,
            bettor: bettor.address,
            nonce: 2_000n + BigInt(index),
            deadline: (await now()) + 7_200n,
          };
          const signature = await bettor.signTypedData(
            {
              name: DOMAIN_NAME,
              version: DOMAIN_VERSION,
              chainId,
              verifyingContract: await market.getAddress(),
            },
            CLAIM_TYPES,
            fields,
          );

          await expect(
            market
              .connect(relayer)
              .claimFor(
                fields.eventId,
                fields.bettor,
                fields.nonce,
                fields.deadline,
                signature,
              ),
          ).to.be.revertedWithCustomError(market, 'NothingToClaim');
        }
      });

      it('예약 번호에는 베팅할 수 없다', async () => {
        const { market, relayer, alice } = await deployWired();
        await openEvent(market, (await now()) + 3_600n, 2);

        // 이 거절이 255 의 안전성을 떠받친다 — 255 에 건 돈이 있으면 winnerPool 이 0 이
        // 아니게 되고, 무승부 정산이 그 사람에게 배당을 주게 된다.
        await expect(
          place(market, relayer, 1n, [
            { signer: alice, optionIndex: NO_WINNER, amount: 2_000n },
          ]),
        )
          .to.emit(market, 'BetRejected')
          .withArgs(alice.address, 101n, REASON.EVENT_NOT_OPEN);
      });

      it('예약 번호가 아닌 범위 밖 값은 여전히 InvalidOption 이다', async () => {
        const { market } = await bothSidesBacked();

        // 2지선다에서 2·3 은 무승부가 아니라 **오타**다. 254 까지 전부 막혀야 한다.
        for (const option of [2, 3, 254]) {
          await expect(
            market.settle(1n, option),
          ).to.be.revertedWithCustomError(market, 'InvalidOption');
        }
      });

      it('3지선다에서 2번은 무승부가 아니라 진짜 선택지다', async () => {
        const { token, market, relayer, alice, carol } = await deployWired();
        const closesAt = (await now()) + 3_600n;

        // **이 테스트가 "왜 255 이고 optionCount 가 아닌가" 의 근거다.**
        // 예약 번호를 `optionCount` 로 뒀다면 아래 2번이 무승부로 읽혀 carol 의 배당이
        // 하우스로 넘어갔을 것이다.
        await openEvent(market, closesAt, 3);
        await place(market, relayer, 1n, [
          { signer: alice, optionIndex: 0, amount: 6_000n },
          { signer: carol, optionIndex: 2, amount: 4_000n },
        ]);
        await time.increaseTo(closesAt + 1n);

        await expect(market.settle(1n, 2))
          .to.emit(market, 'EventSettled')
          // winnerPool = 4,000 이고 rake 는 5% 다 — 전액 회수가 아니다.
          .withArgs(1n, 2, 10_000n, 4_000n, 500n);

        const toAddress = await (await treasury()).getAddress();
        await expect(market.sweepRake(toAddress))
          .to.emit(market, 'RakeSwept')
          .withArgs(toAddress, 500n);

        // 적중자 몫 9,500 은 그대로 남아 있다.
        expect(await token.balanceOf(await market.getAddress())).to.equal(
          9_500n,
        );
      });

      it('취소와 구분된다 — 취소는 회수 대상을 만들지 않는다', async () => {
        const { market } = await bothSidesBacked();
        const toAddress = await (await treasury()).getAddress();

        await market.cancel(1n);

        await expect(
          market.sweepRake(toAddress),
        ).to.be.revertedWithCustomError(market, 'NothingToSweep');
      });
    });
  });

  // ───────────────────────────────────────────────────────────
  // 14. claimFor — S15P21A503-195
  //
  // 이 함수가 **컨트랙트에서 돈이 나가는 유일한 출구**다. `-184` 가 예치하고 `-190` 이
  // 풀을 확정했지만 둘 다 지급하지 않는다.
  //
  // `placeBetBatch` 와 정반대로 **실패는 전부 revert 다.** 거절 로그가 없다. 그래서
  // 이 절의 검증은 "무슨 로그가 났는가" 가 아니라 "무엇으로 되돌았는가" 와
  // **"되돌았을 때 아무것도 바뀌지 않았는가"** 두 가지다.
  //
  // 기대 지급액의 출처는 `packages/test-vectors/payout/settlement.json` 이다.
  // 값을 import 하지 않고 시나리오 번호를 주석으로 가리키는 것은 `-190` 과 같은 방식이다 —
  // contracts 워크스페이스는 `@app/test-vectors` 에 의존하지 않는다.
  // ───────────────────────────────────────────────────────────

  describe('claimFor (S15P21A503-195)', () => {
    const META = ethers.id('수령 검증용 이벤트');
    /** 3개인 이유는 `-190` 과 같다 — 아무도 걸지 않은 선택지를 남겨 "적중자 0명" 을 만든다. */
    const OPTIONS = 3;
    const MIN = 1_000n;
    const MAX = 10_000n;
    const MINTED = 1_000_000n;

    /** secp256k1 위수. `s` 를 뒤집을 때 쓴다 (§11 과 같은 값). */
    const CURVE_ORDER =
      0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;

    type Entry = { signer: Signer; optionIndex: number; amount: bigint };

    /**
     * `dave` 가 넷째다 — `-192` 의 공용 벡터 시나리오 8 이 **승자 3명 + 미적중 1명**이라
     * 셋으로는 모자란다. 한 계정은 한 이벤트에 한 번만 걸 수 있어(ALREADY_PARTICIPATED)
     * 베팅 건수만큼 계정이 필요하다.
     */
    async function deployWired() {
      const [admin, relayer, alice, bob, carol, dave] =
        await ethers.getSigners();

      const token = await ethers.deployContract('PointToken', [admin!.address]);
      const market = await ethers.deployContract('PredictionMarket', [
        await token.getAddress(),
        admin!.address,
        relayer!.address,
      ]);

      await token.setMarket(await market.getAddress());
      for (const user of [alice, bob, carol, dave]) {
        await token.mint(user!.address, MINTED);
      }

      return {
        token,
        market,
        admin: admin!,
        relayer: relayer!,
        alice: alice!,
        bob: bob!,
        carol: carol!,
        dave: dave!,
      };
    }

    async function now(): Promise<bigint> {
      const block = await ethers.provider.getBlock('latest');

      return BigInt(block!.timestamp);
    }

    async function openEvent(market: PredictionMarket, closesAt: bigint) {
      await market.createEvent(META, closesAt, OPTIONS, MIN, MAX);
    }

    async function signBet(
      market: PredictionMarket,
      signer: Signer,
      eventId: bigint,
      entry: Entry,
      nonce: bigint,
    ) {
      const { chainId } = await ethers.provider.getNetwork();

      const fields = {
        eventId,
        bettor: await signer.getAddress(),
        optionIndex: entry.optionIndex,
        amount: entry.amount,
        nonce,
        deadline: (await now()) + 7_200n,
      };

      const signature = await signer.signTypedData(
        {
          name: DOMAIN_NAME,
          version: DOMAIN_VERSION,
          chainId,
          verifyingContract: await market.getAddress(),
        },
        BET_TYPES,
        fields,
      );

      return { ...fields, signature };
    }

    /** 베팅 논스는 `eventId * 100 + 순번`. 수령 논스(`eventId * 1000 + n`)와 겹치지 않는다. */
    async function place(
      market: PredictionMarket,
      relayer: Signer,
      eventId: bigint,
      entries: readonly Entry[],
    ) {
      const requests = [];

      for (const [index, entry] of entries.entries()) {
        requests.push(
          await signBet(
            market,
            entry.signer,
            eventId,
            entry,
            eventId * 100n + BigInt(index + 1),
          ),
        );
      }

      return market.connect(relayer).placeBetBatch(requests);
    }

    async function signClaim(
      market: PredictionMarket,
      signer: Signer,
      eventId: bigint,
      overrides: { nonce?: bigint; deadline?: bigint } = {},
    ) {
      const { chainId } = await ethers.provider.getNetwork();

      const fields = {
        eventId,
        bettor: await signer.getAddress(),
        nonce: overrides.nonce ?? eventId * 1_000n + 1n,
        deadline: overrides.deadline ?? (await now()) + 7_200n,
      };

      const signature = await signer.signTypedData(
        {
          name: DOMAIN_NAME,
          version: DOMAIN_VERSION,
          chainId,
          verifyingContract: await market.getAddress(),
        },
        CLAIM_TYPES,
        fields,
      );

      return { ...fields, signature };
    }

    type SignedClaim = Awaited<ReturnType<typeof signClaim>>;

    function send(
      market: PredictionMarket,
      relayer: Signer,
      claim: SignedClaim & { bettor?: string },
    ) {
      return market
        .connect(relayer)
        .claimFor(
          claim.eventId,
          claim.bettor,
          claim.nonce,
          claim.deadline,
          claim.signature,
        );
    }

    /**
     * 이벤트 하나를 열고 걸고 마감까지 보낸 뒤, 필요하면 확정하거나 취소한다.
     *
     * 네 시나리오가 전부 "베팅 → 마감 → 종결" 이라 여기 묶는다. `settle` 은 마감 이후에만
     * 되므로 `time.increaseTo` 가 반드시 그 사이에 들어가야 한다.
     */
    async function runEvent(
      market: PredictionMarket,
      relayer: Signer,
      eventId: bigint,
      entries: readonly Entry[],
      finish: { settle: number } | { cancel: true } | null,
    ) {
      const closesAt = (await now()) + 3_600n;
      await openEvent(market, closesAt);
      await place(market, relayer, eventId, entries);
      await time.increaseTo(closesAt);

      if (finish === null) return;
      if ('cancel' in finish) await market.cancel(eventId);
      else await market.settle(eventId, finish.settle);
    }

    // ── 14-1. 권한과 대상 ──

    it('릴레이어가 아니면 NotRelayer 로 되돌린다', async () => {
      const { market, admin, relayer, alice } = await deployWired();
      await runEvent(
        market,
        relayer,
        1n,
        [{ signer: alice, optionIndex: 0, amount: MIN }],
        { settle: 0 },
      );

      const claim = await signClaim(market, alice, 1n);

      // 관리자도 안 된다. 수령은 릴레이어 경로다.
      for (const caller of [admin, alice]) {
        await expect(
          send(market, caller, claim),
        ).to.be.revertedWithCustomError(market, 'NotRelayer');
      }
    });

    it('없는 이벤트는 EventNotFound 로 되돌린다', async () => {
      const { market, relayer, alice } = await deployWired();
      await runEvent(
        market,
        relayer,
        1n,
        [{ signer: alice, optionIndex: 0, amount: MIN }],
        { settle: 0 },
      );

      // 0번과 2번. id 는 1부터이므로 0 은 영원히 없는 이벤트다.
      for (const eventId of [0n, 2n]) {
        await expect(
          send(market, relayer, await signClaim(market, alice, eventId)),
        ).to.be.revertedWithCustomError(market, 'EventNotFound');
      }
    });

    // ── 14-2. 서명 · 만료 · 논스 ──

    it('서명자가 bettor 와 다르면 InvalidSignature 로 되돌린다', async () => {
      const { market, relayer, alice, bob } = await deployWired();
      await runEvent(
        market,
        relayer,
        1n,
        [{ signer: alice, optionIndex: 0, amount: MIN }],
        { settle: 0 },
      );

      // bob 이 서명하고 alice 의 수령을 주장한다 — 릴레이어가 bettor 를 적어 넣는 구조라
      // 이것을 막지 않으면 남의 배당을 자기 주소로 빼돌리는 것이 아니라(수취인은 bettor 다)
      // **남의 논스를 태우고 남의 수령을 강제 실행**할 수 있게 된다.
      const forged = { ...(await signClaim(market, bob, 1n)), bettor: alice.address };

      await expect(send(market, relayer, forged)).to.be.revertedWithCustomError(
        market,
        'InvalidSignature',
      );
    });

    it('서명된 eventId 를 바꿔치기하면 InvalidSignature 로 되돌린다', async () => {
      const { market, relayer, alice } = await deployWired();

      await runEvent(
        market,
        relayer,
        1n,
        [{ signer: alice, optionIndex: 0, amount: MIN }],
        { settle: 0 },
      );
      await runEvent(
        market,
        relayer,
        2n,
        [{ signer: alice, optionIndex: 0, amount: MIN }],
        { settle: 0 },
      );

      // 1번 이벤트에 서명해 놓고 2번으로 제출한다. eventId 가 서명 payload 에 있어야
      // 릴레이어가 대상 이벤트를 고를 수 없다.
      const claim = await signClaim(market, alice, 1n);

      await expect(
        send(market, relayer, { ...claim, eventId: 2n }),
      ).to.be.revertedWithCustomError(market, 'InvalidSignature');
    });

    it('bettor 가 0 주소면 InvalidSignature 로 되돌린다', async () => {
      const { market, relayer, alice } = await deployWired();
      await runEvent(
        market,
        relayer,
        1n,
        [{ signer: alice, optionIndex: 0, amount: MIN }],
        { settle: 0 },
      );

      // `ecrecover` 는 복원 실패에도 `address(0)` 을 돌려준다. 0 주소 검사가 없으면
      // "복원 실패" 와 "0 주소가 서명자" 가 같은 값이 되어 통과한다.
      const claim = await signClaim(market, alice, 1n);

      await expect(
        send(market, relayer, {
          ...claim,
          bettor: ethers.ZeroAddress,
          signature: '0x',
        }),
      ).to.be.revertedWithCustomError(market, 'InvalidSignature');
    });

    it('길이·s·v 가 규격 밖이면 InvalidSignature 로 되돌린다', async () => {
      const { market, relayer, alice } = await deployWired();
      await runEvent(
        market,
        relayer,
        1n,
        [{ signer: alice, optionIndex: 0, amount: MIN }],
        { settle: 0 },
      );

      const claim = await signClaim(market, alice, 1n);
      const r = claim.signature.slice(2, 66);
      const s = BigInt(`0x${claim.signature.slice(66, 130)}`);
      const v = Number.parseInt(claim.signature.slice(130, 132), 16);
      const sHex = s.toString(16).padStart(64, '0');
      const flippedV = (v === 27 ? 28 : 27).toString(16).padStart(2, '0');

      const forged = {
        // `(r, s)` 가 유효하면 `(r, n-s)` 도 같은 주소로 복원된다 — 서명 하나에 65바이트
        // 표현이 둘 존재한다. 위쪽 절반을 거부해 하나로 고정한다.
        malleable: `0x${r}${(CURVE_ORDER - s).toString(16).padStart(64, '0')}${flippedV}`,
        // 64바이트 압축 서명(EIP-2098)은 지원하지 않는다.
        compact: `0x${r}${sHex}`,
        // 0x1d = 29. `ecrecover` 가 27·28 밖의 값에 `address(0)` 을 돌려준다.
        badV: `0x${r}${sHex}1d`,
      };

      for (const signature of Object.values(forged)) {
        await expect(
          send(market, relayer, { ...claim, signature }),
        ).to.be.revertedWithCustomError(market, 'InvalidSignature');
      }

      // 원본은 통과한다 — 위의 거부가 서명 형식 때문임을 못 박는다.
      await expect(send(market, relayer, claim)).to.emit(market, 'Claimed');
    });

    it('만료된 서명은 SignatureExpired 로 되돌린다', async () => {
      const { market, relayer, alice } = await deployWired();
      await runEvent(
        market,
        relayer,
        1n,
        [{ signer: alice, optionIndex: 0, amount: MIN }],
        { settle: 0 },
      );

      const expired = await signClaim(market, alice, 1n, {
        deadline: (await now()) - 1n,
      });

      await expect(
        send(market, relayer, expired),
      ).to.be.revertedWithCustomError(market, 'SignatureExpired');

      // 경계는 `deadline` 그 초까지 유효하다 — `placeBetBatch` 와 같은 부등호(`>`)다.
      const edge = await signClaim(market, alice, 1n, {
        deadline: (await now()) + 1n,
      });

      await expect(send(market, relayer, edge)).to.emit(market, 'Claimed');
    });

    it('같은 논스를 다시 쓰면 NonceAlreadyUsed 로 되돌린다', async () => {
      const { market, relayer, alice } = await deployWired();

      await runEvent(
        market,
        relayer,
        1n,
        [{ signer: alice, optionIndex: 0, amount: MIN }],
        { settle: 0 },
      );
      await runEvent(
        market,
        relayer,
        2n,
        [{ signer: alice, optionIndex: 0, amount: MIN }],
        { settle: 0 },
      );

      // 1번을 수령하며 논스 777 을 태운다.
      await send(market, relayer, await signClaim(market, alice, 1n, { nonce: 777n }));
      expect(await market.isNonceUsed(alice.address, 777n)).to.equal(true);

      // 2번은 아직 수령하지 않았지만 논스가 이미 쓰였다 — `AlreadyClaimed` 가 아니라
      // `NonceAlreadyUsed` 여야 한다. 두 방어는 서로 다른 것을 본다(서명 / 사람).
      await expect(
        send(market, relayer, await signClaim(market, alice, 2n, { nonce: 777n })),
      ).to.be.revertedWithCustomError(market, 'NonceAlreadyUsed');

      // 논스를 바꾸면 통과한다.
      await expect(
        send(market, relayer, await signClaim(market, alice, 2n, { nonce: 778n })),
      ).to.emit(market, 'Claimed');
    });

    // ── 14-3. 적중 배당 ──

    it('적중자에게 배당을 지급하고 Claimed 를 남긴다 — 공용 벡터 시나리오 1', async () => {
      const { market, token, relayer, alice, bob, carol } = await deployWired();

      // settlement.json 시나리오 1 "정수 나누어떨어지는 일반 정산"
      //   totalPool 10000 · winnerPool 4000 · rake 500 · netPool 9500
      //   1000 → 2375 · 3000 → 7125 · (미적중) 6000 → 0
      const [aliceBet, bobBet, carolBet] = scenario(1).bets;

      await runEvent(
        market,
        relayer,
        1n,
        [
          { signer: alice, optionIndex: 0, amount: BigInt(aliceBet!.amount) },
          { signer: bob, optionIndex: 0, amount: BigInt(bobBet!.amount) },
          { signer: carol, optionIndex: 1, amount: BigInt(carolBet!.amount) },
        ],
        { settle: 0 },
      );

      const before = await token.balanceOf(alice.address);

      await expect(send(market, relayer, await signClaim(market, alice, 1n)))
        .to.emit(market, 'Claimed')
        .withArgs(1n, alice.address, expectedPayout(1, 1));

      // 로그의 값과 실제로 들어온 값이 같아야 한다. 로그만 보면 둘이 갈라져도 모른다.
      expect(await token.balanceOf(alice.address)).to.equal(
        before + expectedPayout(1, 1),
      );

      await expect(
        send(market, relayer, await signClaim(market, bob, 1n, { nonce: 1_002n })),
      )
        .to.emit(market, 'Claimed')
        .withArgs(1n, bob.address, expectedPayout(1, 2));
    });

    it('절사 먼지가 남는다 — 공용 벡터 시나리오 2', async () => {
      const { market, token, relayer, alice, bob, carol } = await deployWired();

      // settlement.json 시나리오 2 "절사 먼지(dust)가 발생하는 버림(floor) 정산"
      //   totalPool 10000 · winnerPool 3000 · netPool 9500 · winningOptionIndex 1
      //   1000 → 3166 · 2000 → 6333 · 합계 9499 · dust 1
      const s2 = scenario(2);
      const [aliceBet, bobBet, carolBet] = s2.bets;

      await runEvent(
        market,
        relayer,
        1n,
        [
          { signer: alice, optionIndex: 1, amount: BigInt(aliceBet!.amount) },
          { signer: bob, optionIndex: 1, amount: BigInt(bobBet!.amount) },
          { signer: carol, optionIndex: 0, amount: BigInt(carolBet!.amount) },
        ],
        { settle: 1 },
      );

      const marketAddress = await market.getAddress();
      expect(await token.balanceOf(marketAddress)).to.equal(
        BigInt(s2.totalPool),
      );

      await expect(send(market, relayer, await signClaim(market, alice, 1n)))
        .to.emit(market, 'Claimed')
        .withArgs(1n, alice.address, expectedPayout(2, 1));

      await expect(
        send(market, relayer, await signClaim(market, bob, 1n, { nonce: 1_002n })),
      )
        .to.emit(market, 'Claimed')
        .withArgs(1n, bob.address, expectedPayout(2, 2));

      // 10000 - 9499 = 501 (수수료 500 + 먼지 1). 먼지를 회수하는 함수는 없다.
      expect(await token.balanceOf(marketAddress)).to.equal(
        BigInt(s2.rake) + BigInt(s2.dust),
      );
    });

    it('미적중자는 NothingToClaim 으로 되돌린다', async () => {
      const { market, relayer, alice, carol } = await deployWired();
      await runEvent(
        market,
        relayer,
        1n,
        [
          { signer: alice, optionIndex: 0, amount: 1_000n },
          { signer: carol, optionIndex: 1, amount: 6_000n },
        ],
        { settle: 0 },
      );

      await expect(
        send(market, relayer, await signClaim(market, carol, 1n)),
      ).to.be.revertedWithCustomError(market, 'NothingToClaim');
    });

    it('참가하지 않은 계정은 NothingToClaim 으로 되돌린다', async () => {
      const { market, relayer, alice, bob } = await deployWired();
      await runEvent(
        market,
        relayer,
        1n,
        [{ signer: alice, optionIndex: 0, amount: MIN }],
        { settle: 0 },
      );

      // bob 은 이 이벤트에 건 적이 없다. `_bets` 의 `amount` 가 0 이다.
      await expect(
        send(market, relayer, await signClaim(market, bob, 1n)),
      ).to.be.revertedWithCustomError(market, 'NothingToClaim');
    });

    it('정산 전에는 NothingToClaim 으로 되돌린다', async () => {
      const { market, relayer, alice } = await deployWired();

      // 종결시키지 않는다 — 마감만 지난 OPEN 상태다.
      await runEvent(
        market,
        relayer,
        1n,
        [{ signer: alice, optionIndex: 0, amount: MIN }],
        null,
      );

      const claim = await signClaim(market, alice, 1n);

      await expect(send(market, relayer, claim)).to.be.revertedWithCustomError(
        market,
        'NothingToClaim',
      );

      // **되돌았으므로 논스도 함께 풀린다.** 정산 뒤에 같은 서명이 그대로 통해야 한다 —
      // `-196` 의 재시도가 이 성질에 기댄다.
      expect(await market.isNonceUsed(alice.address, claim.nonce)).to.equal(false);

      await market.settle(1n, 0);
      await expect(send(market, relayer, claim)).to.emit(market, 'Claimed');
    });

    it('적중자가 0명이면 참가자 전원이 NothingToClaim 이다 — 공용 벡터 시나리오 3', async () => {
      const { market, token, relayer, alice, bob } = await deployWired();

      // settlement.json 시나리오 3 "적중자 0명 (winnerPool = 0) 시 전원 미지급"
      //   totalPool 5000 · winnerPool 0 · rake 5000 · netPool 0
      // 0번 선택지에 아무도 걸지 않은 채 0번으로 확정한다.
      const s3 = scenario(3);
      const [aliceBet, bobBet] = s3.bets;

      await runEvent(
        market,
        relayer,
        1n,
        [
          { signer: alice, optionIndex: 1, amount: BigInt(aliceBet!.amount) },
          { signer: bob, optionIndex: 2, amount: BigInt(bobBet!.amount) },
        ],
        { settle: 0 },
      );

      // 둘 다 "미적중" 줄에 걸린다. 그래서 `winnerPool` 이 0 인 나눗셈에 닿지 않는다 —
      // 이 테스트가 0 나눗셈이 불가능하다는 사실의 증거다.
      for (const user of [alice, bob]) {
        await expect(
          send(market, relayer, await signClaim(market, user, 1n)),
        ).to.be.revertedWithCustomError(market, 'NothingToClaim');
      }

      // 풀 전체가 마켓에 남는다 (`settle` 이 `rake = totalPool` 로 둔 것과 일치).
      expect(await token.balanceOf(await market.getAddress())).to.equal(
        BigInt(s3.rake),
      );
    });

    // ── 14-4. 취소 환불 ──

    it('취소된 이벤트는 원금을 전액 환불하고 Refunded 를 남긴다 — 공용 벡터 시나리오 4', async () => {
      const { market, token, relayer, alice, bob } = await deployWired();

      // settlement.json 시나리오 4 "경기 취소 (EventCancelled) 전액 원금 환불"
      //   totalPool 8000 · 3000 → 3000 · 5000 → 5000 · 수수료 없음
      const [aliceBet, bobBet] = scenario(4).bets;

      await runEvent(
        market,
        relayer,
        1n,
        [
          { signer: alice, optionIndex: 0, amount: BigInt(aliceBet!.amount) },
          { signer: bob, optionIndex: 1, amount: BigInt(bobBet!.amount) },
        ],
        { cancel: true },
      );

      const before = await token.balanceOf(alice.address);

      await expect(send(market, relayer, await signClaim(market, alice, 1n)))
        .to.emit(market, 'Refunded')
        .withArgs(1n, alice.address, expectedPayout(4, 1));

      expect(await token.balanceOf(alice.address)).to.equal(
        before + expectedPayout(4, 1),
      );

      await expect(
        send(market, relayer, await signClaim(market, bob, 1n, { nonce: 1_002n })),
      )
        .to.emit(market, 'Refunded')
        .withArgs(1n, bob.address, expectedPayout(4, 2));

      // 수수료를 떼지 않는다 — 마켓에 한 푼도 남지 않아야 한다.
      expect(await token.balanceOf(await market.getAddress())).to.equal(0n);
    });

    it('로그가 상태에 따라 갈린다 — 정산은 Claimed 만, 취소는 Refunded 만', async () => {
      const { market, relayer, alice, bob } = await deployWired();

      await runEvent(
        market,
        relayer,
        1n,
        [{ signer: alice, optionIndex: 0, amount: MIN }],
        { settle: 0 },
      );
      await runEvent(
        market,
        relayer,
        2n,
        [{ signer: bob, optionIndex: 0, amount: MIN }],
        { cancel: true },
      );

      // 인덱서가 배당과 환불을 구분해 기록한다. 한쪽이 다른 쪽 로그를 내면
      // 사용자 화면의 내역 종류가 틀린다.
      const settled = send(market, relayer, await signClaim(market, alice, 1n));
      await expect(settled).to.emit(market, 'Claimed');
      await expect(settled).to.not.emit(market, 'Refunded');

      const cancelled = send(market, relayer, await signClaim(market, bob, 2n));
      await expect(cancelled).to.emit(market, 'Refunded');
      await expect(cancelled).to.not.emit(market, 'Claimed');
    });

    it('취소는 적중 여부를 보지 않는다 — 진 쪽도 원금을 받는다', async () => {
      const { market, relayer, alice, bob } = await deployWired();
      await runEvent(
        market,
        relayer,
        1n,
        [
          { signer: alice, optionIndex: 0, amount: 3_000n },
          { signer: bob, optionIndex: 1, amount: 5_000n },
        ],
        { cancel: true },
      );

      // 취소에는 결과가 없으므로 적중도 없다. 두 선택지 모두 원금 그대로다.
      await expect(send(market, relayer, await signClaim(market, bob, 1n)))
        .to.emit(market, 'Refunded')
        .withArgs(1n, bob.address, 5_000n);
    });

    // ── 14-5. 중복 수령 ──

    it('두 번째 수령은 AlreadyClaimed 로 되돌린다 — 배당·환불 양쪽', async () => {
      const { market, token, relayer, alice, bob } = await deployWired();

      await runEvent(
        market,
        relayer,
        1n,
        [{ signer: alice, optionIndex: 0, amount: MIN }],
        { settle: 0 },
      );
      await runEvent(
        market,
        relayer,
        2n,
        [{ signer: bob, optionIndex: 0, amount: MIN }],
        { cancel: true },
      );

      await send(market, relayer, await signClaim(market, alice, 1n));
      await send(market, relayer, await signClaim(market, bob, 2n));

      const afterFirst = {
        alice: await token.balanceOf(alice.address),
        bob: await token.balanceOf(bob.address),
      };

      // **논스를 바꾼 새 서명이다.** 논스만으로는 이것을 막지 못한다 — `_claimed` 가
      // 없으면 여기서 두 번째 지급이 나간다.
      await expect(
        send(market, relayer, await signClaim(market, alice, 1n, { nonce: 9_001n })),
      ).to.be.revertedWithCustomError(market, 'AlreadyClaimed');

      await expect(
        send(market, relayer, await signClaim(market, bob, 2n, { nonce: 9_002n })),
      ).to.be.revertedWithCustomError(market, 'AlreadyClaimed');

      expect(await token.balanceOf(alice.address)).to.equal(afterFirst.alice);
      expect(await token.balanceOf(bob.address)).to.equal(afterFirst.bob);
    });

    it('수령 기록은 이벤트별로 따로다 — 1번을 받아도 2번은 받을 수 있다', async () => {
      const { market, relayer, alice } = await deployWired();

      await runEvent(
        market,
        relayer,
        1n,
        [{ signer: alice, optionIndex: 0, amount: MIN }],
        { settle: 0 },
      );
      await runEvent(
        market,
        relayer,
        2n,
        [{ signer: alice, optionIndex: 0, amount: MIN }],
        { settle: 0 },
      );

      await send(market, relayer, await signClaim(market, alice, 1n));

      await expect(
        send(market, relayer, await signClaim(market, alice, 2n)),
      ).to.emit(market, 'Claimed');
    });

    // ── 14-6. 실패는 되돌린다 ──

    it('실패한 수령은 아무것도 바꾸지 않는다 — 잔액도 논스도', async () => {
      const { market, token, relayer, alice, carol } = await deployWired();
      await runEvent(
        market,
        relayer,
        1n,
        [
          { signer: alice, optionIndex: 0, amount: 1_000n },
          { signer: carol, optionIndex: 1, amount: 6_000n },
        ],
        { settle: 0 },
      );

      const marketAddress = await market.getAddress();
      const before = {
        carol: await token.balanceOf(carol.address),
        market: await token.balanceOf(marketAddress),
      };

      // 미적중자의 수령 시도. `placeBetBatch` 라면 로그를 남기고 넘어갔겠지만
      // 여기서는 트랜잭션 전체가 되돌아간다.
      const claim = await signClaim(market, carol, 1n);
      await expect(send(market, relayer, claim)).to.be.revertedWithCustomError(
        market,
        'NothingToClaim',
      );

      expect(await token.balanceOf(carol.address)).to.equal(before.carol);
      expect(await token.balanceOf(marketAddress)).to.equal(before.market);
      expect(await market.isNonceUsed(carol.address, claim.nonce)).to.equal(false);
    });

    it('성공한 수령만 논스를 소비한다', async () => {
      const { market, relayer, alice } = await deployWired();
      await runEvent(
        market,
        relayer,
        1n,
        [{ signer: alice, optionIndex: 0, amount: MIN }],
        { settle: 0 },
      );

      const claim = await signClaim(market, alice, 1n);
      expect(await market.isNonceUsed(alice.address, claim.nonce)).to.equal(false);

      await send(market, relayer, claim);

      // 성공했으므로 이제 소비됐다. 같은 서명을 다시 내면 `_claimed` 이전에 논스가 막는다.
      expect(await market.isNonceUsed(alice.address, claim.nonce)).to.equal(true);
      await expect(send(market, relayer, claim)).to.be.revertedWithCustomError(
        market,
        'NonceAlreadyUsed',
      );
    });

    // ── 14-7. 공용 벡터 확장 시나리오 (S15P21A503-192) ──
    //
    // 위 14-3·14-4 는 시나리오 1~4 를 **하나씩 손으로 풀어** 검증한다 — 잔액 변화·
    // 미적중 되돌림·로그 구분처럼 시나리오마다 확인할 것이 달라서 그 편이 읽힌다.
    //
    // 여기 넷(5~8)은 확인 대상이 **지급액 하나**라 벡터를 그대로 돌린다. 계정을 벡터의
    // 베팅 건수만큼 자동으로 붙이므로 시나리오를 파일에 추가하면 테스트도 따라 늘어난다.
    describe('공용 벡터 확장 시나리오 (S15P21A503-192)', () => {
      /**
       * 시나리오 하나를 통째로 돌린다 — 베팅 · 마감 · 종결 · 전원 수령까지.
       *
       * 벡터의 `bets` 순서대로 계정을 배정한다. 한 계정은 한 이벤트에 한 번만 걸 수
       * 있어서(ALREADY_PARTICIPATED) 베팅 건수와 계정 수가 같아야 한다.
       */
      async function runScenario(scenarioNumber: number) {
        const s = scenario(scenarioNumber);
        const winOpt = s.winningOptionIndex;
        if (winOpt === undefined) {
          throw new Error(`시나리오 ${scenarioNumber}: winningOptionIndex 누락`);
        }

        const wired = await deployWired();
        const { market, token, relayer } = wired;
        const accounts = [wired.alice, wired.bob, wired.carol, wired.dave];

        if (s.bets.length > accounts.length) {
          throw new Error(
            `시나리오 ${scenarioNumber}: 베팅 ${s.bets.length}건에 계정이 모자란다`,
          );
        }

        const entries = s.bets.map((bet, index) => ({
          signer: accounts[index]!,
          optionIndex: bet.optionIndex,
          amount: BigInt(bet.amount),
        }));

        await runEvent(market, relayer, 1n, entries, { settle: winOpt });

        // 풀 집계가 벡터와 같은지 먼저 본다. 여기가 어긋나면 아래 지급액은 볼 필요가 없다.
        expect(await token.balanceOf(await market.getAddress())).to.equal(
          BigInt(s.totalPool),
        );

        let distributed = 0n;

        for (const [index, bet] of s.bets.entries()) {
          const account = accounts[index]!;
          const expected = BigInt(bet.expectedPayout);
          // 수령 논스는 계정마다 달라야 한다 — 비트맵은 계정별이지만 같은 계정이
          // 두 번 부르는 일이 없으므로 순번으로 충분하다.
          const claim = await signClaim(market, account, 1n, {
            nonce: 1_000n + BigInt(index + 1),
          });

          if (expected === 0n) {
            // 미적중은 지급이 아니라 되돌림이다. 0 을 보내고 로그를 남기면 인덱서가
            // "0 포인트 수령 완료" 로 기록해 사용자가 다시 시도할 수 없게 된다.
            await expect(
              send(market, relayer, claim),
            ).to.be.revertedWithCustomError(market, 'NothingToClaim');
            continue;
          }

          const before = await token.balanceOf(account.address);

          await expect(send(market, relayer, claim))
            .to.emit(market, 'Claimed')
            .withArgs(1n, account.address, expected);

          // 로그의 값과 실제로 옮겨진 값이 같아야 한다.
          expect(await token.balanceOf(account.address)).to.equal(
            before + expected,
          );
          distributed += expected;
        }

        // 벡터의 장부와 실제 토큰 이동이 맞는지 되짚는다.
        expect(distributed).to.equal(BigInt(s.totalDistributed));

        // 마켓에 남은 것은 수수료 + 먼지뿐이다. 먼지를 회수하는 함수는 없다.
        expect(await token.balanceOf(await market.getAddress())).to.equal(
          BigInt(s.rake) + BigInt(s.dust),
        );
      }

      it('시나리오 5 독식 — 적중자 1명이 netPool 전부를 가져간다', async () => {
        await runScenario(5);
      });

      it('시나리오 6 한쪽 쏠림 — 전원이 적중해도 수수료 5% 는 빠진다', async () => {
        // 아무도 틀리지 않았으니 원금 그대로, 로 구현해도 다른 시나리오는
        // 깨지지 않는다. 이 케이스만이 그것을 잡는다.
        await runScenario(6);
      });

      it('시나리오 8 먼지 누적 — 승자가 3명이면 절사도 3번 쌓인다', async () => {
        // 시나리오 2 와 풀이 같고 승자 수만 다르다 (2명 dust 1 → 3명 dust 2).
        await runScenario(8);
      });

      it('시나리오 7 참가 0건 — 빈 풀도 확정되고 0 나눗셈이 없다', async () => {
        const s = scenario(7);
        expect(s.bets).to.have.length(0);

        const { market, token, relayer } = await deployWired();
        const closesAt = (await now()) + 3_600n;
        await openEvent(market, closesAt);
        await time.increaseTo(closesAt);

        // `_rake(0, 0)` 은 `winnerPool == 0` 가지를 타 0 을 낸다 — 특수 분기가 없다.
        await expect(market.settle(1n, s.winningOptionIndex!))
          .to.emit(market, 'EventSettled')
          .withArgs(
            1n,
            s.winningOptionIndex,
            BigInt(s.totalPool),
            BigInt(s.winnerPool),
            BigInt(s.rake),
          );

        expect(await token.balanceOf(await market.getAddress())).to.equal(0n);

        // 참가자가 없으므로 수령할 사람도 없다. `relayer` 자신이 불러도 마찬가지다.
        await expect(
          send(market, relayer, await signClaim(market, relayer, 1n)),
        ).to.be.revertedWithCustomError(market, 'NothingToClaim');
      });
    });
  });

  // ───────────────────────────────────────────────────────────
  // 15. withdrawFor — S15P21A503-198
  //
  // `claimFor` 와 구성이 같지만 **이벤트가 없다.** 인출은 예측 이벤트와 무관해서
  // `createEvent`·`placeBetBatch`·`settle` 없이 "민팅 → 서명 → 호출" 셋이면 끝난다.
  //
  // 이 블록이 지키는 것 셋:
  //   ① 금액이 서명 안에 있다 — 릴레이어가 금액을 고쳐 남의 잔액을 태울 수 없다
  //   ② 소각이 실제로 일어난다 — 잔액과 총발행량이 같은 만큼 준다
  //   ③ 같은 계정이 여러 번 인출할 수 있다 — `claimFor` 와 갈리는 지점
  // ───────────────────────────────────────────────────────────

  describe('withdrawFor (S15P21A503-198)', () => {
    const MINTED = 100_000n;
    const AMOUNT = 1_000n;

    /** secp256k1 위수. `s` 를 뒤집을 때 쓴다 (§11·§14 와 같은 값). */
    const CURVE_ORDER =
      0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;

    async function deployWired() {
      const [admin, relayer, alice, bob] = await ethers.getSigners();

      const token = await ethers.deployContract('PointToken', [admin!.address]);
      const market = await ethers.deployContract('PredictionMarket', [
        await token.getAddress(),
        admin!.address,
        relayer!.address,
      ]);

      // 소각 권한은 마켓 컨트랙트의 **코드**가 갖는다 (ADR-0005). 이 한 줄이 없으면
      // `burnFrom` 이 `NotMarket` 으로 되돌아 이 블록 전체가 실패한다.
      await token.setMarket(await market.getAddress());
      for (const user of [alice, bob]) {
        await token.mint(user!.address, MINTED);
      }

      return {
        token,
        market,
        admin: admin!,
        relayer: relayer!,
        alice: alice!,
        bob: bob!,
      };
    }

    async function now(): Promise<bigint> {
      const block = await ethers.provider.getBlock('latest');

      return BigInt(block!.timestamp);
    }

    /**
     * `signer` 가 서명한다. `account` 를 덮어쓰면 "다른 사람 이름으로 서명한" 요청이 된다.
     *
     * 논스 기본값이 1 이라 같은 테스트에서 두 번 부르려면 `nonce` 를 명시해야 한다.
     */
    async function signWithdraw(
      market: PredictionMarket,
      signer: Signer,
      overrides: {
        account?: string;
        amount?: bigint;
        nonce?: bigint;
        deadline?: bigint;
      } = {},
    ) {
      const { chainId } = await ethers.provider.getNetwork();

      const fields = {
        account: overrides.account ?? (await signer.getAddress()),
        amount: overrides.amount ?? AMOUNT,
        nonce: overrides.nonce ?? 1n,
        deadline: overrides.deadline ?? (await now()) + 7_200n,
      };

      const signature = await signer.signTypedData(
        {
          name: DOMAIN_NAME,
          version: DOMAIN_VERSION,
          chainId,
          verifyingContract: await market.getAddress(),
        },
        WITHDRAW_TYPES,
        fields,
      );

      return { ...fields, signature };
    }

    type SignedWithdraw = Awaited<ReturnType<typeof signWithdraw>>;

    function send(
      market: PredictionMarket,
      relayer: Signer,
      request: SignedWithdraw,
    ) {
      return market
        .connect(relayer)
        .withdrawFor(
          request.account,
          request.amount,
          request.nonce,
          request.deadline,
          request.signature,
        );
    }

    // ── 15-1. 권한 ──

    it('릴레이어가 아니면 NotRelayer 로 되돌린다', async () => {
      const { market, admin, relayer, alice } = await deployWired();
      const request = await signWithdraw(market, alice);

      // 관리자도, 본인도 부를 수 없다. 대납 경로는 릴레이어 하나뿐이다.
      for (const caller of [admin, alice]) {
        await expect(
          send(market, caller, request),
        ).to.be.revertedWithCustomError(market, 'NotRelayer');
      }

      await expect(send(market, relayer, request)).to.emit(market, 'Withdrawn');
    });

    // ── 15-2. 서명 ──

    it('서명자가 account 와 다르면 InvalidSignature 로 되돌린다', async () => {
      const { market, relayer, alice, bob } = await deployWired();

      // 밥이 서명하고 앨리스 주소를 적어 넣는다. 복원 결과가 밥이므로 대조에서 걸린다.
      const forged = await signWithdraw(market, bob, {
        account: alice.address,
      });

      await expect(send(market, relayer, forged)).to.be.revertedWithCustomError(
        market,
        'InvalidSignature',
      );
    });

    it('서명된 amount 를 바꿔치기하면 InvalidSignature 로 되돌린다', async () => {
      const { market, token, relayer, alice } = await deployWired();

      // **이 티켓의 핵심 방어다.** 금액이 서명 payload 에 없었다면 릴레이어가 여기서
      // 잔액 전액을 적어 넣어 남의 포인트를 통째로 태울 수 있다.
      const request = await signWithdraw(market, alice, { amount: AMOUNT });

      await expect(
        send(market, relayer, { ...request, amount: MINTED }),
      ).to.be.revertedWithCustomError(market, 'InvalidSignature');

      // 한 포인트도 타지 않았다.
      expect(await token.balanceOf(alice.address)).to.equal(MINTED);
    });

    it('서명된 nonce·deadline 을 바꿔치기해도 InvalidSignature 로 되돌린다', async () => {
      const { market, relayer, alice } = await deployWired();
      const request = await signWithdraw(market, alice);

      // 논스를 바꾸면 "아직 안 쓴 논스" 가 되지만 서명이 먼저 걸린다.
      // 만료를 늘리면 유효기간을 연장하는 셈인데, 그것도 서명 안에 있다.
      const swapped = [
        { ...request, nonce: request.nonce + 1n },
        { ...request, deadline: request.deadline + 3_600n },
      ];

      for (const forged of swapped) {
        await expect(
          send(market, relayer, forged),
        ).to.be.revertedWithCustomError(market, 'InvalidSignature');
      }
    });

    it('account 가 0 주소면 InvalidSignature 로 되돌린다', async () => {
      const { market, relayer, alice } = await deployWired();

      // `ecrecover` 는 복원 실패에도 `address(0)` 을 돌려준다. 0 주소 검사가 없으면
      // "복원 실패" 와 "0 주소가 서명자" 가 같은 값이 되어 통과한다.
      const request = await signWithdraw(market, alice);

      await expect(
        send(market, relayer, {
          ...request,
          account: ethers.ZeroAddress,
          signature: '0x',
        }),
      ).to.be.revertedWithCustomError(market, 'InvalidSignature');
    });

    it('길이·s·v 가 규격 밖이면 InvalidSignature 로 되돌린다', async () => {
      const { market, relayer, alice } = await deployWired();

      const request = await signWithdraw(market, alice);
      const r = request.signature.slice(2, 66);
      const s = BigInt(`0x${request.signature.slice(66, 130)}`);
      const v = Number.parseInt(request.signature.slice(130, 132), 16);
      const sHex = s.toString(16).padStart(64, '0');
      const flippedV = (v === 27 ? 28 : 27).toString(16).padStart(2, '0');

      const forged = {
        // `(r, s)` 가 유효하면 `(r, n-s)` 도 같은 주소로 복원된다 — 서명 하나에 65바이트
        // 표현이 둘 존재한다. 위쪽 절반을 거부해 하나로 고정한다.
        malleable: `0x${r}${(CURVE_ORDER - s).toString(16).padStart(64, '0')}${flippedV}`,
        // 64바이트 압축 서명(EIP-2098)은 지원하지 않는다.
        compact: `0x${r}${sHex}`,
        // 0x1d = 29. `ecrecover` 가 27·28 밖의 값에 `address(0)` 을 돌려준다.
        badV: `0x${r}${sHex}1d`,
      };

      for (const signature of Object.values(forged)) {
        await expect(
          send(market, relayer, { ...request, signature }),
        ).to.be.revertedWithCustomError(market, 'InvalidSignature');
      }

      // 원본은 통과한다 — 위의 거부가 서명 형식 때문임을 못 박는다.
      await expect(send(market, relayer, request)).to.emit(market, 'Withdrawn');
    });

    // ── 15-3. 만료 ──

    it('만료된 서명은 SignatureExpired 로 되돌린다', async () => {
      const { market, relayer, alice } = await deployWired();

      const expired = await signWithdraw(market, alice, {
        deadline: (await now()) - 1n,
      });

      await expect(send(market, relayer, expired)).to.be.revertedWithCustomError(
        market,
        'SignatureExpired',
      );
    });

    it('deadline 과 같은 초까지는 유효하다', async () => {
      const { market, relayer, alice } = await deployWired();

      // 다음 블록의 timestamp 를 deadline 과 정확히 같게 맞춘다.
      // 조건이 `>` 라서 이 경계는 통과해야 한다.
      const deadline = (await now()) + 60n;
      const request = await signWithdraw(market, alice, { deadline });
      await time.setNextBlockTimestamp(deadline);

      await expect(send(market, relayer, request)).to.emit(market, 'Withdrawn');
    });

    // ── 15-4. 논스 ──

    it('같은 논스를 다시 쓰면 NonceAlreadyUsed 로 되돌린다', async () => {
      const { market, relayer, alice } = await deployWired();
      const request = await signWithdraw(market, alice);

      await send(market, relayer, request);

      expect(await market.isNonceUsed(alice.address, request.nonce)).to.equal(
        true,
      );
      await expect(send(market, relayer, request)).to.be.revertedWithCustomError(
        market,
        'NonceAlreadyUsed',
      );
    });

    it('논스만 다르면 같은 계정이 여러 번 인출한다 — claimFor 와 갈리는 지점', async () => {
      const { market, token, relayer, alice } = await deployWired();

      // 수령은 이벤트당 한 번이라 `_claimed` 표식이 두 번째를 막는다.
      // 인출에는 그 상한이 없다 — 잔액이 남아 있으면 몇 번이든 뺄 수 있어야 한다.
      for (const nonce of [1n, 2n, 3n]) {
        await send(market, relayer, await signWithdraw(market, alice, { nonce }));
      }

      expect(await token.balanceOf(alice.address)).to.equal(
        MINTED - AMOUNT * 3n,
      );
    });

    // ── 15-5. 금액과 잔액 ──

    it('금액이 0 이면 InvalidAmount 로 되돌린다', async () => {
      const { market, relayer, alice } = await deployWired();

      // 통과시키면 `Withdrawn(alice, 0, nonce)` 가 남아 `-199` 가 0 포인트짜리
      // 인출 내역을 만든다. 온체인 로그는 되돌릴 수 없다.
      const zero = await signWithdraw(market, alice, { amount: 0n });

      await expect(send(market, relayer, zero)).to.be.revertedWithCustomError(
        market,
        'InvalidAmount',
      );
    });

    it('잔액보다 많이 인출하면 InsufficientBalance 로 되돌린다', async () => {
      const { market, token, relayer, alice } = await deployWired();

      const tooMuch = await signWithdraw(market, alice, {
        amount: MINTED + 1n,
      });

      await expect(send(market, relayer, tooMuch)).to.be.revertedWithCustomError(
        market,
        'InsufficientBalance',
      );
      expect(await token.balanceOf(alice.address)).to.equal(MINTED);
    });

    it('잔액 전액은 인출된다 — 경계', async () => {
      const { market, token, relayer, alice } = await deployWired();

      await send(market, relayer, await signWithdraw(market, alice, {
        amount: MINTED,
      }));

      expect(await token.balanceOf(alice.address)).to.equal(0n);
    });

    // ── 15-6. 소각과 로그 ──

    it('포인트를 소각한다 — 잔액과 총발행량이 같은 만큼 준다', async () => {
      const { market, token, relayer, alice } = await deployWired();
      const supplyBefore = await token.totalSupply();

      await send(market, relayer, await signWithdraw(market, alice));

      // 인출은 돈이 어디론가 옮겨 가는 것이 아니라 **사라지는** 것이다.
      // 마켓 잔액이 늘지 않는다는 사실이 `claimFor`(transfer) 와의 차이다.
      expect(await token.balanceOf(alice.address)).to.equal(MINTED - AMOUNT);
      expect(await token.totalSupply()).to.equal(supplyBefore - AMOUNT);
      expect(await token.balanceOf(await market.getAddress())).to.equal(0n);
    });

    it('Withdrawn 을 인자 그대로 발행한다', async () => {
      const { market, relayer, alice } = await deployWired();
      const request = await signWithdraw(market, alice, {
        amount: 7_777n,
        nonce: 42n,
      });

      // 인덱서(`-199`)가 이 세 값으로 인출 내역을 확정한다.
      await expect(send(market, relayer, request))
        .to.emit(market, 'Withdrawn')
        .withArgs(alice.address, 7_777n, 42n);
    });

    it('PointToken 의 소각 로그가 같은 트랜잭션에 함께 뜬다', async () => {
      const { market, token, relayer, alice } = await deployWired();

      // `Withdrawn` 과 `Transfer(to = 0x0)` 는 짝이다 — 컨트랙트 주석이 그렇게 적어 두었고,
      // 지갑·탐색기는 후자만 보고 잔액 변화를 읽는다.
      await expect(send(market, relayer, await signWithdraw(market, alice)))
        .to.emit(token, 'Transfer')
        .withArgs(alice.address, ethers.ZeroAddress, AMOUNT);
    });

    // ── 15-7. 실패는 되돌린다 ──

    it('실패한 인출은 아무것도 바꾸지 않는다 — 잔액도 총발행량도 논스도', async () => {
      const { market, token, relayer, alice } = await deployWired();
      const supplyBefore = await token.totalSupply();

      // `placeBetBatch` 라면 로그를 남기고 넘어갔겠지만 여기서는 전체가 되돌아간다.
      const tooMuch = await signWithdraw(market, alice, {
        amount: MINTED + 1n,
      });
      await expect(send(market, relayer, tooMuch)).to.be.revertedWithCustomError(
        market,
        'InsufficientBalance',
      );

      expect(await token.balanceOf(alice.address)).to.equal(MINTED);
      expect(await token.totalSupply()).to.equal(supplyBefore);

      // 논스도 풀려 있다 — 잔액을 채운 뒤 **같은 서명으로** 재시도할 수 있다.
      expect(await market.isNonceUsed(alice.address, tooMuch.nonce)).to.equal(
        false,
      );
    });
  });

  // ───────────────────────────────────────────────────────────
  // 16. previewOdds — 현재 풀 기준 팀별 배당률 (S15P21A503-316)
  describe('previewOdds (S15P21A503-316)', () => {
    const META = ethers.id('예상 배당 조회 검증용 이벤트');
    const MINTED = 1_000_000n;

    type Entry = { signer: Signer; optionIndex: number; amount: bigint };

    /**
     * 계정 5개를 민팅한다 — 스냅샷 A 가 베팅 5건이고, 한 계정은 한 이벤트에 한 번만 걸 수
     * 있어서(ALREADY_PARTICIPATED) 건수만큼 계정이 필요하다.
     */
    async function deployWired() {
      const [admin, relayer, ...bettors] = await ethers.getSigners();
      const accounts = bettors.slice(0, 5);

      const token = await ethers.deployContract('PointToken', [admin!.address]);
      const market = await ethers.deployContract('PredictionMarket', [
        await token.getAddress(),
        admin!.address,
        relayer!.address,
      ]);

      await token.setMarket(await market.getAddress());
      for (const user of accounts) await token.mint(user.address, MINTED);

      return { token, market, admin: admin!, relayer: relayer!, accounts };
    }

    async function now(): Promise<bigint> {
      const block = await ethers.provider.getBlock('latest');

      return BigInt(block!.timestamp);
    }

    async function place(
      market: PredictionMarket,
      relayer: Signer,
      eventId: bigint,
      entries: readonly Entry[],
    ) {
      const { chainId } = await ethers.provider.getNetwork();
      const domain = {
        name: DOMAIN_NAME,
        version: DOMAIN_VERSION,
        chainId,
        verifyingContract: await market.getAddress(),
      };
      const deadline = (await now()) + 7_200n;
      const requests = [];

      for (const [index, entry] of entries.entries()) {
        const fields = {
          eventId,
          bettor: await entry.signer.getAddress(),
          optionIndex: entry.optionIndex,
          amount: entry.amount,
          nonce: eventId * 100n + BigInt(index + 1),
          deadline,
        };

        requests.push({
          ...fields,
          signature: await entry.signer.signTypedData(
            domain,
            BET_TYPES,
            fields,
          ),
        });
      }

      return market.connect(relayer).placeBetBatch(requests);
    }

    async function claim(
      market: PredictionMarket,
      relayer: Signer,
      signer: Signer,
      eventId: bigint,
      nonce: bigint,
    ) {
      const { chainId } = await ethers.provider.getNetwork();
      const fields = {
        eventId,
        bettor: await signer.getAddress(),
        nonce,
        deadline: (await now()) + 7_200n,
      };

      const signature = await signer.signTypedData(
        {
          name: DOMAIN_NAME,
          version: DOMAIN_VERSION,
          chainId,
          verifyingContract: await market.getAddress(),
        },
        CLAIM_TYPES,
        fields,
      );

      return market
        .connect(relayer)
        .claimFor(eventId, fields.bettor, nonce, fields.deadline, signature);
    }

    async function preview(market: PredictionMarket, eventId: bigint, optionIndex: number) {
      const [available, netPool, optionPool] = await market.previewOdds(eventId, optionIndex);
      return { available, netPool, optionPool };
    }

    function expectUnavailable(result: Awaited<ReturnType<typeof preview>>, label: string) {
      expect(result, label).to.deep.equal({ available: false, netPool: 0n, optionPool: 0n });
    }

    /** 스냅샷 하나를 체인에 그대로 세운다. 풀 집계가 벡터와 같은지 먼저 확인한다. */
    async function buildSnapshot(key: string) {
      const vector = snapshot(key);
      const wired = await deployWired();
      const { market, token, relayer, accounts } = wired;

      if (vector.bets.length > accounts.length) {
        throw new Error(
          `스냅샷 ${key}: 베팅 ${vector.bets.length}건에 계정이 모자란다`,
        );
      }

      const closesAt = (await now()) + 3_600n;
      await market.createEvent(
        META,
        closesAt,
        vector.optionCount,
        BigInt(vector.minBet),
        BigInt(vector.maxBet),
      );

      await place(
        market,
        relayer,
        1n,
        vector.bets.map((bet, index) => ({
          signer: accounts[index]!,
          optionIndex: bet.optionIndex,
          amount: BigInt(bet.amount),
        })),
      );

      // 여기가 어긋나면 아래 배당률은 볼 필요가 없다 — 다른 풀을 보고 있다는 뜻이다.
      expect(
        await token.balanceOf(await market.getAddress()),
        `스냅샷 ${key} 의 totalPool`,
      ).to.equal(BigInt(vector.totalPool));

      return { ...wired, vector, closesAt };
    }

    for (const key of ['A', 'B', 'C', 'D']) {
      it('스냅샷 ' + key + ' — 개인 금액 없이 팀별 배당률을 산정한다', async () => {
        const { market, vector } = await buildSnapshot(key);
        for (const option of vector.options) {
          const result = await preview(market, 1n, option.optionIndex);
          if (!option.available) {
            expectUnavailable(result, vector.name);
            continue;
          }
          expect(result).to.deep.equal({
            available: true,
            netPool: BigInt(option.netPool),
            optionPool: BigInt(option.optionPool),
          });
          expect(result.netPool * 10_000n / result.optionPool).to.equal(BigInt(option.expectedOddsBp));
          expect(BigInt(vector.totalPool) - result.netPool).to.equal(BigInt(option.rake));
        }
      });
    }

    it('ABI는 금액 입력 없이 available·netPool·optionPool 순서다', async () => {
      const { market } = await deployWired();
      const fn = market.interface.getFunction('previewOdds')!;
      expect(fn.inputs.map((input) => input.name)).to.deep.equal(['eventId', 'optionIndex']);
      expect(fn.outputs.map((output) => output.name)).to.deep.equal(PREVIEW_VECTORS.returns.order);
    });

    it('베팅하지 않은 계정도 양 팀의 동일한 배당률을 조회한다', async () => {
      const { market } = await buildSnapshot('A');
      const outsider = (await ethers.getSigners())[9]!;
      for (const index of [0, 1]) {
        expect(await market.connect(outsider).previewOdds(1n, index)).to.deep.equal(
          await market.previewOdds(1n, index),
        );
      }
    });

    it('추가 베팅이 체결되면 양 팀의 배당률이 바뀐다', async () => {
      const { market, relayer, accounts } = await deployWired();
      await market.createEvent(META, (await now()) + 3_600n, 2, 1_000n, 10_000n);
      await place(market, relayer, 1n, [
        { signer: accounts[0]!, optionIndex: 0, amount: 1_000n },
        { signer: accounts[1]!, optionIndex: 1, amount: 1_000n },
      ]);
      for (const index of [0, 1]) {
        const before = await preview(market, 1n, index);
        expect(before.netPool * 10_000n / before.optionPool).to.equal(19_000n);
      }
      await place(market, relayer, 1n, [{ signer: accounts[2]!, optionIndex: 0, amount: 2_000n }]);
      const first = await preview(market, 1n, 0);
      const second = await preview(market, 1n, 1);
      expect(first.netPool * 10_000n / first.optionPool).to.equal(12_666n);
      expect(second.netPool * 10_000n / second.optionPool).to.equal(38_000n);
    });

    it('스냅샷 B — 수수료를 5%로 따로 내리는 오류를 잡는다', async () => {
      const { market, vector } = await buildSnapshot('B');
      const result = await preview(market, 1n, 0);
      expect(result.netPool).to.not.equal(BigInt(vector.totalPool) - BigInt(vector.wrongRakeIfFloored!));
    });

    for (const terminal of PREVIEW_VECTORS.terminalStates.cases) {
      it('종결 상태 — ' + terminal.name, async () => {
        const { market, closesAt } = await buildSnapshot(terminal.snapshot);
        if (terminal.state === 'CANCELLED') await market.cancel(1n);
        else {
          await time.increaseTo(closesAt);
          await market.settle(1n, terminal.winningOptionIndex!);
        }
        for (const option of terminal.options) {
          const result = await preview(market, 1n, option.optionIndex);
          if (!option.available) expectUnavailable(result, terminal.name);
          else {
            const expected = snapshotOption(terminal.snapshot, option.optionIndex);
            expect(result).to.deep.equal({ available: true, netPool: BigInt(expected.netPool), optionPool: BigInt(expected.optionPool) });
          }
        }
      });
    }

    it('없는 이벤트·선택지와 빈 풀은 false 및 숫자 0을 반환한다', async () => {
      const { market } = await buildSnapshot('A');
      for (const bad of PREVIEW_VECTORS.unavailableInputs.cases) {
        expectUnavailable(await preview(market, BigInt(bad.eventId), bad.optionIndex), bad.name);
      }
      await market.createEvent(META, (await now()) + 3_600n, 2, 1_000n, 10_000n);
      for (const index of [0, 1]) expectUnavailable(await preview(market, 2n, index), '참가 0건');
    });

    it('마감 후 정산 전에도 조회되며 잔액·논스·풀을 변경하지 않는다', async () => {
      const { market, token, accounts, closesAt } = await buildSnapshot('A');
      const balance = await token.balanceOf(await market.getAddress());
      const before = await preview(market, 1n, 0);
      await time.increaseTo(closesAt);
      expect(await preview(market, 1n, 0)).to.deep.equal(before);
      await preview(market, 0n, 0);
      await preview(market, 1n, 2);
      expect(await token.balanceOf(await market.getAddress())).to.equal(balance);
      expect(await market.isNonceUsed(accounts[0]!.address, 1_001n)).to.equal(false);
    });

    for (const number of PREVIEW_VECTORS.settlementConsistency.settlementScenarioNumbers) {
      it('정산 산식 일치 — 공용 벡터 시나리오 ' + number, async () => {
        const s = scenario(number);
        const winOpt = s.winningOptionIndex!;
        const { market, relayer, accounts } = await deployWired();
        const closesAt = (await now()) + 3_600n;
        await market.createEvent(META, closesAt, 3, 1_000n, 10_000n);
        await place(market, relayer, 1n, s.bets.map((bet, index) => ({
          signer: accounts[index]!, optionIndex: bet.optionIndex, amount: BigInt(bet.amount),
        })));
        const before = await preview(market, 1n, winOpt);
        await time.increaseTo(closesAt);
        await market.settle(1n, winOpt);
        expect(await preview(market, 1n, winOpt)).to.deep.equal(before);
        expect(before.available).to.equal(true);
        for (const [index, bet] of s.bets.entries()) {
          if (bet.optionIndex !== winOpt) continue;
          // 표시용 oddsBp는 내림된 값이므로 정산 대조에는 원래 분자·분모를 쓴다.
          const payout = BigInt(bet.amount) * before.netPool / before.optionPool;
          expect(payout).to.equal(BigInt(bet.expectedPayout));
          await expect(claim(market, relayer, accounts[index]!, 1n, 1_000n + BigInt(index + 1)))
            .to.emit(market, 'Claimed').withArgs(1n, accounts[index]!.address, payout);
        }
      });
    }

    // ───────────────────────────────────────────────────────────
    // 17. previewOddsMany — 배당률 묶음 조회 (S15P21A503-707 · ADR-0017)
    //
    // §16 **안에** 둔다. 위 `deployWired`·`place`·`buildSnapshot`·`preview` 를 그대로
    // 쓰기 때문이다. 밖으로 빼면 그 넷을 복제해야 하고, 그러면 **두 조회가 서로 다른
    // 하네스에서 검증되어** "단건과 묶음이 같은 답을 준다" 는 이 절의 핵심 주장이
    // 하네스 차이에 오염된다.
    //
    // 이 절이 지키려는 것은 하나다 — **묶음은 단건을 N번 부른 것과 구별되지 않는다.**
    // 그것이 깨지면 목록(묶음)과 상세(단건)가 같은 경기에 다른 배당을 그린다.
    // ───────────────────────────────────────────────────────────
    describe('previewOddsMany (S15P21A503-707)', () => {
      type Query = { eventId: bigint; optionIndex: number };

      /** 묶음 결과를 단건 모양(`preview`)의 배열로 되돌린다. 두 답을 같은 자로 재기 위해서다. */
      async function previewMany(market: PredictionMarket, queries: readonly Query[]) {
        // typechain 이 만든 시그니처는 가변 배열을 받는다. 헬퍼 쪽을 가변으로 열면
        // 호출자가 넘긴 배열을 여기서 고칠 수 있게 되므로, 복사해 넘긴다.
        const [available, netPool, optionPool] = await market.previewOddsMany([...queries]);

        expect(
          [available.length, netPool.length, optionPool.length],
          '반환 배열 셋의 길이가 입력과 같다',
        ).to.deep.equal([queries.length, queries.length, queries.length]);

        return queries.map((_, i) => ({
          available: available[i]!,
          netPool: netPool[i]!,
          optionPool: optionPool[i]!,
        }));
      }

      /** 같은 쌍들을 단건으로 N번 물어 본 답. 묶음의 기대값은 언제나 이것이다. */
      async function previewEach(market: PredictionMarket, queries: readonly Query[]) {
        const results = [];
        for (const q of queries) results.push(await preview(market, q.eventId, q.optionIndex));

        return results;
      }

      for (const key of ['A', 'B', 'C', 'D']) {
        it('스냅샷 ' + key + ' — 묶음이 단건 N회와 같은 답을 준다', async () => {
          const { market, vector } = await buildSnapshot(key);
          const queries = vector.options.map((option) => ({
            eventId: 1n,
            optionIndex: option.optionIndex,
          }));

          expect(await previewMany(market, queries)).to.deep.equal(
            await previewEach(market, queries),
          );
        });
      }

      it('입력 순서를 그대로 지키고 중복 쌍도 각각 답한다', async () => {
        const { market } = await buildSnapshot('A');
        // 오름차순이 아니고, 같은 쌍이 두 번 들어 있다. 구현이 정렬하거나 중복을
        // 합치면 여기서 자리가 어긋난다 — 서버는 **자리로** 결과를 되짚는다.
        const queries: Query[] = [
          { eventId: 1n, optionIndex: 1 },
          { eventId: 1n, optionIndex: 0 },
          { eventId: 1n, optionIndex: 1 },
        ];
        const many = await previewMany(market, queries);

        expect(many).to.deep.equal(await previewEach(market, queries));
        expect(many[0], '같은 쌍은 같은 답이다').to.deep.equal(many[2]);
        expect(many[0], '다른 선택지는 다른 답이다').to.not.deep.equal(many[1]);
      });

      it('여러 이벤트를 한 번에 섞어 물을 수 있다 — 목록 한 쪽이 곧 이 모양이다', async () => {
        const { market, relayer, accounts } = await buildSnapshot('A');

        // 두 번째 이벤트. 풀 구성이 1번과 다르도록 금액을 다르게 건다.
        await market.createEvent(META, (await now()) + 3_600n, 2, 1_000n, 10_000n);
        await place(market, relayer, 2n, [
          { signer: accounts[0]!, optionIndex: 0, amount: 3_000n },
          { signer: accounts[1]!, optionIndex: 1, amount: 1_000n },
        ]);

        const queries: Query[] = [
          { eventId: 1n, optionIndex: 0 },
          { eventId: 2n, optionIndex: 0 },
          { eventId: 1n, optionIndex: 1 },
          { eventId: 2n, optionIndex: 1 },
        ];
        const many = await previewMany(market, queries);

        expect(many).to.deep.equal(await previewEach(market, queries));
        expect(many[0], '이벤트가 다르면 답도 다르다').to.not.deep.equal(many[1]);
      });

      it('빈 배열은 되돌지 않고 빈 배열 셋을 준다', async () => {
        const { market } = await buildSnapshot('A');

        // 온체인 이벤트가 하나도 없는 쪽을 서버가 그대로 넘길 수 있어야 한다.
        // 되돌면 호출자가 "빈 쪽" 분기를 따로 들고 있어야 한다.
        expect(await market.previewOddsMany([])).to.deep.equal([[], [], []]);
      });

      it('조회 불가 쌍이 섞여도 되돌지 않고 그 자리만 false 다', async () => {
        const { market } = await buildSnapshot('A');
        const queries: Query[] = [
          { eventId: 1n, optionIndex: 0 },
          { eventId: 0n, optionIndex: 0 }, // 없는 이벤트 (id 는 1부터)
          { eventId: 99n, optionIndex: 0 }, // 아직 만들어지지 않은 이벤트
          { eventId: 1n, optionIndex: 200 }, // 없는 선택지
          { eventId: 1n, optionIndex: 1 },
        ];
        const many = await previewMany(market, queries);

        expect(many).to.deep.equal(await previewEach(market, queries));
        // 🔴 한 쌍이 되돌면 **나머지 전부가 함께 사라진다.** 단건이 revert 하지 않기로 한
        // 판단(`-316`)이 묶음에서 훨씬 비싸진다는 것이 이 스펙이 지키는 성질이다.
        expect(many.map((r) => r.available)).to.deep.equal([true, false, false, false, true]);
      });

      for (const terminal of PREVIEW_VECTORS.terminalStates.cases) {
        it('종결 상태에서도 단건과 일치한다 — ' + terminal.name, async () => {
          const { market, closesAt } = await buildSnapshot(terminal.snapshot);
          if (terminal.state === 'CANCELLED') await market.cancel(1n);
          else {
            await time.increaseTo(closesAt);
            await market.settle(1n, terminal.winningOptionIndex!);
          }

          const queries = terminal.options.map((option) => ({
            eventId: 1n,
            optionIndex: option.optionIndex,
          }));

          expect(await previewMany(market, queries)).to.deep.equal(
            await previewEach(market, queries),
          );
        });
      }

      it('🔴 목록 한 쪽이 eth_call 1건으로 끝난다 — 이 함수의 존재 이유다', async () => {
        const { market } = await buildSnapshot('A');
        const queries: Query[] = [
          { eventId: 1n, optionIndex: 0 },
          { eventId: 1n, optionIndex: 1 },
        ];

        // `provider.call` 이 `eth_call` 한 건과 1:1 이다. `send` 를 감싸면 세지지 않는다 —
        // hardhat-ethers 의 프로바이더는 `call` 안에서 내부 request 로 바로 내려간다.
        const count = { batched: 0, single: 0 };
        const provider = ethers.provider;
        const original = provider.call.bind(provider);
        let bucket: 'batched' | 'single' | null = null;

        provider.call = async (tx: Parameters<typeof original>[0]) => {
          if (bucket !== null) count[bucket] += 1;

          return original(tx);
        };

        try {
          bucket = 'batched';
          await market.previewOddsMany(queries);
          bucket = 'single';
          for (const q of queries) await market.previewOdds(q.eventId, q.optionIndex);
        } finally {
          bucket = null;
          provider.call = original;
        }

        // 선택지 2개짜리 이벤트 하나로도 차이가 보인다. 서버 쪽 비율은 이벤트 수만큼
        // 곱해진다 — 공개 목록 8건 × 2선택지면 16 → 1 이다 (ADR-0017 §근거).
        expect(count).to.deep.equal({ batched: 1, single: 2 });
      });

      it('배당률 상한(ODDS_MAX_CALLS=200)만큼의 쌍이 한 번에 들어간다', async () => {
        const { market } = await buildSnapshot('A');

        // S15P21A503-641 이 둔 상한이 곧 "한 쪽이 만들 수 있는 최대 콜 수" 다.
        // 그만큼을 한 호출에 실을 수 없으면 이 함수가 그 상한을 해소하지 못한다.
        const queries: Query[] = Array.from({ length: 200 }, (_, i) => ({
          eventId: 1n,
          optionIndex: i % 2,
        }));
        const many = await previewMany(market, queries);

        expect(many.every((r) => r.available)).to.equal(true);

        // 길이 상한을 컨트랙트에 두지 않았으므로(ADR-0017) 실제 한계는 노드의 가스
        // 상한이다. 그 값을 여기서 재서 **호출자가 몇 개씩 끊을지 정할 근거**를 남긴다.
        const gas = await market.previewOddsMany.estimateGas(queries);
        expect(gas, `200쌍 가스 = ${gas}`).to.be.lessThan(30_000_000n);
      });
    });
  });
});
