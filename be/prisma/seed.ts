// 로컬 개발용 시드 (S15P21A503-156).
//
// **이 스크립트는 실행할 때마다 아래 7테이블을 비우고 다시 채운다.**
// ID 를 1 부터 다시 매기기 위해서다 — 세 사람이 `/events/3` 을 같은 것으로 이야기하려면
// 재실행해도 ID 가 같아야 한다. `pnpm seed` 로만 실행되며 자동 실행 경로는 없다 —
// prisma.config.ts 의 migrations.seed 를 비워 뒀기 때문이다. 거기에 등록하면
// `prisma migrate dev` 가 DB 를 리셋할 때 시드가 저절로 돌아 초기화 시점이 흐려진다.
//
// 넣는 것은 "무엇이 존재하는가"(유저·이벤트) 뿐이고
// "누가 무엇을 했는가"(bets·point_transactions·mileage_grants)는 넣지 않는다.
// 그건 그것을 생산하는 티켓(174·185)의 몫이다.
//
// ⚠️ betting_events 는 원래 인덱서가 채우는 프로젝션이다. 여기서는 체인 없이 흉내내므로
//    시드 이벤트에 대응하는 온체인 이벤트가 존재하지 않는다.
//    185 구현 후 시드 이벤트에 실제 베팅을 걸면 릴레이어 제출이 revert 한다.
import 'dotenv/config';

import { PrismaPg } from '@prisma/adapter-pg';
import {
  BETTING_EVENT_STATUSES,
  RAFFLE_EVENT_STATUSES,
  computeMetadataHash,
} from '@app/shared';
import { HDNodeWallet, Mnemonic } from 'ethers';

import { PrismaClient } from '../src/generated/prisma/client';
import { hashPassword, verifyPassword } from '../src/modules/auth/password';

// ─────────────────────────────────────────────────────────────
// 상수
// ─────────────────────────────────────────────────────────────

/** hardhat 이 기본으로 쓰는 공개 니모닉. 팀원 누구나 같은 20개 계정을 얻는다. */
const HARDHAT_MNEMONIC =
  'test test test test test test test test test test test junk';

/**
 * 계정 배정. 0 번이 관리자인 것은 be/.env.example 이 이미 정한 값이다
 * ("로컬 hardhat 은 0번 계정 키를 그대로 쓰면 된다").
 * 1 번은 릴레이어 몫으로 비워 둔다 — 관리자와 같은 계정을 쓰면 트랜잭션 nonce 가 경쟁한다.
 */
const ADMIN_ACCOUNT_INDEX = 0;
const FIRST_USER_ACCOUNT_INDEX = 2;
const USER_COUNT = 5;

/** 로컬 개발 전용 공통 비밀번호. 시드 계정 전부 이 값으로 로그인한다. */
const COMMON_PASSWORD = 'password1234!';

const LOCAL_CHAIN_ID = 31337;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

// ─────────────────────────────────────────────────────────────
// 유틸
// ─────────────────────────────────────────────────────────────

// 해시·검증 함수는 `src/modules/auth/password.ts` 것을 그대로 쓴다
// (해시는 S15P21A503-169, 검증은 170).
// 예전에는 여기 복사본이 있었는데, **포맷이 어긋나도 에러가 나지 않는다** — 가입은 성공하고
// 로그인만 안 되므로 원인을 찾기 어렵다. 한 함수를 공유하면 어긋날 수가 없다.
//
// 검증 복사본은 170 이 지웠다. 서버가 실제로 쓰는 함수로 자체 점검을 해야
// "시드는 통과했는데 로그인은 안 된다" 가 나오지 않는다.

/** hardhat 계정 주소. 소문자로 정규화한다 — 169 의 저장 규칙과 같다. */
function hardhatAddress(index: number): string {
  const wallet = HDNodeWallet.fromMnemonic(
    Mnemonic.fromPhrase(HARDHAT_MNEMONIC),
    `m/44'/60'/0'/0/${index}`,
  );

  return wallet.address.toLowerCase();
}

/**
 * 시드가 만든 가짜 트랜잭션 해시. `5eed` 를 반복해 채워서 실제 해시와 눈으로 구분된다.
 * 실행마다 같은 값이라 재실행해도 UNIQUE(chainId, txHash, logIndex) 판정이 흔들리지 않는다.
 */
