/**
 * @file 포인트 인출 컨트롤러
 * @description 인출 서명 문서를 발급하는 엔드포인트와, 서명된 인출을 접수해 체인으로 개별 전송하는 엔드포인트를 노출한다.
 */

import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedUser } from '../../common/auth/authenticated-user';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { ApiEnvelope, ApiErrorEnvelope } from '../../common/swagger/envelope';
import { CreateWithdrawalIntentRequestDto } from './dto/create-withdrawal-intent.request.dto';
import { CreateWithdrawalIntentResponseDto } from './dto/create-withdrawal-intent.response.dto';
import { CreateWithdrawalRequestDto } from './dto/create-withdrawal.request.dto';
import { CreateWithdrawalResponseDto } from './dto/create-withdrawal.response.dto';
import { WithdrawalsService } from './withdrawals.service';

/**
 * 포인트 인출 컨트롤러.
 *
 * `@Public()` 을 붙이지 않는 것이 곧 인증 요구다 — 전역 가드가 모든 라우트 앞에 서 있다
 * (S15P21A503-171).
 *
 * **두 엔드포인트 어디에도 지갑 주소를 받지 않는다.** 대상은 토큰 주인의 바인딩 지갑뿐이라,
 * 주소를 받았다면 매번 필요했을 소유권 검사가 아예 없어진다(충전·베팅·수령과 같은 판단).
 */
@ApiTags('point-transactions')
// 전역 프리픽스와 합쳐져 `/api/v1/point-transactions/withdrawals` 가 된다.
@Controller('point-transactions/withdrawals')
@ApiBearerAuth()
export class WithdrawalsController {
  constructor(private readonly withdrawalsService: WithdrawalsService) {}

