import type { ConfigService } from '@nestjs/config';
import type { Env } from '../../common/config/env.schema';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuthService } from './auth.service';
import { computeChallengeMac } from './wallet-challenge';

const SECRET = 'test-wallet-challenge-secret-at-least-32-chars';

// PrismaService·ConfigService 를 통째로 만들지 않고 이 서비스가 쓰는 갈래만 목으로 세운다.
// 실제 DB 를 붙이는 검증은 결과 문서의 수동 호출로 한다.
function createService(findUnique: jest.Mock): AuthService {
  const prisma = { user: { findUnique } } as unknown as PrismaService;
  const config = {
    get: jest.fn().mockReturnValue(SECRET),
  } as unknown as ConfigService<Env, true>;

  return new AuthService(prisma, config);
}

describe('AuthService.isAvailable', () => {
  it('같은 아이디를 쓰는 사람이 없으면 사용 가능하다', async () => {
    const findUnique = jest.fn().mockResolvedValue(null);

    await expect(
      createService(findUnique).isAvailable('loginId', 'nobody'),
    ).resolves.toBe(true);
    expect(findUnique).toHaveBeenCalledWith({
      where: { loginId: 'nobody' },
      select: { id: true },
    });
  });

  it('같은 아이디를 쓰는 사람이 있으면 사용 불가다', async () => {
    const findUnique = jest.fn().mockResolvedValue({ id: 1n });

    await expect(
      createService(findUnique).isAvailable('loginId', 'admin'),
    ).resolves.toBe(false);
  });

  it('닉네임도 같은 방식으로 판정한다', async () => {
    const findUnique = jest.fn().mockResolvedValue({ id: 1n });

    await expect(
      createService(findUnique).isAvailable('nickname', '관리자'),
    ).resolves.toBe(false);
    expect(findUnique).toHaveBeenCalledWith({
      where: { nickname: '관리자' },
      select: { id: true },
    });
  });

  // 소문자로 바꿔 비교하면 "이미 사용 중" 이라고 답해 놓고 가입은 성공하는 불일치가 생긴다.
  // Postgres 의 UNIQUE 가 대소문자를 구분하므로 여기서도 원본 그대로 넘겨야 한다.
  it('값을 정규화하지 않고 그대로 조회한다', async () => {
    const findUnique = jest.fn().mockResolvedValue(null);

    await createService(findUnique).isAvailable('loginId', '  Admin  ');

    expect(findUnique).toHaveBeenCalledWith({
      where: { loginId: '  Admin  ' },
      select: { id: true },
    });
  });
});

// 논스 형식 자체는 wallet-challenge.spec.ts 가 잠근다.
// 여기서 보는 것은 **배선** — 어느 시크릿을 읽는지와 DB 를 안 만지는지다.
describe('AuthService.issueWalletNonce', () => {
  const ADDRESS = '0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266';

  // JWT_SECRET 을 읽으면 두 시크릿을 분리한 의미가 사라진다.
  // env.schema 가 둘이 달라야 한다고 강제하는 이유이기도 하다.
  it('WALLET_CHALLENGE_SECRET 으로 논스를 만든다', () => {
    const findUnique = jest.fn();
    const service = createService(findUnique);

    const { nonce } = service.issueWalletNonce(ADDRESS);
    const [random, exp, mac] = nonce.split('.');

    expect(computeChallengeMac(SECRET, ADDRESS, Number(exp), random)).toBe(mac);
  });

  it('DB 를 만지지 않는다 — 저장소 없는 논스다', () => {
    const findUnique = jest.fn();

    createService(findUnique).issueWalletNonce(ADDRESS);

    expect(findUnique).not.toHaveBeenCalled();
  });
});