function seedTxHash(index: number): string {
  return `0x${'5eed'.repeat(15)}${index.toString().padStart(4, '0')}`;
}

// ─────────────────────────────────────────────────────────────
// 데이터 정의
// ─────────────────────────────────────────────────────────────

const now = Date.now();

/**
 * 시각은 실행 시점 기준 상대값이다. 절대 시각으로 박으면 며칠 뒤에 OPEN 이벤트가
 * 저절로 마감되어 "진행 중 이벤트가 하나 있다" 는 전제가 깨진다.
 */
const BETTING_EVENTS = [
  {
    status: BETTING_EVENT_STATUSES[0], // OPEN
    title: '두산 베어스 vs LG 트윈스',
    description: '잠실 야구장 · 정규시즌',
    labels: ['두산 베어스', 'LG 트윈스'],
    startsAt: new Date(now + 4 * HOUR),
    closesAt: new Date(now + 3 * HOUR),
    winningOptionIndex: null,
    settledAt: null,
    cancelledAt: null,
  },
  {
    status: BETTING_EVENT_STATUSES[1], // CLOSED
    title: '삼성 라이온즈 vs KIA 타이거즈',
    description: '대구 삼성 라이온즈 파크 · 정규시즌',
    labels: ['삼성 라이온즈', 'KIA 타이거즈'],
    startsAt: new Date(now - 30 * MINUTE),
    closesAt: new Date(now - 1 * HOUR),
    winningOptionIndex: null,
    settledAt: null,
    cancelledAt: null,
  },
  {
    status: BETTING_EVENT_STATUSES[2], // SETTLED
    title: '롯데 자이언츠 vs 한화 이글스',
    description: '사직 야구장 · 정규시즌',
    labels: ['롯데 자이언츠', '한화 이글스'],
    startsAt: new Date(now - 2 * DAY + 1 * HOUR),
    closesAt: new Date(now - 2 * DAY),
    winningOptionIndex: 0,
    settledAt: new Date(now - 2 * DAY + 4 * HOUR),
    cancelledAt: null,
  },
  {
    status: BETTING_EVENT_STATUSES[3], // CANCELLED
    title: 'NC 다이노스 vs KT 위즈',
    description: '창원 NC 파크 · 우천 취소',
    labels: ['NC 다이노스', 'KT 위즈'],
    startsAt: new Date(now - 1 * DAY + 2 * HOUR),
    closesAt: new Date(now - 1 * DAY),
    winningOptionIndex: null,
    settledAt: null,
    cancelledAt: new Date(now - 1 * DAY + 1 * HOUR),
  },
];

/**
 * 응모 이벤트 3종 (OPEN / CLOSED / DRAWN).
 *
 * ⚠️ CLOSED(마감·추첨 전) 이벤트는 저장은 OPEN 이되 closesAt 이 과거인 이벤트다.
 *    203(추첨 실행)의 관리자 추첨 테스트 및 시연 대상으로 쓰인다.
 */
const RAFFLE_EVENTS = [
  {
    key: 'open',
    status: RAFFLE_EVENT_STATUSES[0], // OPEN
    title: '9월 KBO 굿즈 응모',
    opensAt: new Date(now - 2 * DAY),
    closesAt: new Date(now + 5 * DAY),
    entryPrice: 100n,
    randomValue: null,
    formula: null,
    drawnAt: null,
    prize: { name: 'KBO 구단 굿즈 세트', quantity: 3 },
  },
  {
    key: 'closed',
    status: RAFFLE_EVENT_STATUSES[0], // OPEN (closesAt <= now 라 파생 상태 CLOSED)
    title: '7월 올스타전 유니폼 응모',
    opensAt: new Date(now - 15 * DAY),
    closesAt: new Date(now - 2 * DAY),
    entryPrice: 150n,
    randomValue: null,
    formula: null,
    drawnAt: null,
    prize: { name: '올스타전 사인 유니폼', quantity: 2 },
  },
  {
    key: 'drawn',
    status: RAFFLE_EVENT_STATUSES[2], // DRAWN
    title: '8월 잠실 시즌권 응모',
    opensAt: new Date(now - 20 * DAY),
    closesAt: new Date(now - 10 * DAY),
    entryPrice: 200n,
    randomValue: `0x${'a1'.repeat(32)}`,
    formula:
      '가중 추첨: SHA-256(seed:round) mod W(잔여 엔트리 합), 후보 userId 오름차순 구간 탐색, 1인 1당첨(당첨자 제외)',
    drawnAt: new Date(now - 9 * DAY),
    prize: { name: '잠실 야구장 시즌권', quantity: 2 },
  },
];

