import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedUser } from '../../common/auth/authenticated-user';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { ApiEnvelope, ApiErrorEnvelope } from '../../common/swagger/envelope';
import { ChargeDetailResponseDto } from './dto/charge-detail.response.dto';
import { ChargeIdParamDto } from './dto/charge-id.param.dto';
import { CreateChargeRequestDto } from './dto/create-charge.request.dto';
import { CreateChargeResponseDto } from './dto/create-charge.response.dto';
import { PointTransactionsService } from './point-transactions.service';

@ApiTags('point-transactions')
// 전역 프리픽스와 합쳐져 `/api/v1/point-transactions` 가 된다.
// 행위를 하위 리소스로 명사화하는 것은 API 컨벤션 §1 이 정했고(`/charges`, 동사 URL 금지),
// 프론트도 이 경로를 전제로 만들고 있다(S15P21A503-287).
//
// 인출(`POST /point-transactions/withdrawals`, S15P21A503-198)이 이 컨트롤러에 얹힌다.
@Controller('point-transactions')
export class PointTransactionsController {
  constructor(
    private readonly pointTransactionsService: PointTransactionsService,
  ) {}

  /**
   * 포인트 충전 (Slice 1.0.1 ~ 1.0.4).
   *
   * 결제 결과를 원장에 남기고, 성공이면 **Soft 를 선지급한 뒤 즉시 응답한다**
   * (S15P21A503-356). 민팅 전송은 응답 뒤에 시작하고, Soft → Hard 전환은 최종 확정
   * 판정을 통과한 시점이다(S15P21A503-358).
   *
   * ## `@Public()` 을 붙이지 않는 것이 인증이다
   *
   * 전역 가드(`JwtAuthGuard`)가 모든 라우트 앞에 서 있어서, 아무것도 안 하면 인증이
   * 걸린다(S15P21A503-171). 슬라이스 1.0.1 의 *"로그인한 사용자만 충전할 수 있다"* 가
   * 검사가 아니라 구조로 지켜진다.
   *
   * ## 남의 지갑으로 민팅할 수 없다
   *
   * 요청 본문에 지갑 주소가 없다. 대상은 `@CurrentUser()` 가 준 토큰 주인의 바인딩
   * 지갑뿐이라, 주소를 받았다면 매번 필요했을 소유권 검사가 아예 없어진다.
   */
  @Post('charges')
  @ApiBearerAuth()
  @ApiOperation({
    summary: '포인트 충전',
    description:
      '모킹 결제 결과를 원장에 기록하고, 성공이면 **그 자리에서 포인트를 선지급**한 뒤 ' +
      '바인딩 지갑으로 민팅을 요청한다(S15P21A503-356).\n\n' +
      '🔴 **체인 응답을 기다리지 않는다.** 민팅 전송은 응답 뒤에 시작하므로 ' +
      '`chainId`·`txHash` 는 **항상 `null`** 이다. 전송·확정 결과는 ' +
      '`GET /api/v1/point-transactions/charges/{id}` 로 읽는다.\n\n' +
      '**거절도 201 이다** — 요청은 정상 처리됐고 원장 줄이 만들어지며, 성공/거절은 ' +
      '`status` 로 구분한다.\n\n' +
      '**응답에 잔액이 없다.** 선지급된 잔액은 `GET /api/v1/users/{userId}/balance` 가 정본이다 — ' +
      '두 곳이 잔액을 말하면 갈라진다. 늘어난 것은 **Soft** 이고 베팅 접수·예약에만 쓸 수 ' +
      '있다(인출은 민팅 확정 뒤).',
  })
  @ApiEnvelope(CreateChargeResponseDto, {
    status: 201,
    description:
      '기록 완료. `status` 가 `PAID` 면 선지급됐고 민팅 전송이 시작된 것이다. ' +
      '`FAILED` 면 결제가 거절됐거나 **한도를 초과**한 것이고, 그때 `failReason` 이 ' +
      '`REFUND_REQUIRED:` 로 시작한다 — 결제는 승인됐는데 포인트를 주지 못한 경우다. ' +
      '한도는 셋이다 — Soft 총액 · 미확정 건수 · **일일 충전 총액**(KST 달력일, 매일 00:00 리셋). ' +
      '앞의 둘은 민팅이 확정되면 풀리지만 **일일 한도는 자정까지 유지된다.** ' +
      '**체결 여부는 이 응답이 보장하지 않는다**',
  })
  @ApiErrorEnvelope(
    400,
    '입력값이 올바르지 않다(VALIDATION_FAILED). 금액이 양의 정수 문자열이 아니거나, ' +
      '`paymentResult` 가 `SUCCESS`·`REJECTED` 가 아니거나, 정의되지 않은 파라미터를 보낸 경우다',
  )
  @ApiErrorEnvelope(401, '토큰이 없거나 만료됐다')
  @ApiErrorEnvelope(
    409,
    '같은 `paymentId` 로 이미 처리된 결제다(CHARGE_PAYMENT_DUPLICATED). ' +
      '**앞선 요청의 결과가 그대로 유지되며 포인트가 두 번 지급되지 않는다**',
  )
  createCharge(
    @CurrentUser() user: AuthenticatedUser,
    @Body() request: CreateChargeRequestDto,
  ): Promise<CreateChargeResponseDto> {
    return this.pointTransactionsService.createCharge(user, request);
  }