  /**
   * 인출 서명 문서를 발급한다.
   *
   * @param user 인출하는 사용자
   * @param request 인출 금액
   * @returns 지갑에 그대로 넘길 수 있는 EIP-712 서명 문서
   */
  @Post('intents')
  // 만들어지는 리소스가 없다 — DB 에 아무것도 쓰지 않는다. api_convention §2 의
  // *"200 = 조회 성공"* 에 해당한다.
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: '인출 서명 재료 발급',
    description:
      '지갑이 서명할 EIP-712 `Withdraw` 문서를 통째로 만들어 돌려준다. **프론트가 채워 넣을 값이 없다** — ' +
      '받은 응답을 그대로 `eth_signTypedData_v4` 에 넘기고, 나온 서명을 `POST /point-transactions/withdrawals` 로 보내면 된다.\n\n' +
      '**왜 서버가 만드나.** 서명 대상에는 마켓 컨트랙트 주소와 논스가 들어가는데 프론트는 둘 다 알 수 없다. ' +
      '틀린 값으로도 **서명은 정상적으로 만들어지고**, 실패는 온체인 거절로만 드러난다.\n\n' +
      '**이 호출은 아무것도 확정하지 않는다.** DB 에 저장되는 것이 없고 **잔액도 그대로다** — ' +
      '예약은 접수 시점에 걸린다. 여기서 도는 잔액 검사는 헛서명을 막는 빠른 실패일 뿐이다.\n\n' +
      '**논스는 인출마다 새로 받아야 한다.** 수령과 달리 재사용을 막는 장치가 논스 하나뿐이라, ' +
      '같은 값을 다시 쓰면 체인이 `NonceAlreadyUsed` 로 되돌린다.',
  })
  @ApiEnvelope(CreateWithdrawalIntentResponseDto, {
    description: '발급 성공. 아무것도 저장되지 않았고 잔액도 그대로다',
  })
  @ApiErrorEnvelope(
    400,
    '`amount` 가 앞자리 0 없는 양의 정수 문자열이 아니다(VALIDATION_FAILED)',
  )
  @ApiErrorEnvelope(401, '토큰이 없거나 만료됐다')
  @ApiErrorEnvelope(
    422,
    '포인트가 모자라거나(WITHDRAW_INSUFFICIENT_BALANCE) 금액이 처리 범위를 넘었다' +
      '(WITHDRAW_AMOUNT_INVALID)',
  )
  createIntent(
    @CurrentUser() user: AuthenticatedUser,
    @Body() request: CreateWithdrawalIntentRequestDto,
  ): Promise<CreateWithdrawalIntentResponseDto> {
    return this.withdrawalsService.createIntent(user, request);
  }

  /**
   * 서명된 인출을 접수하고 체인으로 개별 전송한다.
   *
   * @param user 인출하는 사용자
   * @param request 서명 재료 발급 응답을 그대로 실은 접수 요청
   * @returns 접수된 인출 원장 줄과 전송 결과
   */
  @Post()
  @ApiOperation({
    summary: '인출 접수',
    description:
      '서명을 검증하고, **인출액을 즉시 예약한 뒤**, 배치를 거치지 않고 그 자리에서 온체인 ' +
      '`withdrawFor` 를 개별 전송한다.\n\n' +
      '`amount` · `nonce` · `deadline` 은 `POST /point-transactions/withdrawals/intents` 가 준 값을 ' +
      '**그대로** 보내야 한다 — 셋 다 서명 대상이라 한 글자만 달라도 서명이 깨진다.\n\n' +
      '**왜 즉시 예약하나.** 소각 확정까지 미루면 그 사이에 같은 포인트로 베팅이 접수되어 ' +
      '체인 잔액과 표시 잔액이 갈라진다.\n\n' +
      '⚠️ **예약은 차감이 아니다.** `hardBalance` 는 그대로이고 `hardReserved` 가 늘어 ' +
      '**가용 인출액만 준다.** 실제 차감은 인덱서가 온체인 소각(`Withdrawn`)을 확인한 뒤다.\n\n' +
      '**인출 완료를 뜻하지 않는다.** 응답 시점에 채굴은 끝나지 않았다. 원장 줄이 `COMPLETED` 로 ' +
      '바뀌는 것은 인덱서가 온체인 `Withdrawn` 로그를 받은 뒤다.\n\n' +
      '**화면이 할 일**: 응답의 `id` 로 `GET /api/v1/users/{userId}/withdrawals/{id}` 를 3초 간격으로 물어 ' +
      '`COMPLETED` 로 바뀌기를 기다리고(60초 상한), 바뀌면 폴링을 멈추고 `GET /api/v1/users/{userId}` 로 ' +
      '잔액을 다시 읽는다. **상한에 닿아도 실패로 단정하지 않는다** — "처리 지연" 으로 안내한다.',
  })
  @ApiEnvelope(CreateWithdrawalResponseDto, {
    status: 201,
    description:
      '접수 완료. **인출액은 이미 예약으로 잠겼고**, 소각 성사는 이 응답이 보장하지 않는다 — 확정은 온체인 로그가 정한다',
  })
  @ApiErrorEnvelope(
    400,
    '입력 형식이 틀렸거나 `deadline` 이 이미 지났다(VALIDATION_FAILED). ' +
      '또는 서명자가 바인딩 지갑과 다르다(SIGNATURE_INVALID) — ' +
      '**`intents` 가 준 `amount`·`nonce`·`deadline` 중 하나라도 고쳐 보냈을 때 여기에 걸린다**',
  )
  @ApiErrorEnvelope(401, '토큰이 없거나 만료됐다')
  @ApiErrorEnvelope(
    409,
    '체인이 인출을 거절했다(WITHDRAW_CHAIN_REJECTED) — 같은 논스를 다시 썼거나 온체인 잔액과 ' +
      '표시 잔액이 잠깐 어긋난 경우다. **예약은 이미 풀렸다**',
  )
  @ApiErrorEnvelope(
    422,
    '포인트가 모자라거나(WITHDRAW_INSUFFICIENT_BALANCE) 금액이 처리 범위를 넘었다' +
      '(WITHDRAW_AMOUNT_INVALID). **예약도 원장 줄도 남지 않는다**',
  )
  @ApiErrorEnvelope(
    502,
    '체인에 요청을 보내지 못했다(CHAIN_SEND_FAILED) — RPC 장애이거나 릴레이어 지갑의 가스가 말랐다. ' +
      '⚠️ **가스 부족이면 예약이 풀리지만, RPC 장애처럼 전송 성패를 알 수 없는 경우에는 ' +
      '예약이 유지된 채 `REQUESTED` 로 남는다** — 실제로 소각됐을 때 예약을 풀면 체인에 없는 ' +
      '포인트를 다시 쓸 수 있게 되기 때문이다',
  )
  createWithdrawal(
    @CurrentUser() user: AuthenticatedUser,
    @Body() request: CreateWithdrawalRequestDto,
  ): Promise<CreateWithdrawalResponseDto> {
    return this.withdrawalsService.createWithdrawal(user, request);
  }
}
