import { HttpStatus } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../common/config/env.schema';
import { ERROR_CODES } from '../../common/errors/codes';
import { PrismaService } from '../../common/prisma/prisma.service';
import { UsersService } from './users.service';

/**
 * 내 정보 조회 서비스 (S15P21A503-172).
 *
 * Prisma 는 목이다 — 여기서 보려는 것은 **무엇을 조회하고 무엇을 돌려주는가**이고,
 * 그것은 DB 없이 확인된다. 실제 컬럼·봉투·가드까지 통과하는지는
 * `be/test/my-profile.e2e-spec.ts` 가 본다.
 */

/** 목이 돌려주는 유저 행. `select` 가 꺼내는 열 컬럼과 같은 모양이다. */
const ROW = {
  id: 7n,
  nickname: '유저06',
  walletAddress: '0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266',
  role: 'USER',
  // 구단 미선택. 선택 케이스는 실 DB e2e 가 맡는다 (S15P21A503-620).
  supportedTeam: null,
  address: '서울특별시 강남구 테헤란로 212',
  email: 'user06@example.com',
  phone: '010-1234-5678',
  // 프로필 사진 미설정 (S15P21A503-832). 값이 있는 쪽은 실 DB 통합이 맡는다
  // (`be/test/profile-image.integration-spec.ts`).
  profileImageCid: null,
  softBalance: 0n,
  hardBalance: 12000n,
  softReserved: 0n,
  hardReserved: 0n,
  mileageBalance: 1200n,
};

/** 한도 세 개만 답하는 목. 다른 키를 물으면 스펙이 잘못된 것이라 던지게 둔다. */
const LIMITS: Pick<
  Env,
  | 'SOFT_BALANCE_MAX_PER_USER'
  | 'SOFT_PENDING_MAX_COUNT'
  | 'DAILY_CHARGE_MAX_PER_USER'
> = {
  SOFT_BALANCE_MAX_PER_USER: 100_000,
  SOFT_PENDING_MAX_COUNT: 5,
  DAILY_CHARGE_MAX_PER_USER: 100_000,
};

function createConfig(): ConfigService<Env, true> {
  return {
    get: (key: keyof typeof LIMITS) => LIMITS[key],
  } as unknown as ConfigService<Env, true>;
}

function createService(
  findUnique: jest.Mock,
  count?: jest.Mock,
  aggregate?: jest.Mock,
): UsersService {
  const prisma = {
    user: { findUnique },
    pointTransaction: {
      count: count ?? jest.fn().mockResolvedValue(0),
      // 오늘 충전이 없는 상태가 기본이다 (S15P21A503-649). Prisma 는 해당 줄이 없으면
      // 합계로 null 을 준다 — 0n 이 아니라 null 을 돌려줘야 실제와 같다.
      aggregate:
        aggregate ?? jest.fn().mockResolvedValue({ _sum: { amount: null } }),
    },
  } as unknown as PrismaService;

  return new UsersService(prisma, createConfig());
}

