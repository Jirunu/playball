import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../common/config/env.schema';
import { PrismaService } from '../../common/prisma/prisma.service';
import type { AvailabilityField } from './dto/availability.query.dto';
import { issueWalletChallenge, type WalletChallenge } from './wallet-challenge';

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
}
