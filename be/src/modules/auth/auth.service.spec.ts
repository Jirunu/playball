import { PrismaService } from '../../common/prisma/prisma.service';
import { AuthService } from './auth.service';

// PrismaService 를 통째로 만들지 않고 이 서비스가 쓰는 한 갈래만 목으로 세운다.
// 실제 DB 를 붙이는 검증은 결과 문서의 수동 호출로 한다.
function createService(findUnique: jest.Mock): AuthService {
  const prisma = { user: { findUnique } } as unknown as PrismaService;
  return new AuthService(prisma);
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