// ─────────────────────────────────────────────────────────────
// 실행
// ─────────────────────────────────────────────────────────────

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});

async function main(): Promise<void> {
  // 해시 유틸이 실제로 왕복하는지 먼저 확인한다.
  // 여기서 실패하면 시드 계정으로 로그인이 안 되므로 DB 를 건드리기 전에 멈춘다.
  if (
    !(await verifyPassword(
      COMMON_PASSWORD,
      await hashPassword(COMMON_PASSWORD),
    ))
  ) {
    throw new Error('scrypt 해시 검증 실패 — 시드를 중단한다');
  }

  console.log('다음 테이블을 비우고 다시 채웁니다:');
  console.log(
    '  users, betting_events, betting_options,',
    'raffle_events, raffle_prizes, raffle_entries, raffle_winners',
  );
  console.log(
    '  (CASCADE 로 bets · point_transactions · mileage_grants · user_consents 도 함께 지워집니다)',
  );

  // RESTART IDENTITY 가 핵심이다. 이게 없으면 재실행마다 ID 가 밀린다.
  // chain_events · indexer_cursors 는 인덱서(157)의 소유라 건드리지 않는다.
  await prisma.$executeRawUnsafe(`
    TRUNCATE TABLE
      users, betting_events, betting_options,
      raffle_events, raffle_prizes, raffle_entries, raffle_winners
    RESTART IDENTITY CASCADE
  `);

  const admin = await prisma.user.create({
    data: {
      loginId: 'admin',
      passwordHash: await hashPassword(COMMON_PASSWORD),
      nickname: '관리자',
      role: 'ADMIN',
      walletAddress: hardhatAddress(ADMIN_ACCOUNT_INDEX),
      hardBalance: 0n,
      mileageBalance: 0n,
      address: '서울특별시 강남구 테헤란로 1',
      email: 'admin@example.com',
      phone: '010-0000-0000',
    },
  });

  // 잔액을 유저마다 다르게 둔다. user03 은 마일리지 0 이라 "응모 불가" 케이스가 된다.
  //
  // 포인트는 **Hard** 로 넣는다 (S15P21A503-355). 시드 잔액은 체인에 이미 있다고 가정하는
  // 값이라 베팅·인출 양쪽에 쓸 수 있어야 하고, Soft 로 넣으면 인출이 막힌다.
  const userBalances = [
    { hardBalance: 50_000n, mileageBalance: 500n },
    { hardBalance: 12_000n, mileageBalance: 300n },
    { hardBalance: 0n, mileageBalance: 0n },
    { hardBalance: 7_500n, mileageBalance: 1_200n },
    { hardBalance: 23_000n, mileageBalance: 800n },
  ];

  const users = [];
  for (let i = 0; i < USER_COUNT; i += 1) {
    const seq = String(i + 1).padStart(2, '0');
    const balances = userBalances[i];

    users.push(
      await prisma.user.create({
        data: {
          loginId: `user${seq}`,
          passwordHash: await hashPassword(COMMON_PASSWORD),
          nickname: `유저${seq}`,
          role: 'USER',
          walletAddress: hardhatAddress(FIRST_USER_ACCOUNT_INDEX + i),
          hardBalance: balances.hardBalance,
          mileageBalance: balances.mileageBalance,
          address: `서울특별시 송파구 올림픽로 ${i + 1}`,
          email: `user${seq}@example.com`,
          phone: `010-1111-00${seq}`,
        },
      }),
    );
  }

  let optionCount = 0;
  for (const [index, event] of BETTING_EVENTS.entries()) {
    const created = await prisma.bettingEvent.create({
      data: {
        // 178 이 채울 값은 온체인 이벤트 번호(숫자)다. 접두사를 붙여 충돌을 원천 차단한다.
        chainEventId: `seed-${index + 1}`,
        category: 'KBO',
        title: event.title,
        description: event.description,
        startsAt: event.startsAt,
        // 가짜 값이 아니라 공유 함수로 실제 계산한다 — 178 의 재계산 검증과 정합한다.
        metadataHash: computeMetadataHash({
          title: event.title,
          description: event.description,
          labels: event.labels,
          startsAt: event.startsAt,
        }),
        minBet: 1_000n,
        maxBet: 100_000n,
        closesAt: event.closesAt,
        status: event.status,
        winningOptionIndex: event.winningOptionIndex,
        settledAt: event.settledAt,
        cancelledAt: event.cancelledAt,
        createdBy: admin.id,
        chainId: LOCAL_CHAIN_ID,
        txHash: seedTxHash(index + 1),
        logIndex: 0,
        blockNumber: BigInt(index + 1),
      },
    });

    for (const [optionIndex, label] of event.labels.entries()) {
      await prisma.bettingOption.create({
        data: {
          eventId: created.id,
          optionIndex,
          label,
          chainId: LOCAL_CHAIN_ID,
          txHash: seedTxHash(index + 1),
          logIndex: 0,
          blockNumber: BigInt(index + 1),
        },
      });
      optionCount += 1;
    }
  }

  let entryCount = 0;
  let winnerCount = 0;
  for (const raffle of RAFFLE_EVENTS) {
    const created = await prisma.raffleEvent.create({
      data: {
        title: raffle.title,
        opensAt: raffle.opensAt,
        closesAt: raffle.closesAt,
        entryPrice: raffle.entryPrice,
        status: raffle.status,
        randomValue: raffle.randomValue,
        formula: raffle.formula,
        drawnAt: raffle.drawnAt,
        createdBy: admin.id,
      },
    });

    // 프로토타입 운용: 이벤트당 rank=1 한 줄, quantity = 당첨 인원수.
    await prisma.rafflePrize.create({
      data: {
        raffleEventId: created.id,
        rank: 1,
        name: raffle.prize.name,
        quantity: raffle.prize.quantity,
      },
    });

    // user01 이 두 줄 들어간다 — 같은 이벤트 복수 투입 허용(S15P21A503-163)의 표본이다.
    const entryPlan = [
      { user: users[0], quantity: 2 },
      { user: users[0], quantity: 1 },
      { user: users[1], quantity: 3 },
      { user: users[3], quantity: 1 },
    ];

    for (const [entryIndex, entry] of entryPlan.entries()) {
      await prisma.raffleEntry.create({
        data: {
          requestId: `seed-${raffle.key}-entry-${entryIndex + 1}`,
          raffleEventId: created.id,
          userId: entry.user.id,
          quantity: entry.quantity,
        },
      });
      entryCount += 1;
    }

    if (raffle.status !== RAFFLE_EVENT_STATUSES[2]) continue;

    // 1인 1당첨 — 같은 유저가 두 번 뽑히지 않는다 (UNIQUE(raffleEventId, userId)).
    for (const winner of [users[0], users[1]]) {
      await prisma.raffleWinner.create({
        data: { raffleEventId: created.id, userId: winner.id, rank: 1 },
      });
      winnerCount += 1;
    }
  }

  const bettingStatuses = BETTING_EVENTS.map((e) => e.status).join(' / ');
  const raffleStatuses = RAFFLE_EVENTS.map((e) => e.status).join(' / ');

  console.log('');
  console.log('시드 완료');
  console.log(`  관리자        1  (hardhat #${ADMIN_ACCOUNT_INDEX})`);
  console.log(
    `  일반 유저     ${users.length}  (hardhat #${FIRST_USER_ACCOUNT_INDEX}~#${FIRST_USER_ACCOUNT_INDEX + USER_COUNT - 1})`,
  );
  console.log(`  베팅 이벤트   ${BETTING_EVENTS.length}  (${bettingStatuses})`);
  console.log(`  베팅 선택지   ${optionCount}`);
  console.log(`  응모 이벤트   ${RAFFLE_EVENTS.length}  (${raffleStatuses})`);
  console.log(`  응모 상품     ${RAFFLE_EVENTS.length}`);
  console.log(`  응모 엔트리   ${entryCount}`);
  console.log(`  당첨자        ${winnerCount}`);
  console.log('');
  console.log(
    `  로그인: admin / user01~user0${USER_COUNT}   비밀번호: ${COMMON_PASSWORD}`,
  );
}

main()
  .then(() => prisma.$disconnect())
  .catch(async (error: unknown) => {
    console.error(error);
    await prisma.$disconnect();
    process.exit(1);
  });