  /**
   * 충전 건 단건 조회 (S15P21A503-277).
   *
   * `POST charges` 가 돌려준 `id` 로 그 줄의 현재 상태를 다시 읽는다. **충전 신청과 민팅
   * 확정 사이를 화면이 알아내는 유일한 수단이다.**
   *
   * 목록이 아니라 단건인 이유: 미확정 목록에는 `COMPLETED` 도 `FAILED` 도 들어가지 않아
   * **완료와 실패가 똑같이 "사라짐" 으로 보인다.** 그러면 민팅이 실패한 결제에도 완료
   * 화면이 뜬다.
   */
  @Get('charges/:id')
  @ApiBearerAuth()
  @ApiOperation({
    summary: '충전 건 조회',
    description:
      '충전 원장 줄 하나의 현재 상태를 돌려준다. **`POST charges` 이후 확정 여부를 확인하는 경로다.** ' +
      '`PAID` 는 처리 중, `COMPLETED` 는 민팅 확정(이때 `GET /api/v1/users/{userId}` 로 잔액을 다시 읽는다), ' +
      '`FAILED` 는 실패다. **응답에 잔액이 없다** — 잔액의 정본은 `GET /api/v1/users/{userId}` 다.\n\n' +
      '**폴링 안내.** 확정 반영은 인덱서 주기(`INDEXER_POLL_MS`, 기본 3000ms)에 묶여 있어 ' +
      '그보다 빨리 물어봐도 더 일찍 알 수 없다 — **2~3초 간격을 권한다.** 민팅 전송이 실제로 ' +
      '나가지 않은 경우 `PAID` 가 풀리지 않으므로 **호출 상한을 두어야 한다.** 상한에 닿아도 ' +
      '실패로 단정하지 말고 "처리 지연" 으로 표시한다 — 복구 루틴이 나중에 살려낼 수 있는 건이다.',
  })
  @ApiEnvelope(ChargeDetailResponseDto, {
    description: '조회 성공. `status` 는 원장 저장값 그대로다',
  })
  @ApiErrorEnvelope(
    400,
    '`id` 가 앞자리 0 없는 양의 정수가 아니다(VALIDATION_FAILED)',
  )
  @ApiErrorEnvelope(401, '토큰이 없거나 만료됐다')
  @ApiErrorEnvelope(
    404,
    '그런 충전 건이 없다(NOT_FOUND). **남의 건을 요청한 경우도 같은 404 다** — ' +
      '403 으로 구분하면 남의 결제가 존재한다는 사실이 새어 나간다',
  )
  getCharge(
    @CurrentUser() user: AuthenticatedUser,
    @Param() params: ChargeIdParamDto,
  ): Promise<ChargeDetailResponseDto> {
    return this.pointTransactionsService.getCharge(user, BigInt(params.id));
  }
}
