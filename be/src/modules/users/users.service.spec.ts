import { HttpStatus } from '@nestjs/common';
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

/** 목이 돌려주는 유저 행. `select` 가 꺼내는 아홉 컬럼과 같은 모양이다. */
const ROW = {
  id: 7n,
  nickname: '유저06',
  walletAddress: '0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266',
  role: 'USER',
  address: '서울특별시 강남구 테헤란로 212',
  email: 'user06@example.com',
  phone: '010-1234-5678',
  softBalance: 0n,
  hardBalance: 12000n,
  softReserved: 0n,
  hardReserved: 0n,
  mileageBalance: 1200n,
};

function createService(findUnique: jest.Mock): UsersService {
  const prisma = {
    user: { findUnique },
  } as unknown as PrismaService;

  return new UsersService(prisma);
}

describe('UsersService.getMyProfile', () => {
  it('토큰의 유저 하나만 조회하고 아홉 필드를 돌려준다', async () => {
    const findUnique = jest.fn().mockResolvedValue(ROW);

    await expect(createService(findUnique).getMyProfile('7')).resolves.toEqual({
      userId: '7',
      nickname: '유저06',
      walletAddress: '0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266',
      role: 'USER',
      address: '서울특별시 강남구 테헤란로 212',
      email: 'user06@example.com',
      phone: '010-1234-5678',
      pointBalance: '12000',
      mileageBalance: '1200',
    });
  });

  // passwordHash 가 섞여 나가지 않게 하는 것이 select 의 요점이다. 모델 전체를 가져와
  // 응답에서 골라 담는 방식이면, 담는 쪽을 한 번 잘못 고쳤을 때 해시가 그대로 나간다.
  it('아홉 컬럼만 select 한다 — passwordHash·tokenVersion 은 꺼내지도 않는다', async () => {
    const findUnique = jest.fn().mockResolvedValue(ROW);

    await createService(findUnique).getMyProfile('7');

    expect(findUnique).toHaveBeenCalledWith({
      where: { id: 7n },
      select: {
        id: true,
        nickname: true,
        walletAddress: true,
        role: true,
        address: true,
        email: true,
        phone: true,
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
