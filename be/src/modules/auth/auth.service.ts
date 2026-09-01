import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../common/config/env.schema';
import { AppException } from '../../common/errors/app.exception';
import { ERROR_CODES } from '../../common/errors/codes';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import type { AvailabilityField } from './dto/availability.query.dto';
import type { SignUpRequestDto } from './dto/sign-up.request.dto';
import type { SignUpResponseDto } from './dto/sign-up.response.dto';
import { hashPassword } from './password';
import {
  issueWalletChallenge,
  verifyWalletChallenge,
  type WalletChallenge,
} from './wallet-challenge';

/**
 * UNIQUE 위반이 어느 컬럼에서 났는지 가려낸다.
 *
 * **`meta.target` 을 읽지 않는다.** 그 필드는 이 조합에 존재하지 않는다 — 드라이버 어댑터
 * (`@prisma/adapter-pg`)를 쓰면 Prisma 가 Postgres 오류를 그대로 감싸서 넘긴다.
 * 실제로 확인한 모양은 이렇다.
 *
 * ```jsonc
 * { "modelName": "User",
 *   "driverAdapterError": { "cause": {
 *     "originalCode": "23505",
 *     "originalMessage": "duplicate key value violates unique constraint \"users_loginId_key\"",
 *     "constraint": { "fields": ["\"loginId\""] } } } }   // 따옴표가 값 안에 들어 있다
 * ```
 *
 * 구조를 경로로 파고들면 어댑터를 바꾸거나 Prisma 를 올릴 때 조용히 null 이 되고, 그러면
 * 중복 안내가 전부 뭉뚱그린 CONFLICT 로 퇴화한다 — **에러 경로라 아무도 눈치채지 못한다.**
 * 그래서 meta 전체를 문자열로 눌러 컬럼 이름이 들어 있는지만 본다. `target` 이 있는 형태
 * (`['loginId']` · `'users_loginId_key'`)도 같은 방법으로 걸린다.
 *
 * 세 이름이 서로의 부분 문자열이 아니고 `modelName` 같은 다른 값과도 겹치지 않아
 * 오탐이 나지 않는다.
 *
 * 순서는 프론트 목업의 분기 순서(아이디 → 닉네임 → 지갑)와 같다. 한 요청이 두 제약을 동시에
 * 어겨도 유저에게는 한 번에 하나씩 안내하는 편이 낫다.
 */
function duplicatedField(
  meta: Record<string, unknown> | undefined,
): 'loginId' | 'nickname' | 'walletAddress' | null {
  const haystack = JSON.stringify(meta ?? {});

  if (haystack.includes('loginId')) return 'loginId';
  if (haystack.includes('nickname')) return 'nickname';
  if (haystack.includes('walletAddress')) return 'walletAddress';

  return null;
}

const DUPLICATE_ERRORS = {
  loginId: [
    ERROR_CODES.USER_LOGIN_ID_DUPLICATED,
    '이미 사용 중인 아이디입니다.',
  ],
  nickname: [
    ERROR_CODES.USER_NICKNAME_DUPLICATED,
    '이미 사용 중인 닉네임입니다.',
  ],
  walletAddress: [
    ERROR_CODES.WALLET_ALREADY_BOUND,
    '이미 다른 계정에 연결된 지갑입니다.',
  ],
} as const;

