/**
 * @file users.service.ts
 * @description 사용자 프로필 조회 및 계정 관련 비즈니스 로직 서비스.
 * 사용자 상세 정보, 연락처, 지갑 주소 및 포인트/마일리지 잔액 조회를 담당한다.
 */

import { HttpStatus, Injectable } from '@nestjs/common';
import { AppException } from '../../common/errors/app.exception';
import { ERROR_CODES } from '../../common/errors/codes';
import { PrismaService } from '../../common/prisma/prisma.service';
import {
  DEFAULT_PAGE,
  DEFAULT_SIZE,
} from './dto/list-my-mileage-grants.query.dto';
import type { ListMyMileageGrantsQueryDto } from './dto/list-my-mileage-grants.query.dto';
import type { MyProfileResponseDto } from './dto/my-profile.response.dto';
import type { MyMileageGrantsPageDto } from './dto/my-mileage-grants.response.dto';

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
        pointBalance: true,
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
      pointBalance: user.pointBalance.toString(),
      mileageBalance: user.mileageBalance.toString(),
    };
  }

  /**
   * 내 마일리지 적립 내역을 돌려준다 (S15P21A503-205, 완료 기준 ③).
   *
   * ## 왜 `users` 모듈인가
   *
   * `mileage_grants` 는 인덱서(`indexer/handlers/mileage.ts`)만 쓰던 표라 HTTP 주인이 없었다.
   * 여기에 둔 이유는 **`GET /me` 가 내려주는 `mileageBalance` 의 내역이기 때문**이다 — 잔액을
   * 주는 곳과 그 잔액이 어떻게 쌓였는지를 주는 곳이 같으면 화면이 한 자리만 보면 된다.
   *
   * 모듈을 새로 만들지 않았다. 컨트롤러 하나·조회 하나짜리 모듈은 이 저장소 규모에서 과하다.
   *
   * ## 적립만 있고 차감이 없다
   *
   * ADR-0008 이 마일리지 차감 원장을 두지 않기로 확정했다. 그래서 **이 목록의 합은 잔액과
   * 같지 않다** — 응모로 나간 만큼이 빠져 있다. 나간 쪽은 `GET /me/entries` 가 수량과 단가로
   * 보여준다.
   *
   * @param userId 조회하는 사용자
   * @param query 페이지 조건
   * @returns 적립 내역 페이지 (최신순)
   */
  async listMyMileageGrants(
    userId: string,
    query: ListMyMileageGrantsQueryDto,
  ): Promise<MyMileageGrantsPageDto> {
    const page = query.page ?? DEFAULT_PAGE;
    const size = query.size ?? DEFAULT_SIZE;
    const where = { userId: BigInt(userId) };

    const [rows, totalElements] = await Promise.all([
      this.prisma.mileageGrant.findMany({
        where,
        select: {
          id: true,
          amount: true,
          betId: true,
          createdAt: true,
          // 화면이 "무엇으로 쌓였나" 를 그린다. 적립은 베팅 한 건에 한 줄이라 1:1 이다.
          bet: { select: { event: { select: { title: true } } } },
        },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * size,
        take: size,
      }),
      this.prisma.mileageGrant.count({ where }),
    ]);

    return {
      items: rows.map((row) => ({
        id: row.id.toString(),
        amount: row.amount.toString(),
        betId: row.betId.toString(),
        eventTitle: row.bet.event.title,
        createdAt: row.createdAt.toISOString(),
      })),
      page,
      size,
      totalElements,
      // 0건이면 0이다. 1로 두면 화면이 "1페이지 중 1페이지" 라면서 목록은 비게 된다.
      totalPages: Math.ceil(totalElements / size),
    };
  }
}
