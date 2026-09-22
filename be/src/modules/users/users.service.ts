/**
 * @file users.service.ts
 * @description 사용자 프로필 조회·수정 및 계정 관련 비즈니스 로직 서비스.
 * 사용자 상세 정보, 연락처, 지갑 주소 및 포인트/마일리지 잔액 조회와 연락처 네 필드의 부분 수정을 담당한다.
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
import { chargedAmountSince } from '../../balance/ledger';
import type { Env } from '../../common/config/env.schema';
import { kstDayStart, kstNextDayStart } from '../../common/time/kst';
import { AppException } from '../../common/errors/app.exception';
import { ERROR_CODES } from '../../common/errors/codes';
import { assertNameAllowed } from '../../common/moderation/restricted-name';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import {
  DEFAULT_PAGE,
  DEFAULT_SIZE,
} from './dto/list-my-mileage-grants.query.dto';
import type { ListMyMileageGrantsQueryDto } from './dto/list-my-mileage-grants.query.dto';
import type { MyBalanceResponseDto } from './dto/my-balance.response.dto';
import type { MyProfileResponseDto } from './dto/my-profile.response.dto';
import type { MyMileageGrantsPageDto } from './dto/my-mileage-grants.response.dto';
import type { UpdateMyProfileRequestDto } from './dto/update-my-profile.request.dto';

// 문자열 리터럴을 직접 쓰지 않는다 — `@app/shared` 가 상태값의 단일 정본이다.
const CHARGE = POINT_DIRECTIONS[0];
const PAID = CHARGE_STATUSES[1];

/**
 * 프로필 응답에 싣는 컬럼. 조회와 수정이 **같은 목록을 써야** 두 경로의 응답이 갈리지 않는다.
 */
const PROFILE_SELECT = {
  id: true,
  nickname: true,
  walletAddress: true,
  role: true,
  supportedTeam: true,
  address: true,
  email: true,
  phone: true,
  profileImageCid: true,
  ...BALANCE_SELECT,
  mileageBalance: true,
} as const;