describe('UsersService.getMyProfile', () => {
  it('토큰의 유저 하나만 조회하고 열한 필드를 돌려준다', async () => {
    const findUnique = jest.fn().mockResolvedValue(ROW);

    await expect(createService(findUnique).getMyProfile('7')).resolves.toEqual({
      userId: '7',
      nickname: '유저06',
      walletAddress: '0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266',
      role: 'USER',
      supportedTeam: null,
      address: '서울특별시 강남구 테헤란로 212',
      email: 'user06@example.com',
      phone: '010-1234-5678',
      pointBalance: '12000',
      mileageBalance: '1200',
      profileImageCid: null,
    });
  });

  // passwordHash 가 섞여 나가지 않게 하는 것이 select 의 요점이다. 모델 전체를 가져와
  // 응답에서 골라 담는 방식이면, 담는 쪽을 한 번 잘못 고쳤을 때 해시가 그대로 나간다.
  it('열 컬럼만 select 한다 — passwordHash·tokenVersion 은 꺼내지도 않는다', async () => {
    const findUnique = jest.fn().mockResolvedValue(ROW);

    await createService(findUnique).getMyProfile('7');

    expect(findUnique).toHaveBeenCalledWith({
      where: { id: 7n },
      select: {
        id: true,
        nickname: true,
        walletAddress: true,
        role: true,
        supportedTeam: true,
        address: true,
        email: true,
        phone: true,
        profileImageCid: true,
        softBalance: true,
        hardBalance: true,
        softReserved: true,
        hardReserved: true,
        mileageBalance: true,
      },
    });
  });

  // `...user` 로 펼치면 DTO 에 없는 id 가 섞이고, BigInt 라 인터셉터가 문자열로 바꿔
  // 조용히 통과한다 — 문서에 없는 필드가 응답에 사는 상태가 된다.
  it('응답에 id·passwordHash 가 없다', async () => {
    const findUnique = jest.fn().mockResolvedValue(ROW);

    const profile = await createService(findUnique).getMyProfile('7');

    expect(profile).not.toHaveProperty('id');
    expect(profile).not.toHaveProperty('passwordHash');
  });

  // 프론트 parseMyProfile 이 typeof === 'string' 으로 검사한다. 숫자로 나가면
  // 마이페이지가 TypeError 로 통째로 죽는다 — 티켓의 완료 기준이 이것이다.
  it('잔액 둘과 userId 가 문자열이다', async () => {
    const findUnique = jest.fn().mockResolvedValue(ROW);

    const profile = await createService(findUnique).getMyProfile('7');

    expect(typeof profile.userId).toBe('string');
    expect(typeof profile.pointBalance).toBe('string');
    expect(typeof profile.mileageBalance).toBe('string');
  });

  // 문자열 직렬화가 형식 취향이 아니라는 증거. number 를 거치면 이 값이 조용히 바뀐다.
  it('number 로 표현할 수 없는 잔액도 정확히 옮긴다', async () => {
    const huge = 9007199254740993n; // Number.MAX_SAFE_INTEGER + 2
    const findUnique = jest
      .fn()
      .mockResolvedValue({ ...ROW, hardBalance: huge });

    const profile = await createService(findUnique).getMyProfile('7');

    expect(profile.pointBalance).toBe('9007199254740993');
    // number 를 한 번 거치면 마지막 자리가 내려앉는다. 그것이 여기서 보려는 것이다 —
    // 이 줄의 `9007199254740993` 을 그냥 비교하면 리터럴 자체가 이미 992 라 통과해 버린다.
    expect(String(Number(profile.pointBalance))).toBe('9007199254740992');
  });

  // 신규 회원의 잔액이 0 으로 표시되는 것은 원본 스토리(S15P21A503-112)의 완료 조건이다.
  // 문자열 "0" 이어야 한다 — 0 이나 null 이면 프론트 파서가 던진다.
  it('잔액 0 을 문자열 "0" 으로 내려준다', async () => {
    const findUnique = jest
      .fn()
      .mockResolvedValue({ ...ROW, hardBalance: 0n, mileageBalance: 0n });

    const profile = await createService(findUnique).getMyProfile('7');

    expect(profile.pointBalance).toBe('0');
    expect(profile.mileageBalance).toBe('0');
  });

  // BIGINT 라 number 를 거치면 큰 ID 가 다른 사람을 가리킬 수 있다.
  it('userId 를 BigInt 로 바꿔 조회한다 — 안전 정수를 넘어도 정확하다', async () => {
    const findUnique = jest.fn().mockResolvedValue(ROW);

    await createService(findUnique).getMyProfile('9007199254740993');

    expect(findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 9007199254740993n } }),
    );
  });

  // 가드를 통과했으니 방금 전까지는 있던 행이다. 사라졌다면 "못 찾은 리소스"(404)가 아니라
  // "내 토큰이 가리키는 계정이 없다"(401)이고, 프론트는 401 에서 토큰을 지운다.
  it('유저가 사라졌으면 404 가 아니라 401 이다', async () => {
    const findUnique = jest.fn().mockResolvedValue(null);

    await expect(
      createService(findUnique).getMyProfile('7'),
    ).rejects.toMatchObject({
      code: ERROR_CODES.UNAUTHORIZED,
      status: HttpStatus.UNAUTHORIZED,
    });
  });
});

