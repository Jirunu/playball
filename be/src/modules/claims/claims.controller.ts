/**
 * @file 정산 수령 컨트롤러
 * @description 수령 서명 문서를 발급하는 엔드포인트와, 서명된 수령을 접수해 체인으로 개별 전송하는 엔드포인트를 노출한다.
 */

import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedUser } from '../../common/auth/authenticated-user';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { ApiEnvelope, ApiErrorEnvelope } from '../../common/swagger/envelope';
import { ClaimsService } from './claims.service';
import { ClaimTxReceiptDto } from './dto/claim-tx-receipt.response.dto';
import { CreateClaimIntentRequestDto } from './dto/create-claim-intent.request.dto';
import { CreateClaimIntentResponseDto } from './dto/create-claim-intent.response.dto';
import { CreateClaimRequestDto } from './dto/create-claim.request.dto';

/**
 * 정산 수령 컨트롤러.
 *
 * `@Public()` 을 붙이지 않는 것이 곧 인증 요구다 — 전역 가드가 모든 라우트 앞에 서 있다
 * (S15P21A503-171).
 *
 * **두 엔드포인트 어디에도 지갑 주소를 받지 않는다.** 대상은 토큰 주인의 바인딩 지갑뿐이라,
 * 주소를 받았다면 매번 필요했을 소유권 검사가 아예 없어진다(베팅 API 와 같은 판단).
 */
@ApiTags('claims')
// 전역 프리픽스와 합쳐져 `/api/v1/claims` 가 된다.
@Controller('claims')
@ApiBearerAuth()
export class ClaimsController {
  constructor(private readonly claimsService: ClaimsService) {}

