import { HttpStatus, Injectable } from '@nestjs/common';
import { AppException } from '../../common/errors/app.exception';
import { ERROR_CODES } from '../../common/errors/codes';
import { PrismaService } from '../../common/prisma/prisma.service';
import type { MyProfileResponseDto } from './dto/my-profile.response.dto';

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * 내 정보를 읽는다 (Slice 0.1.8).
   *
   * ## 대상은 **인자로 받은 `userId` 하나뿐**이다
   *
   * 다른 사람을 지정할 인자가 없고, 컨트롤러도 토큰에서 나온 값만 넘긴다. 원본 스토리의
   * *"본인의 정보만 조회할 수 있다"* 를 **그런 문법을 만들지 않는 것**으로 지킨다 —
   * 검사로 막으면 검사를 빠뜨릴 수 있지만, 없는 인자는 빠뜨릴 수 없다.
   *
   * ## 가드가 이미 읽은 행을 왜 다시 읽나
   *
   * 인증 가드가 `tokenVersion` 대조 때문에 유저 행을 읽지만, 그때 꺼내는 것은 인증에
   * 필요한 다섯 컬럼뿐이다(`auth.service.authenticate`). 주소·연락처·잔액은 거기 없다.
   *
   * 가드의 `select` 를 넓히는 방법도 있었지만 그러지 않았다 — **모든 요청**이 필요 없는
   * 이메일·잔액을 읽게 된다. 이벤트 목록 조회 한 번에 그 비용을 치를 이유가 없고,
   * 인증 컨텍스트가 특정 화면의 응답 모양을 따라가기 시작하면 화면이 늘 때마다 부푼다
   * (`common/auth/authenticated-user.ts` 주석 참고).
   *
   * ## `select` 로 아홉 개만 꺼낸다
   *
   * `passwordHash` 가 섞여 나가지 않게 하는 것이 요점이다. 모델 전체를 가져와 응답에서
   * 골라 담는 방식이면, 담는 쪽을 한 번 잘못 고쳤을 때 해시가 그대로 나간다.
   *
   * `bigint` 셋은 `.toString()` 으로 **명시 변환한다.** `ResponseInterceptor` 가 어차피
   * bigint 를 문자열로 바꾸지만 그것에 기대면 **Swagger 문서와 실제 응답이 갈라진다** —
   * 문서는 DTO 의 타입 선언을 보기 때문이다.
   *
   * @param userId `users.id`. 문자열이다 — BIGINT 라 number 로 다루면 정밀도를 잃는다
   */
  async getMyProfile(userId: string): Promise<MyProfileResponseDto> {
    const user = await this.prisma.user.findUnique({
      where: { id: BigInt(userId) },
      select: {
        id: true,
        nickname: true,
        walletAddress: true,
        role: true,
        address: true,
        email: true,
        phone: true,
        pointBalance: true,
        mileageBalance: true,
      },
    });

    // 가드를 통과했으니 방금 전까지는 있던 행이다. 그 사이에 사라졌다면(관리자 삭제)
    // **404 가 아니라 401 이다** — 남의 리소스를 못 찾은 것이 아니라 내 토큰이 가리키는
    // 계정이 없어진 것이고, `auth.service.authenticate` 도 같은 상황을 401 로 답한다.
    // 프론트는 401 을 받으면 저장된 토큰을 지운다.
    if (user === null) {
      throw new AppException(
        ERROR_CODES.UNAUTHORIZED,
        HttpStatus.UNAUTHORIZED,
        '로그인이 필요합니다.',
      );
    }

    // 펼치지 않고 하나씩 옮긴다. `...user` 로 쓰면 DTO 에 없는 `id` 가 응답에 섞여
    // 문서에 없는 필드가 나간다 (BigInt 라 인터셉터가 문자열로 바꿔 조용히 통과한다).
    return {
      userId: user.id.toString(),
      nickname: user.nickname,
      walletAddress: user.walletAddress,
      role: user.role,
      address: user.address,
      email: user.email,
      phone: user.phone,
      pointBalance: user.pointBalance.toString(),
      mileageBalance: user.mileageBalance.toString(),
    };
  }
}