/**
 * 잔액 전용 조회 (S15P21A503-356).
 *
 * 여기서 보려는 것은 **네 칸에서 두 파생값이 옳게 나오는가**다. 실제 컬럼·봉투·가드까지는
 * `be/test/charge-soft-grant.e2e-spec.ts` 가 본다.
 */
describe('UsersService.getMyBalance', () => {
  /** Soft 1000(300 예약) · Hard 1000 — 정책 §7-2 의 예시와 같은 상태다. */
  const SPLIT = {
    softBalance: 1000n,
    hardBalance: 1000n,
    softReserved: 300n,
    hardReserved: 0n,
  };

  it('열네 필드를 돌려준다 — 금액은 문자열, 건수는 숫자, 시각은 ISO 다', async () => {
    jest.useFakeTimers({ now: new Date('2026-09-16T05:00:00.000Z') });
    const findUnique = jest.fn().mockResolvedValue(SPLIT);
    const count = jest.fn().mockResolvedValue(1);
    const aggregate = jest
      .fn()
      .mockResolvedValue({ _sum: { amount: 30_000n } });

    await expect(
      createService(findUnique, count, aggregate).getMyBalance('7'),
    ).resolves.toEqual({
      pointBalance: '1700',
      softBalance: '1000',
      hardBalance: '1000',
      softReserved: '300',
      hardReserved: '0',
      availableForBet: '1700',
      availableForWithdraw: '1000',
      softLimit: '100000',
      softPendingCount: 1,
      softPendingLimit: 5,
      // S15P21A503-649. 기준 시각은 KST 2026-09-16 14:00 이므로 리셋은 그날 자정이다.
      dailyChargeLimit: '100000',
      dailyCharged: '30000',
      dailyChargeRemaining: '70000',
      dailyChargeResetAt: '2026-09-16T15:00:00.000Z',
    });

    jest.useRealTimers();
  });

  // 🔴 이 스펙이 이 설계의 핵심을 지킨다. 두 값이 같아지면 Soft 로 인출이 열렸다는 뜻이다.
  it('가용 인출액에 Soft 가 포함되지 않는다', async () => {
    const findUnique = jest.fn().mockResolvedValue({
      softBalance: 5000n,
      hardBalance: 0n,
      softReserved: 0n,
      hardReserved: 0n,
    });

    const balance = await createService(findUnique).getMyBalance('7');

    expect(balance.availableForBet).toBe('5000');
    expect(balance.availableForWithdraw).toBe('0');
  });

  // 예약은 빼는 값이다. 더하는 값으로 잘못 읽으면 여기서 6000 이 나온다.
  it('예약은 총액에서 빠진다 — 총액에 더해지지 않는다', async () => {
    const findUnique = jest.fn().mockResolvedValue({
      softBalance: 1000n,
      hardBalance: 5000n,
      softReserved: 1000n,
      hardReserved: 2000n,
    });

    const balance = await createService(findUnique).getMyBalance('7');

    expect(balance.availableForBet).toBe('3000');
    expect(balance.availableForWithdraw).toBe('3000');
  });

  // 두 엔드포인트가 같은 수를 말해야 한다. 계산이 둘로 갈라지면 화면이 새로고침마다
  // 다른 잔액을 본다 — 정책 §7-2 가 "정본이 둘이 되면 안 된다" 고 못 박은 지점이다.
  it('pointBalance 가 GET /users/{userId} 의 값과 같다', async () => {
    const findUnique = jest.fn().mockResolvedValue({ ...ROW, ...SPLIT });

    const service = createService(findUnique);
    const [profile, balance] = [
      await service.getMyProfile('7'),
      await service.getMyBalance('7'),
    ];

    expect(balance.pointBalance).toBe(profile.pointBalance);
  });

  it('미확정 충전 건수는 그 사용자의 PAID 충전만 센다', async () => {
    const findUnique = jest.fn().mockResolvedValue(SPLIT);
    const count = jest.fn().mockResolvedValue(2);

    await createService(findUnique, count).getMyBalance('7');

    expect(count).toHaveBeenCalledWith({
      where: { userId: 7n, direction: 'CHARGE', status: 'PAID' },
    });
  });

  /**
   * 일일 충전 한도 현황 (S15P21A503-649).
   *
   * 🔴 이 값들은 **화면이 결제를 시작할지 말지 판단하는 근거**다. 서버 판정(648)과 다른
   * 답을 내면 화면이 "남았다"고 한 금액이 거절되고, 그 거절은 결제가 승인된 뒤라
   * 환불이 필요한 실패가 된다.
   */
  describe('일일 충전 한도 현황', () => {
    /** KST 2026-09-16 14:00. 그날 00:00 은 2026-09-15T15:00Z, 다음 자정은 09-16T15:00Z 다. */
    const NOON_KST = new Date('2026-09-16T05:00:00.000Z');

    beforeEach(() => {
      jest.useFakeTimers({ now: NOON_KST });
    });
    afterEach(() => {
      jest.useRealTimers();
    });

    it('오늘 사용액을 KST 자정 이후의 지급된 충전만으로 집계한다', async () => {
      const findUnique = jest.fn().mockResolvedValue(SPLIT);
      const aggregate = jest
        .fn()
        .mockResolvedValue({ _sum: { amount: 1000n } });

      await createService(findUnique, undefined, aggregate).getMyBalance('7');

      expect(aggregate).toHaveBeenCalledWith({
        _sum: { amount: true },
        where: {
          userId: 7n,
          direction: 'CHARGE',
          // 🔴 FAILED 는 빠진다 — 포인트를 못 받은 줄이 한도를 깎으면 안 된다.
          status: { in: ['PAID', 'COMPLETED'] },
          // UTC 자정(09-16T00:00Z)이 아니라 KST 자정이어야 한다.
          createdAt: { gte: new Date('2026-09-15T15:00:00.000Z') },
        },
      });
    });

    it('오늘 충전이 없으면 사용액 0 · 잔여는 한도 전액이다', async () => {
      const findUnique = jest.fn().mockResolvedValue(SPLIT);

      const balance = await createService(findUnique).getMyBalance('7');

      expect(balance.dailyCharged).toBe('0');
      expect(balance.dailyChargeRemaining).toBe('100000');
    });

    /**
     * 운영이 한도를 내리면 이미 쓴 금액이 한도를 넘을 수 있다. 자르지 않으면 화면에
     * **음수 금액 문자열**이 간다.
     */
    it('사용액이 한도를 넘어도 잔여가 음수가 되지 않는다', async () => {
      const findUnique = jest.fn().mockResolvedValue(SPLIT);
      const aggregate = jest
        .fn()
        .mockResolvedValue({ _sum: { amount: 150_000n } });

      const balance = await createService(
        findUnique,
        undefined,
        aggregate,
      ).getMyBalance('7');

      expect(balance.dailyCharged).toBe('150000');
      expect(balance.dailyChargeRemaining).toBe('0');
    });

    it('리셋 시각이 다음 KST 자정이다', async () => {
      const findUnique = jest.fn().mockResolvedValue(SPLIT);

      const balance = await createService(findUnique).getMyBalance('7');

      expect(balance.dailyChargeResetAt).toBe('2026-09-16T15:00:00.000Z');
    });
  });

  // 프로필과 같은 판단이다 — 가드를 통과했으니 방금까지는 있던 행이다.
  it('유저가 사라졌으면 401 이다', async () => {
    const findUnique = jest.fn().mockResolvedValue(null);

    await expect(
      createService(findUnique).getMyBalance('7'),
    ).rejects.toMatchObject({
      code: ERROR_CODES.UNAUTHORIZED,
      status: HttpStatus.UNAUTHORIZED,
    });
  });
});