  /**
   * 수령 서명 문서를 발급한다.
   *
   * @param user 수령하는 사용자
   * @param request 대상 경기
   * @returns 지갑에 그대로 넘길 수 있는 EIP-712 서명 문서
   */
  @Post('intents')
  // 만들어지는 리소스가 없다 — DB 에 아무것도 쓰지 않는다. api_convention §2 의
  // *"200 = 조회 성공"* 에 해당한다.
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: '수령 서명 재료 발급',
    description:
      '지갑이 서명할 EIP-712 `Claim` 문서를 통째로 만들어 돌려준다. **프론트가 채워 넣을 값이 없다** — ' +
      '받은 응답을 그대로 `eth_signTypedData_v4` 에 넘기고, 나온 서명을 `POST /claims` 로 보내면 된다.\n\n' +
      '**왜 서버가 만드나.** 서명 대상에는 온체인 이벤트 번호와 마켓 컨트랙트 주소가 들어가는데 ' +
      '프론트는 둘 다 알 수 없다. 틀린 값으로도 **서명은 정상적으로 만들어지고**, 실패는 온체인 ' +
      '거절로만 드러난다.\n\n' +
      '**이 호출은 아무것도 확정하지 않는다.** DB 에 저장되는 것이 없고 논스도 남기지 않는다 — ' +
      '되돌아간 수령은 온체인 논스 비트까지 함께 풀리므로 재시도는 문서를 다시 받으면 된다.\n\n' +
      '**금액이 응답에 없다.** 지급액은 컨트랙트가 풀에서 계산하므로 서명 대상이 아니다. ' +
      '화면에 보여줄 예상 수령액은 `GET /users/{userId}/claims` 의 `payoutAmount` 를 쓴다.',
  })
  @ApiEnvelope(CreateClaimIntentResponseDto, {
    description: '발급 성공. 아무것도 저장되지 않았다',
  })
  @ApiErrorEnvelope(
    400,
    '`eventId` 가 앞자리 0 없는 양의 정수 문자열이 아니다(VALIDATION_FAILED)',
  )
  @ApiErrorEnvelope(401, '토큰이 없거나 만료됐다')
  @ApiErrorEnvelope(
    404,
    '그런 경기가 없거나, **그 경기에 확정된 내 베팅이 없다**(NOT_FOUND). ' +
      '`QUEUED` · `REJECTED` 인 건도 여기에 걸린다 — 체인에 예치된 금액이 없다',
  )
  @ApiErrorEnvelope(
    409,
    '아직 결과가 확정되지 않았다(CLAIM_NOT_SETTLED) · 이미 수령했다(CLAIM_ALREADY_CLAIMED) · ' +
      '체인에 등록되지 않은 경기다(EVENT_NOT_ON_CHAIN)',
  )
  @ApiErrorEnvelope(
    422,
    '받을 금액이 0 이다(CLAIM_NOTHING_TO_CLAIM) — 미적중이거나 적중자 0명 정산이다. ' +
      '**새로고침해도 달라지지 않는다**',
  )
  createIntent(
    @CurrentUser() user: AuthenticatedUser,
    @Body() request: CreateClaimIntentRequestDto,
  ): Promise<CreateClaimIntentResponseDto> {
    return this.claimsService.createIntent(user, request);
  }

  /**
   * 서명된 수령을 접수하고 체인으로 개별 전송한다.
   *
   * @param user 수령하는 사용자
   * @param request 서명 재료 발급 응답을 그대로 실은 접수 요청
   * @returns 온체인 트랜잭션 접수증
   */
  @Post()
  // **202 다.** 만들어지는 리소스가 없고 수령이 성사됐는지도 알 수 없다 — 돌려줄 수 있는
  // 것은 접수증뿐이다. 관리자 확정·취소(S15P21A503-191)와 같은 판단이다.
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: '수령 접수',
    description:
      '서명을 검증하고 **배치를 거치지 않고 그 자리에서** 온체인 `claimFor` 를 개별 전송한다.\n\n' +
      '`nonce` 와 `deadline` 은 `POST /claims/intents` 가 준 값을 **그대로** 보내야 한다 — ' +
      '서명 대상에 들어간 값이라 한 글자만 달라도 서명이 깨진다.\n\n' +
      '**수령 완료를 뜻하지 않는다.** 응답 시점에 채굴은 끝나지 않았고 체인이 되돌릴 수도 있다. ' +
      '`bets.claimedAt` 이 찍히고 잔액이 느는 것은 인덱서가 온체인 `Claimed` / `Refunded` 로그를 ' +
      '받은 뒤다.\n\n' +
      '**화면이 할 일**: 이 응답을 받으면 그 건이 `CLAIMING` 이 된다. ' +
      '`GET /users/{userId}/claims/{eventId}` 를 3초 간격으로 물어 `CLAIMED` 로 바뀌기를 기다리고(60초 상한), ' +
      '바뀌면 폴링을 멈추고 `GET /users/{userId}` 로 잔액을 다시 읽는다. ' +
      '**상한에 닿아도 실패로 단정하지 않는다** — "처리 지연" 으로 안내하고 재시도를 연다.',
  })
  @ApiEnvelope(ClaimTxReceiptDto, {
    status: 202,
    description:
      '전송 접수. **수령 성사를 이 응답이 보장하지 않는다** — 확정은 온체인 로그가 정한다',
  })
  @ApiErrorEnvelope(
    400,
    '입력 형식이 틀렸거나 `deadline` 이 이미 지났다(VALIDATION_FAILED). ' +
      '또는 서명자가 바인딩 지갑과 다르다(SIGNATURE_INVALID) — ' +
      '**`intents` 가 준 값을 고쳐 보냈을 때 여기에 걸린다**',
  )
  @ApiErrorEnvelope(401, '토큰이 없거나 만료됐다')
  @ApiErrorEnvelope(404, '그 경기에 확정된 내 베팅이 없다(NOT_FOUND)')
  @ApiErrorEnvelope(
    409,
    'CLAIM_NOT_SETTLED · CLAIM_ALREADY_CLAIMED · EVENT_NOT_ON_CHAIN, ' +
      '또는 **체인이 수령을 거절했다**(CLAIM_CHAIN_REJECTED). ' +
      '**어느 쪽이든 잔액은 움직이지 않았다** — 수령은 실패 시 트랜잭션 전체가 되돌아간다',
  )
  @ApiErrorEnvelope(422, '받을 금액이 0 이다(CLAIM_NOTHING_TO_CLAIM)')
  @ApiErrorEnvelope(
    502,
    '체인에 요청을 보내지 못했다(CHAIN_SEND_FAILED) — RPC 장애이거나 ' +
      '**릴레이어 지갑의 가스가 말랐다**. 수령은 가스를 서비스가 대납한다',
  )
  createClaim(
    @CurrentUser() user: AuthenticatedUser,
    @Body() request: CreateClaimRequestDto,
  ): Promise<ClaimTxReceiptDto> {
    return this.claimsService.createClaim(user, request);
  }
}