const CHALLENGE_ERRORS = {
  NONCE_EXPIRED: [
    ERROR_CODES.NONCE_EXPIRED,
    '논스가 만료되었거나 올바르지 않습니다.',
  ],
  SIGNATURE_INVALID: [
    ERROR_CODES.SIGNATURE_INVALID,
    '지갑 서명을 확인할 수 없습니다.',
  ],
} as const;

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    // ConfigModule 이 isGlobal 이라 auth.module.ts 에 import 를 더할 필요가 없다.
    private readonly config: ConfigService<Env, true>,
  ) {}

  /**
   * 해당 값으로 가입한 사람이 이미 있는지 본다.
   *
   * **값을 정규화하지 않는다.** 소문자로 바꾸거나 공백을 다듬으면 가입 시 DB UNIQUE 판정과
   * 기준이 달라진다 — "이미 사용 중" 이라고 답했는데 가입은 성공하는 불일치가 생긴다.
   * Postgres 의 UNIQUE 는 대소문자를 구분하므로 여기서도 그대로 비교한다.
   *
   * 확인과 가입 사이에 다른 사람이 같은 값으로 가입할 수 있다. 그래서 이 응답은 **참고값**이고
   * 최종 판정은 가입(169)의 DB UNIQUE 제약이 한다.
   */
  async isAvailable(field: AvailabilityField, value: string): Promise<boolean> {
    // findFirst 에 where 를 동적으로 넘기지 않고 분기한다.
    // { [field]: value } 로 만들면 Prisma 가 타입을 좁히지 못해 any 가 섞인다.
    const found =
      field === 'loginId'
        ? await this.prisma.user.findUnique({
            where: { loginId: value },
            select: { id: true },
          })
        : await this.prisma.user.findUnique({
            where: { nickname: value },
            select: { id: true },
          });

    return found === null;
  }

  /**
   * 지갑 소유권 챌린지를 발급한다 (Slice 0.1.3).
   *
   * **DB 를 만지지 않는다.** 저장소 없는 stateless 논스라 발급 기록을 남기지 않는다 —
   * 논스 자체가 HMAC 으로 발급 근거를 들고 다닌다. 자세한 설계는 `wallet-challenge.ts` 에 있다.
   *
   * 이 주소로 이미 가입한 사람이 있는지 **여기서 보지 않는다.** 소유권 증명과 중복 판정은
   * 다른 문제이고, 발급 단계에서 "이미 가입된 지갑" 을 알려주면 지갑 주소로 가입 여부를
   * 캐낼 수 있다. 그 판정은 가입(169)이 DB UNIQUE 로 한다.
   */
  issueWalletNonce(walletAddress: string): WalletChallenge {
    return issueWalletChallenge(
      this.config.get('WALLET_CHALLENGE_SECRET', { infer: true }),
      walletAddress,
    );
  }

  /**
   * 계정을 만들고 지갑을 바인딩한다 (Slice 0.1.4).
   *
   * **검증이 먼저고 생성이 나중이다.** 서명이 틀리면 DB 를 한 번도 만지지 않는다 —
   * "검증 실패 시 계정이 생성되지 않는다" 가 티켓의 완료 기준이다.
   *
   * **트랜잭션을 쓰지 않는다.** 쓰기가 `user.create` 한 번뿐이고 단일 statement 는 그
   * 자체로 원자적이다. 감쌀 두 번째 쓰기가 생기면 그때 넣는다.
   *
   * 지갑 주소는 소문자로 저장한다. EIP-55 대소문자는 체크섬일 뿐이고, 섞인 채로 저장하면
   * 같은 주소가 UNIQUE 를 두 번 통과해 **두 계정이 같은 지갑을 갖게 된다.**
   *
   * 여기서 만든 계정의 `walletAddress` 를 바꾸는 경로는 없다. ERD 가 요구한 "교체 금지" 를
   * UPDATE 를 노출하지 않는 것으로 지킨다.
   */
  async signUp(request: SignUpRequestDto): Promise<SignUpResponseDto> {
    const verdict = verifyWalletChallenge(
      this.config.get('WALLET_CHALLENGE_SECRET', { infer: true }),
      request.walletAddress,
      request.nonce,
      request.walletSignature,
    );

    if (!verdict.ok) {
      const [code, message] = CHALLENGE_ERRORS[verdict.reason];
      throw new AppException(code, HttpStatus.BAD_REQUEST, message);
    }

    try {
      const user = await this.prisma.user.create({
        data: {
          loginId: request.loginId,
          // 평문은 여기서 끝난다. 저장·로그·응답 어디에도 남기지 않는다.
          passwordHash: hashPassword(request.password),
          nickname: request.nickname,
          walletAddress: request.walletAddress.toLowerCase(),
          address: request.address,
          email: request.email,
          phone: request.phone,
          // role · pointBalance · mileageBalance 는 스키마 기본값(USER · 0 · 0)에 맡긴다.
          // 요청에서 받지 않으므로 아무나 ADMIN 으로 가입할 수 없다.
        },
        select: {
          id: true,
          nickname: true,
          walletAddress: true,
          role: true,
        },
      });

      // 펼치지 않고 하나씩 옮긴다. `...user` 로 쓰면 DTO 에 없는 `id` 가 응답에 섞여
      // 문서에 없는 필드가 나간다 (BigInt 라 인터셉터가 문자열로 바꿔 조용히 통과한다).
      return {
        userId: user.id.toString(),
        nickname: user.nickname,
        walletAddress: user.walletAddress,
        role: user.role,
      };
    } catch (cause) {
      throw this.toSignUpError(cause);
    }
  }

  /**
   * 중복 판정은 **DB UNIQUE 가 한다.** 167 의 `availability` 로 미리 물어봤더라도 그 사이에
   * 다른 사람이 같은 값으로 가입할 수 있어, 미리 조회하는 것으로는 경합을 막지 못한다.
   *
   * 그래서 조회 없이 넣어 보고 걸리면 사유를 가른다 — 정상 가입 경로에 추가 쿼리가 없다.
   */
  private toSignUpError(cause: unknown): unknown {
    if (
      !(cause instanceof Prisma.PrismaClientKnownRequestError) ||
      cause.code !== 'P2002'
    ) {
      return cause;
    }

    const field = duplicatedField(cause.meta);
    if (field === null) {
      // 아직 없는 UNIQUE 제약이 늘어났을 때를 위한 자리다. 무엇인지 못 가려도
      // 500 보다는 409 가 사실에 가깝다.
      return new AppException(
        ERROR_CODES.CONFLICT,
        HttpStatus.CONFLICT,
        '이미 사용 중인 값이 있습니다.',
      );
    }

    const [code, message] = DUPLICATE_ERRORS[field];
    return new AppException(code, HttpStatus.CONFLICT, message);
  }
}