/**
 * 프로필 사진 설정 (S15P21A503-832).
 *
 * ## 여기서만 볼 수 있는 것 — **호출 순서**
 *
 * 소유권 확인과 저장의 순서가 이 기능의 안전성 그 자체다. 확인을 먼저 하면 그 사이에
 * 환불(S15P21A503-762)이 지나가 *"가리키는 카드가 없는 CID"* 가 남는다. 저장을 먼저 하면
 * `users` 행 잠금이 두 트랜잭션을 줄 세운다 — 환불도 마일리지 환급으로 같은 행을 쓴다.
 *
 * 🔴 **그 순서는 코드를 읽어야만 보이고, 실 DB 검사는 "결과가 맞다" 까지만 말해 준다.**
 * 그래서 순서를 여기서 못 박는다. 실제 잠금이 걸리는지는
 * `be/test/profile-image.integration-spec.ts` 가 본다.
 */
describe('UsersService.updateMyProfile — 프로필 사진', () => {
  const CID = 'bafkreiownedbyseven';

  /**
   * 트랜잭션 목. **호출 순서를 `calls` 에 기록한다** — 이 스펙의 존재 이유다.
   *
   * @param owned 소유권 조회가 행을 찾았는지
   */
  function createUpdateService(owned: boolean) {
    const calls: string[] = [];

    const update = jest.fn().mockImplementation(() => {
      calls.push('update');
      return Promise.resolve(ROW);
    });
    const findFirst = jest.fn().mockImplementation(() => {
      calls.push('findFirst');
      return Promise.resolve(owned ? { id: 1n } : null);
    });

    const tx = { user: { update }, nftMint: { findFirst } };
    const prisma = {
      user: { update },
      $transaction: jest.fn((cb: (t: typeof tx) => Promise<unknown>) => cb(tx)),
    } as unknown as PrismaService;

    return {
      calls,
      update,
      findFirst,
      service: new UsersService(prisma, createConfig()),
    };
  }

  it('🔴 소유권 확인보다 저장이 **먼저**다', async () => {
    const { service, calls } = createUpdateService(true);

    await service.updateMyProfile('7', { profileImageCid: CID });

    expect(calls).toEqual(['update', 'findFirst']);
  });

  it('그 사용자의 카드만 찾는다 — 상태는 보지 않는다', async () => {
    const { service, findFirst } = createUpdateService(true);

    await service.updateMyProfile('7', { profileImageCid: CID });

    expect(findFirst).toHaveBeenCalledWith({
      where: { userId: 7n, imageCid: CID },
      select: { id: true },
    });
  });

  it('남의 카드면 422 PROFILE_IMAGE_NOT_OWNED 다', async () => {
    const { service } = createUpdateService(false);

    await expect(
      service.updateMyProfile('7', { profileImageCid: CID }),
    ).rejects.toMatchObject({
      code: ERROR_CODES.PROFILE_IMAGE_NOT_OWNED,
      status: HttpStatus.UNPROCESSABLE_ENTITY,
    });
  });

  // 지우는 데 확인할 것이 없다. 조회를 한 번 더 하면 해제가 카드 유무에 묶인다 —
  // 환불로 카드가 사라진 사용자가 프로필을 못 내리게 된다.
  it('해제(`null`)는 소유권을 조회하지 않는다', async () => {
    const { service, findFirst } = createUpdateService(true);

    await service.updateMyProfile('7', { profileImageCid: null });

    expect(findFirst).not.toHaveBeenCalled();
  });

  // 트랜잭션은 소유권 확인이 필요할 때만 연다. 연락처 수정이 그 비용을 물 이유가 없다.
  it('다른 칸만 보내면 트랜잭션을 열지 않는다', async () => {
    const { service, findFirst } = createUpdateService(true);

    await service.updateMyProfile('7', { phone: '010-9999-9999' });

    expect(findFirst).not.toHaveBeenCalled();
  });

  /**
   * 🔴 **한 번의 `UPDATE` 여야 한다.** 프로필 사진만 따로 쓰면 거절될 때 다른 칸은 이미
   * 바뀐 상태가 된다 — *"전화번호만 바뀌고 422 가 나가는"* 응답이다.
   */
  it('🔴 받은 칸을 한 번에 쓴다', async () => {
    const { service, update } = createUpdateService(true);

    await service.updateMyProfile('7', {
      profileImageCid: CID,
      phone: '010-9999-9999',
    });

    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 7n },
        data: { profileImageCid: CID, phone: '010-9999-9999' },
      }),
    );
  });
});
