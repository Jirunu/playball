/**
 * @file users.service.ts
 * @description 사용자 프로필 조회 및 계정 관련 비즈니스 로직 서비스.
 * 사용자 상세 정보, 연락처, 지갑 주소 및 포인트/마일리지 잔액 조회를 담당한다.
 */

import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CHARGE_STATUSES, POINT_DIRECTIONS } from '@app/shared';
import {
  BALANCE_SELECT,
  availableForBet,
  availableForWithdraw,
  type BalanceColumns,
} from '../../balance/ledger';
import type { Env } from '../../common/config/env.schema';
import { AppException } from '../../common/errors/app.exception';
import { ERROR_CODES } from '../../common/errors/codes';
import { PrismaService } from '../../common/prisma/prisma.service';
import {
  DEFAULT_PAGE,
  DEFAULT_SIZE,
} from './dto/list-my-mileage-grants.query.dto';
import type { ListMyMileageGrantsQueryDto } from './dto/list-my-mileage-grants.query.dto';
import type { MyBalanceResponseDto } from './dto/my-balance.response.dto';
import type { MyProfileResponseDto } from './dto/my-profile.response.dto';
import type { MyMileageGrantsPageDto } from './dto/my-mileage-grants.response.dto';

// 문자열 리터럴을 직접 쓰지 않는다 — `@app/shared` 가 상태값의 단일 정본이다.
const CHARGE = POINT_DIRECTIONS[0];
const PAID = CHARGE_STATUSES[1];

/**
 * 사용자 계정 및 프로필 서비스.
 */
@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
  ) {}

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
      //
      // 🔴 **선지급(S15P21A503-356)이 들어온 뒤로는 이 값이 가용 인출액과 다를 수 있다.**
      // 그 둘을 구별해야 하는 화면은 `GET /users/{userId}/balance` 를 읽는다. 계산은 두 엔드포인트가
      // 같은 함수(`availableForBet`)를 쓰므로 갈라지지 않는다.
      pointBalance: availableForBet(user).toString(),
      mileageBalance: user.mileageBalance.toString(),
    };
  }

  /**
   * 잔액만 돌려준다 (S15P21A503-356, 정책 §7-2).
   *
   * ## 왜 `GET /users/{userId}` 와 따로인가 — **폴링**
   *
   * 충전 확정을 기다리는 동안 화면은 잔액을 주기적으로 다시 읽는다. 그런데
   * {@link getMyProfile} 은 이메일·전화번호·주소를 함께 돌려주므로 **개인정보를 몇 초마다
   * 다시 내보내게 된다.** 잔액은 이제 필드가 열 개짜리 독립된 자원이라 자기 주소를 갖는다.
   *
   * ## 정본은 하나다
   *
   * `pointBalance` 는 {@link getMyProfile} 과 **같은 `availableForBet` 파생**이다. 두 곳이
   * 각자 계산하면 어느 한쪽만 고쳐질 때 화면이 서로 다른 잔액을 보게 된다.
   *
   * ## 한도를 함께 내려주는 이유
   *
   * 결제는 이미 승인된 뒤 충전 API 가 호출되므로, 한도 초과를 서버가 거절하면 **환불이
   * 필요한 실패**가 된다(정책 §5-3). 화면이 충전 화면 진입 시 한도를 미리 알면 결제 자체를
   * 시작하지 않을 수 있다 — 그것이 1차 방어이고 서버 검사가 2차 방어다.
   *
   * @param userId 조회 대상 사용자의 DB ID (BigInt 문자열)
   * @returns 잔액 네 칸 · 파생 두 값 · 한도 세 값
   * @throws {AppException} 401 사용자가 DB 에 존재하지 않는 경우
   */
  async getMyBalance(userId: string): Promise<MyBalanceResponseDto> {
    const id = BigInt(userId);

    const [user, softPendingCount] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id },
        select: BALANCE_SELECT,
      }),
      // 확정을 기다리는 충전 건수. 한도 안내용이라 원장을 세는 것이 정본이다 —
      // `users` 에 캐시 칸을 두면 갱신 지점이 또 하나 늘어난다.
      this.prisma.pointTransaction.count({
        where: { userId: id, direction: CHARGE, status: PAID },
      }),
    ]);

    if (user === null) {
      throw new AppException(
        ERROR_CODES.UNAUTHORIZED,
        HttpStatus.UNAUTHORIZED,
        '로그인이 필요합니다.',
      );
    }

    return this.toBalanceResponse(user, softPendingCount);
  }

  /**
   * 네 칸을 응답으로 옮긴다. **금액은 전부 문자열이고 건수만 숫자다** — `BIGINT` 를
   * JSON number 로 내보내면 정밀도를 잃는다(`api_convention.md` §5).
   */
  private toBalanceResponse(
    balance: BalanceColumns,
    softPendingCount: number,
  ): MyBalanceResponseDto {
    const forBet = availableForBet(balance);

    return {
      // 같은 수를 두 이름으로 준다. 기존 이름(`pointBalance`)은 프론트가 새 이름으로
      // 옮겨 갈 동안의 호환용이다.
      pointBalance: forBet.toString(),
      availableForBet: forBet.toString(),
      availableForWithdraw: availableForWithdraw(balance).toString(),
      softBalance: balance.softBalance.toString(),
      hardBalance: balance.hardBalance.toString(),
      softReserved: balance.softReserved.toString(),
      hardReserved: balance.hardReserved.toString(),
      softLimit: this.config
        .get('SOFT_BALANCE_MAX_PER_USER', { infer: true })
        .toString(),
      softPendingCount,
      softPendingLimit: this.config.get('SOFT_PENDING_MAX_COUNT', {
        infer: true,
      }),
    };
  }

  /**
   * 내 마일리지 적립 내역을 돌려준다 (S15P21A503-205, 완료 기준 ③).
   *
   * ## 왜 `users` 모듈인가
   *
   * `mileage_grants` 는 인덱서(`indexer/handlers/mileage.ts`)만 쓰던 표라 HTTP 주인이 없었다.
   * 여기에 둔 이유는 **`GET /users/{userId}` 가 내려주는 `mileageBalance` 의 내역이기 때문**이다 — 잔액을
   * 주는 곳과 그 잔액이 어떻게 쌓였는지를 주는 곳이 같으면 화면이 한 자리만 보면 된다.
   *
   * 모듈을 새로 만들지 않았다. 컨트롤러 하나·조회 하나짜리 모듈은 이 저장소 규모에서 과하다.
   *
   * ## 적립만 있고 차감이 없다
   *
   * ADR-0008 이 마일리지 차감 원장을 두지 않기로 확정했다. 그래서 **이 목록의 합은 잔액과
   * 같지 않다** — 응모로 나간 만큼이 빠져 있다. 나간 쪽은 `GET /users/{userId}/entries` 가 수량과 단가로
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
