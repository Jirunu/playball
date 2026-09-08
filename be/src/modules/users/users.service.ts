/**
 * @file users.service.ts
 * @description 사용자 프로필 조회 및 계정 관련 비즈니스 로직 서비스.
 * 사용자 상세 정보, 연락처, 지갑 주소 및 포인트/마일리지 잔액 조회를 담당한다.
 */

import { HttpStatus, Injectable } from '@nestjs/common';
import { BALANCE_SELECT, availableForBet } from '../../balance/ledger';
import { AppException } from '../../common/errors/app.exception';
import { ERROR_CODES } from '../../common/errors/codes';
import { PrismaService } from '../../common/prisma/prisma.service';
import type { MyProfileResponseDto } from './dto/my-profile.response.dto';

/**
 * 사용자 계정 및 프로필 서비스.
 */
@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * 로그인한 본인의 상세 프로필 정보를 조회한다.
   * 비밀번호 해시 등 민감 정보를 배제하고 프로필 노출용 필드만 선별 조회하며, BigInt 잔액 필드를 명시적으로 문자열로 변환한다.
   *
   * @param userId 조회 대상 사용자의 DB ID (BigInt 문자열)
   * @returns 프로필 상세 DTO
   * @throws {AppException} 401 사용자가 DB에 존재하지 않는 경우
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
        ...BALANCE_SELECT,
        mileageBalance: true,
      },
    });

    if (user === null) {
      throw new AppException(
        ERROR_CODES.UNAUTHORIZED,
        HttpStatus.UNAUTHORIZED,
        '로그인이 필요합니다.',
      );
    }

    return {
      userId: user.id.toString(),
      nickname: user.nickname,
      walletAddress: user.walletAddress,
      role: user.role,
      address: user.address,
      email: user.email,
      phone: user.phone,
      // 필드명은 그대로 두고 정의만 "가용 베팅액" 으로 못 박는다. 옛 모델에서도 이 값은
      // 접수에서 차감된 뒤의 잔액, 곧 지금 걸 수 있는 금액이었다 — 의미가 바뀌지 않는다.
      // 잔액 전용 엔드포인트(`GET /me/balance`)는 S15P21A503-356 이 붙인다.
      pointBalance: availableForBet(user).toString(),
      mileageBalance: user.mileageBalance.toString(),
    };
  }
}