/** {@link PROFILE_SELECT} 가 꺼내 오는 행. */
type ProfileRow = {
  id: bigint;
  nickname: string;
  walletAddress: string;
  role: string;
  /** 고르지 않았으면 NULL 이다 (S15P21A503-617·620). */
  supportedTeam: string | null;
  /** 가입 때 받지 않으므로 `PATCH` 로 채우기 전까지 NULL 이다 (S15P21A503-651). */
  address: string | null;
  email: string;
  phone: string;
  /** 프로필 사진으로 쓰는 카드 CID. 안 쓰면 NULL 이다 (S15P21A503-832). */
  profileImageCid: string | null;
  mileageBalance: bigint;
} & BalanceColumns;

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
      select: PROFILE_SELECT,
    });

    if (user === null) throw this.sessionGone();

    return this.toProfileResponse(user);
  }

  /**
   * 내 정보를 부분 수정한다 (S15P21A503-621).
   *
   * ## 보낸 칸만 바뀐다
   *
   * DTO 의 다섯 칸이 전부 선택이므로 `data` 에 그대로 넘기면 Prisma 가 `undefined` 인 칸을
   * 건너뛴다. 빠진 칸은 그대로 남는다.
   *
   * 🔴 **`supportedTeam` 만 예외다** (S15P21A503-665). 그 칸은 nullable 이라 `null` 을
   * 보내면 **지운다** — 가르는 것은 Prisma 다(`undefined` 는 생략, `null` 은 기록).
   * 나머지 넷은 `NOT NULL` 이라 `null` 이 애초에 유효한 입력이 아니다.
   *
   * ## 빈 바디를 거절하는 이유
   *
   * 모든 칸이 `@IsOptional` 이라 `{}` 는 `ValidationPipe` 를 통과한다. 그대로 두면 아무것도
   * 바꾸지 않는 `UPDATE` 가 나가 `updatedAt` 만 밀린다. 화면이 실수로 빈 폼을 보낸 것이므로
   * 조용히 200 을 주는 것보다 알려 주는 편이 낫다.
   *
   * ## 🔴 `P2002` 를 닉네임 중복으로 **단정한다**
   *
   * 이 메서드가 건드리는 다섯 칸 중 UNIQUE 는 `nickname` 하나뿐이다 — `email` 은 스키마가
   * *"연락처 성격이라 인증·UNIQUE 없음"* 으로 정했고 `address`·`phone` 도 마찬가지다.
   * 그래서 어느 컬럼이 터졌는지 가려낼 필요가 없다.
   *
   * ⚠️ **이 단정은 UNIQUE 칸이 하나 더 늘면 깨진다.** 그때는 어느 칸인지 가려내야 한다.
   * `auth.service.ts` 에 같은 일을 하는 `duplicatedField()` 가 있지만 **가져올 수 없다** —
   * depcruise 의 `no-cross-module-import` 가 모듈 간 직접 import 를 막는다. 공통이 필요해지는
   * 시점이 그 헬퍼를 `common/` 으로 올릴 시점이다.
   *
   * 미리 `findUnique` 로 중복을 확인하지 않는다. 확인과 `UPDATE` 사이에 남이 그 닉네임을
   * 가져갈 수 있어 어차피 `P2002` 를 잡아야 한다 — 판정은 DB 가 한다.
   *
   * ## 🔴 `profileImageCid` 만 길이 둘이다 (S15P21A503-832)
   *
   * 나머지 칸은 받은 값을 그대로 쓰면 되지만 이 칸은 **그 사용자의 카드 CID 인지**
   * 확인해야 한다 — 안 하면 남의 카드를 자기 프로필로 걸 수 있다. 그 확인이 DB 를
   * 필요로 해서 DTO 가 아니라 여기 있고, 환불과의 경합까지 다뤄야 해서
   * {@link updateWithOwnedImage} 로 나가 있다.
   *
   * **해제(`null`)는 갈라지지 않는다.** 지우는 데 확인할 것이 없다.
   *
   * @param userId 수정 대상 사용자의 DB ID (BigInt 문자열). **세션 값이지 경로 값이 아니다**
   * @param request 수정할 필드. 보낸 것만 반영된다
   * @returns 수정이 반영된 프로필 상세 DTO
   * @throws {AppException} 400 바꿀 필드가 하나도 없거나 닉네임이 사용 금지어인 경우
   * @throws {AppException} 401 사용자가 DB 에 존재하지 않는 경우
   * @throws {AppException} 409 닉네임이 이미 다른 사용자의 것인 경우
   * @throws {AppException} 422 `profileImageCid` 가 그 사용자의 카드가 아닌 경우
   */
  async updateMyProfile(
    userId: string,
    request: UpdateMyProfileRequestDto,
  ): Promise<MyProfileResponseDto> {
    if (Object.values(request).every((value) => value === undefined)) {
      throw new AppException(
        ERROR_CODES.VALIDATION_FAILED,
        HttpStatus.BAD_REQUEST,
        '수정할 항목이 없습니다.',
      );
    }

    /*
      닉네임을 바꿀 때만 본다 (S15P21A503-861). 가입 때 통과한 이름이라도 **여기서 바꾸면
      그만이라** 입구를 하나만 지키면 뚫린다.

      ⚠️ 아이디는 이 경로에 없다 — 바꾸는 수단을 두지 않았다. 그래서 아이디 검사는 가입
      한 곳뿐이고, 동시에 **오탐이 나면 되돌릴 방법도 없다.**
    */
    if (request.nickname !== undefined) {
      assertNameAllowed('닉네임', request.nickname);
    }

    const id = BigInt(userId);
    const imageCid = request.profileImageCid;

    try {
      const user =
        typeof imageCid === 'string'
          ? await this.updateWithOwnedImage(id, request, imageCid)
          : await this.prisma.user.update({
              where: { id },
              data: request,
              select: PROFILE_SELECT,
            });

      return this.toProfileResponse(user);
    } catch (cause) {
      throw this.toUpdateError(cause);
    }
  }

  /**
   * 카드 CID 를 프로필 사진으로 거는 경로 (S15P21A503-832).
   *
   * ## 🔴 쓰기가 확인보다 **먼저**다. 순서를 뒤집으면 이 방어가 사라진다
   *
   * 확인과 저장이 두 걸음이라 그 사이에 환불(S15P21A503-762)이 지나갈 수 있다. 환불은
   * `nft_mints.imageCid` 를 비우고 `users.profileImageCid` 도 함께 비우는데, 그 시점에
   * 우리 값이 아직 안 써졌으면 **지울 것을 못 찾고** 그 뒤에 우리가 쓴다 — 결과는
   * *"가리키는 카드가 없는 CID"* 다.
   *
   * ```
   * t1  설정: CID A 가 내 카드인가? → 있다
   * t2  환불: nft_mints.imageCid = NULL, 환급, profileImageCid 가 A 면 지움 → 0행
   * t3  설정: profileImageCid = A 저장          ← 없어진 카드를 가리킨다
   * ```
   *
   * Postgres 는 **두 트랜잭션이 같은 행을 쓸 때만** 순서를 강제한다(행 잠금). 위에서는
   * 우리가 `nft_mints` 를 읽기만 하므로 겹치는 쓰기가 없어 아무도 막지 않는다.
   *
   * 그래서 **`users` 행을 먼저 쓴다.** 환불도 마일리지 환급 때문에 같은 행을 쓰므로
   * 둘이 그 잠금에서 줄을 선다. 확인은 잠금을 쥔 뒤에 하니, 그 시점 이후로는 환불이
   * 끼어들 수 없다.
   *
   * | 먼저 잠근 쪽 | 결과 |
   * |---|---|
   * | 설정 | 환불이 환급에서 블록 → 우리가 통과·커밋 → 환불이 풀려 우리 값을 지운다 |
   * | 환불 | 우리 `update` 가 블록 → 환불 커밋 → 우리가 확인에서 걸려 **롤백 · 422** |
   *
   * 어느 쪽이든 최종값은 `NULL` 이다.
   *
   * ⚠️ **`NftMintsService.revert` 가 `users` 행을 쓴다는 사실에 기대고 있다.** 그쪽이
   * 마일리지를 안 건드리게 바뀌면 이 방어가 조용히 사라진다 — 그 파일에 대응 주석이 있다.
   *
   * @param id 수정 대상 사용자
   * @param request 수정할 필드 전체. **`profileImageCid` 만 따로 쓰지 않는다** — 한 번의
   *   `UPDATE` 여야 다른 칸이 별도 트랜잭션으로 갈라지지 않는다
   * @param imageCid 소유를 확인할 CID (`request.profileImageCid` 와 같은 값)
   * @returns 갱신된 프로필 행
   * @throws {AppException} 422 그 사용자의 카드가 아닌 경우
   */
  private async updateWithOwnedImage(
    id: bigint,
    request: UpdateMyProfileRequestDto,
    imageCid: string,
  ): Promise<ProfileRow> {
    return this.prisma.$transaction(async (tx) => {
      const user = await tx.user.update({
        where: { id },
        data: request,
        select: PROFILE_SELECT,
      });

      // 부분 유니크(`nft_mints_user_pinned_unique`)가 사용자당 최대 1행을 보장하므로
      // 결과는 0 또는 1 이다. 상태(`MINTING`/`MINTED`)는 보지 않는다 — `imageCid` 가
      // 채워졌다는 것이 곧 "핀이 올라갔고 이 사용자 것" 이고, 화면은 체인 확정 전에 묻는다.
      const owned = await tx.nftMint.findFirst({
        where: { userId: id, imageCid },
        select: { id: true },
      });

      if (owned === null) {
        throw new AppException(
          ERROR_CODES.PROFILE_IMAGE_NOT_OWNED,
          HttpStatus.UNPROCESSABLE_ENTITY,
          '이 카드의 이미지가 아닙니다.',
        );
      }

      return user;
    });
  }

  /**
   * 수정 중 발생한 Prisma 예외를 도메인 예외로 바꾼다. 나머지는 원본 그대로 올려보낸다.
   *
   * @param cause 원본 발생 예외
   * @returns 정제된 AppException 또는 원본 예외
   */
  private toUpdateError(cause: unknown): unknown {
    if (!(cause instanceof Prisma.PrismaClientKnownRequestError)) return cause;

    // 수정 대상 행이 없다. 토큰은 유효한데 계정이 사라진 상태라 조회와 같은 판단을 한다.
    if (cause.code === 'P2025') return this.sessionGone();

    if (cause.code === 'P2002') {
      return new AppException(
        ERROR_CODES.USER_NICKNAME_DUPLICATED,
        HttpStatus.CONFLICT,
        '이미 사용 중인 닉네임입니다.',
      );
    }

    return cause;
  }

  /**
   * 토큰은 통과했는데 계정 행이 없을 때의 예외.
   *
   * 404 가 아니라 401 인 것은 **남의 계정을 찾는 상황이 아니기 때문**이다 — 가드가 이미
   * 본인임을 확인했으므로, 행이 없다는 것은 세션이 가리키는 계정이 사라졌다는 뜻이다.
   */
  private sessionGone(): AppException {
    return new AppException(
      ERROR_CODES.UNAUTHORIZED,
      HttpStatus.UNAUTHORIZED,
      '로그인이 필요합니다.',
    );
  }

  /**
   * 프로필 행을 응답 DTO 로 옮긴다. **조회와 수정이 이 한 곳을 같이 쓴다** — 두 벌로 두면
   * 필드가 하나 늘 때 한쪽만 고쳐져 화면이 부르는 메서드에 따라 다른 모양을 받는다.
   */
  private toProfileResponse(user: ProfileRow): MyProfileResponseDto {
    return {
      userId: user.id.toString(),
      nickname: user.nickname,
      walletAddress: user.walletAddress,
      role: user.role,
      supportedTeam: user.supportedTeam,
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
      profileImageCid: user.profileImageCid,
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

    // 🔴 **시각을 한 번만 잡는다** (S15P21A503-649). 하루의 시작과 리셋 시각을 각각
    // 계산하면 자정 직전 요청에서 둘이 다른 날을 가리켜 *"오늘 사용액은 0 인데 리셋은
    // 이미 지났다"* 같은 조합이 나간다. 충전 쪽 `softGrantLimits()` 도 같은 처리를 한다.
    const now = new Date();
    const dayStart = kstDayStart(now);

    const [user, softPendingCount, dailyCharged] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id },
        select: BALANCE_SELECT,
      }),
      // 확정을 기다리는 충전 건수. 한도 안내용이라 원장을 세는 것이 정본이다 —
      // `users` 에 캐시 칸을 두면 갱신 지점이 또 하나 늘어난다.
      this.prisma.pointTransaction.count({
        where: { userId: id, direction: CHARGE, status: PAID },
      }),
      // 🔴 **충전 판정과 같은 함수를 쓴다** — 질의를 여기 다시 적으면 조건이 갈릴 수 있고,
      // 갈리는 순간 화면이 "남았다"고 한 금액이 서버에서 거절된다(그 거절은 환불이 필요한
      // 실패다). 제외할 줄이 없으므로 네 번째 인자를 넘기지 않는다.
      chargedAmountSince(this.prisma, id, dayStart),
    ]);

    if (user === null) {
      throw new AppException(
        ERROR_CODES.UNAUTHORIZED,
        HttpStatus.UNAUTHORIZED,
        '로그인이 필요합니다.',
      );
    }

    return this.toBalanceResponse(user, softPendingCount, dailyCharged, now);
  }

  /**
   * 네 칸을 응답으로 옮긴다. **금액은 전부 문자열이고 건수만 숫자다** — `BIGINT` 를
   * JSON number 로 내보내면 정밀도를 잃는다(`api_convention.md` §5). 시각은 ISO 8601 이다.
   *
   * @param dailyCharged 오늘(KST) 지급된 충전의 합
   * @param now 호출자가 잡은 기준 시각. **여기서 다시 `new Date()` 를 부르지 않는다**
   */
  private toBalanceResponse(
    balance: BalanceColumns,
    softPendingCount: number,
    dailyCharged: bigint,
    now: Date,
  ): MyBalanceResponseDto {
    const forBet = availableForBet(balance);
    const dailyLimit = BigInt(
      this.config.get('DAILY_CHARGE_MAX_PER_USER', { infer: true }),
    );
    // ⚠️ **0 에서 자른다.** 운영이 한도를 내리면 이미 쓴 금액이 한도를 넘을 수 있고,
    // 그대로 빼면 음수 금액 문자열이 화면으로 나간다.
    const remaining =
      dailyLimit > dailyCharged ? dailyLimit - dailyCharged : 0n;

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
      dailyChargeLimit: dailyLimit.toString(),
      dailyCharged: dailyCharged.toString(),
      dailyChargeRemaining: remaining.toString(),
      dailyChargeResetAt: kstNextDayStart(now).toISOString(),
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
   * 같지 않다** — 나간 만큼이 빠져 있다.
   *
   * 나가는 경로가 **둘**이다 (S15P21A503-760, ADR-0016) — 응모는
   * `GET /users/{userId}/entries` 가 수량과 단가로 **역산**하고, NFT 발행은 차감 시점 금액이
   * `nft_mints.spentMileage` 에 **스냅샷**으로 남는다. 발행에는 역산할 단가가 없기 때문이다.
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
