/**
 * @file 베팅 접수 컨트롤러
 * @description 서명할 문서를 발급하는 엔드포인트와, 서명된 베팅을 접수하는 엔드포인트를 노출한다.
 */

import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedUser } from '../../common/auth/authenticated-user';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { ApiEnvelope, ApiErrorEnvelope } from '../../common/swagger/envelope';
import { BetsService } from './bets.service';
import { CreateBetIntentRequestDto } from './dto/create-bet-intent.request.dto';
import { CreateBetIntentResponseDto } from './dto/create-bet-intent.response.dto';
import { CreateBetRequestDto } from './dto/create-bet.request.dto';
import { CreateBetResponseDto } from './dto/create-bet.response.dto';
import { PayoutQuoteQueryDto } from './dto/payout-quote.query.dto';
import { PayoutQuoteDto } from './dto/payout-quote.response.dto';

/**
 * 베팅 접수 컨트롤러.
 *
 * `@Public()` 을 붙이지 않는 것이 곧 인증 요구다 — 전역 가드가 모든 라우트 앞에 서 있다
 * (S15P21A503-171). *"로그인한 사용자만 베팅할 수 있다"* 가 검사가 아니라 구조로 지켜진다.
 *
 * **두 엔드포인트 어디에도 지갑 주소를 받지 않는다.** 대상은 토큰 주인의 바인딩 지갑뿐이라,
 * 주소를 받았다면 매번 필요했을 소유권 검사가 아예 없어진다(충전 API 와 같은 판단).
 */
@ApiTags('bets')
// 전역 프리픽스와 합쳐져 `/api/v1/bets` 가 된다.
@Controller('bets')
@ApiBearerAuth()
export class BetsController {
  constructor(private readonly betsService: BetsService) {}

  /**
   * 입력한 금액을 걸었을 때의 예상 수령액을 낸다.
   *
   * 라우트 순서상 `@Post` 들과 겹치지 않지만, 읽는 순서를 사용자 흐름(견적 → 발급 → 접수)에
   * 맞춰 맨 앞에 둔다.
   *
   * @param query 대상 이벤트·선택지·금액
   * @returns 원금을 포함한 예상 수령액과 그때의 배당률
   */
  @Get('quotes')
  @ApiOperation({
    summary: '예상 수령액 견적',
    description:
      '**입력 금액을 풀에 더한 가정**으로 적중 시 받을 금액을 계산한다. 금액이 바뀔 때마다 ' +
      '부르는 용도라 응답이 가볍다.\n\n' +
      '⚠️ **상세 조회의 `oddsBp` 로는 이 값을 만들 수 없다.** 그 값은 요청자의 베팅이 반영되기 ' +
      '전 배당률이라, 곱하면 항상 실제보다 후한 숫자가 나온다.\n\n' +
      '```\n' +
      '현재 풀 30000 (선택지0 = 20000), oddsBp = 14250\n' +
      '5000 × 14250 / 10000 = 7125   ← 상세 조회로 계산한 값\n' +
      '실제(5000 반영)              = 6650   ← 이 API 가 주는 값\n' +
      '```\n\n' +
      '**확정값이 아니다.** 뒤에 들어오는 남의 베팅이 풀을 바꾸므로 실제 지급액은 마감 시점 ' +
      '풀로 정해진다. `oddsBlockNumber` 가 이 견적이 언제의 판인지를 가리킨다.\n\n' +
      '**잔액과 중복 참여는 보지 않는다** — 걸 수 있는지가 아니라 걸면 얼마인지를 답한다. ' +
      '그 두 가지는 서명 재료 발급(`POST /bets/intents`)이 판정한다.',
  })
  @ApiEnvelope(PayoutQuoteDto, {
    description:
      '계산 성공. **`available=false` 면 금액 필드가 모두 `null` 이다** — ' +
      '체인을 읽지 못했거나 온체인 경기가 아니다',
  })
  @ApiErrorEnvelope(
    400,
    '`eventId`·`amount` 가 앞자리 0 없는 양의 정수 문자열이 아니거나, ' +
      '`optionIndex` 가 0 이상의 정수가 아니거나, 존재하지 않는 선택지다(VALIDATION_FAILED)',
  )
  @ApiErrorEnvelope(401, '토큰이 없거나 만료됐다')
  @ApiErrorEnvelope(404, '그런 경기가 없다(NOT_FOUND)')
  @ApiErrorEnvelope(
    409,
    '베팅을 받지 않는 경기다(BET_EVENT_CLOSED) — 마감됐거나 `OPEN` 이 아니다. ' +
      '**견적도 내지 않는다** — 걸 수 없는 판의 숫자를 보여줄 이유가 없다',
  )
  @ApiErrorEnvelope(
    422,
    '금액이 경기의 `minBet`~`maxBet` 밖이다(BET_AMOUNT_OUT_OF_RANGE). ' +
      '접수 API 와 같은 판정이라 **여기서 통과한 금액은 접수에서도 통과한다**',
  )
  getPayoutQuote(@Query() query: PayoutQuoteQueryDto): Promise<PayoutQuoteDto> {
    return this.betsService.getPayoutQuote(query);
  }

  /**
   * 서명할 문서를 발급한다.
   *
   * @param user 베팅하는 사용자
   * @param request 대상 이벤트·선택지·금액
   * @returns 지갑에 그대로 넘길 수 있는 EIP-712 서명 문서
   */
  @Post('intents')
  // 만들어지는 리소스가 없다 — DB 에 아무것도 쓰지 않는다. api_convention §2 의
  // *"200 = 조회 성공"* 에 해당한다. Nest 의 POST 기본값(201)을 그대로 두면
  // "무언가 생겼다"는 잘못된 신호를 준다.
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: '베팅 서명 재료 발급',
    description:
      '지갑이 서명할 EIP-712 문서를 통째로 만들어 돌려준다. **프론트가 채워 넣을 값이 없다** — ' +
      '받은 응답을 그대로 `eth_signTypedData_v4` 에 넘기고, 나온 서명을 `POST /bets` 로 보내면 된다.\n\n' +
      '**왜 서버가 만드나.** 서명 대상에는 온체인 이벤트 번호와 마켓 컨트랙트 주소가 들어가는데 ' +
      '프론트는 둘 다 알 수 없다(목록 API 는 DB 기본키만 준다). 틀린 값으로도 **서명은 정상적으로 ' +
      '만들어지고**, 실패는 수십 초 뒤 온체인 거절로만 드러난다.\n\n' +
      '**이 호출은 아무것도 확정하지 않는다.** DB 에 저장되는 것이 없고, 받아 두고 서명하지 않아도 ' +
      '남는 것이 없다. 논스는 접수 시점에 처음 기록된다. 여기서 도는 검사는 헛서명을 막기 위한 ' +
      '것이고, 진짜 판정은 접수와 체인이 한다.',
  })
  @ApiEnvelope(CreateBetIntentResponseDto, {
    description: '발급 성공. 아무것도 저장되지 않았다',
  })
  @ApiErrorEnvelope(
    400,
    '`eventId`·`amount` 가 앞자리 0 없는 양의 정수 문자열이 아니거나, ' +
      '`optionIndex` 가 0 이상의 정수가 아니거나, 존재하지 않는 선택지다(VALIDATION_FAILED)',
  )
  @ApiErrorEnvelope(401, '토큰이 없거나 만료됐다')
  @ApiErrorEnvelope(404, '그런 경기가 없다(NOT_FOUND)')
  @ApiErrorEnvelope(
    409,
    '베팅을 받지 않는 경기다(BET_EVENT_CLOSED) — 마감됐거나 `OPEN` 이 아니다. ' +
      '또는 **이미 그 경기에 참여했다**(BET_ALREADY_PLACED)',
  )
  @ApiErrorEnvelope(
    422,
    '금액이 경기의 `minBet`~`maxBet` 밖이거나(BET_AMOUNT_OUT_OF_RANGE) ' +
      '포인트가 모자라다(BET_INSUFFICIENT_BALANCE)',
  )
  createIntent(
    @CurrentUser() user: AuthenticatedUser,
    @Body() request: CreateBetIntentRequestDto,
  ): Promise<CreateBetIntentResponseDto> {
    return this.betsService.createIntent(user, request);
  }

  /**
   * 서명된 베팅을 접수하고 포인트를 **예약**한다.
   *
   * @param user 베팅하는 사용자
   * @param request 서명 재료 발급 응답을 그대로 실은 접수 요청
   * @returns 접수된 베팅과 예약 반영 직후의 가용 베팅액
   */
  @Post()
  @ApiOperation({
    summary: '베팅 접수',
    description:
      '서명을 저장하고 대기열에 넣으면서 **포인트를 예약한다.** 총액은 그대로이고 그만큼이 ' +
      '잠겨 가용액만 준다 — **실제 차감은 배치가 체인에 오르고 인덱서가 확정을 본 뒤**다.\n\n' +
      '응답의 잔액은 **가용 베팅액**이고 접수 시점 값이다. 이 베팅이 거절·만료되면 예약이 ' +
      '풀려 다시 는다.\n\n' +
      '`nonce` 와 `deadline` 은 `POST /bets/intents` 가 준 값을 **그대로** 보내야 한다 — ' +
      '서명 대상에 들어간 값이라 한 글자만 달라도 서명이 깨진다.\n\n' +
      '**체결을 보장하지 않는다.** `status` 는 항상 `QUEUED` 이고, 확정·거절은 배치가 체인에 오른 뒤 ' +
      '인덱서가 로그를 보고 바꾼다. 결말은 내 베팅 조회로 확인한다.\n\n' +
      '**한 경기에 한 번만 참여할 수 있다.** 거절된 뒤에도 같은 경기에는 다시 걸 수 없다 — ' +
      '온체인 규칙보다 엄격하며, 재참여 허용은 후속 과제다.',
  })
  @ApiEnvelope(CreateBetResponseDto, {
    status: 201,
    description:
      '접수 완료. 예약이 확정됐다. **체결 여부는 이 응답이 보장하지 않는다**',
  })
  @ApiErrorEnvelope(
    400,
    '입력 형식이 틀렸거나 존재하지 않는 선택지이거나 `deadline` 이 임박·초과다(VALIDATION_FAILED). ' +
      '또는 서명자가 바인딩 지갑과 다르다(SIGNATURE_INVALID) — ' +
      '**`intents` 가 준 값을 고쳐 보냈을 때 여기에 걸린다**',
  )
  @ApiErrorEnvelope(401, '토큰이 없거나 만료됐다')
  @ApiErrorEnvelope(404, '그런 경기가 없다(NOT_FOUND)')
  @ApiErrorEnvelope(
    409,
    '마감된 경기다(BET_EVENT_CLOSED) · 이미 참여했다(BET_ALREADY_PLACED) · ' +
      '이미 쓴 논스다(BET_NONCE_DUPLICATED, 서명 재료부터 다시 받아야 한다). ' +
      '**어느 쪽이든 예약도 차감도 일어나지 않는다**',
  )
  @ApiErrorEnvelope(
    422,
    '금액이 범위 밖이거나(BET_AMOUNT_OUT_OF_RANGE) 포인트가 모자라다(BET_INSUFFICIENT_BALANCE). ' +
      '**동시 요청 중 뒤늦은 쪽이 여기에 걸린다** — 예약이 조건부 갱신이라 이중 통과가 없다',
  )
  createBet(
    @CurrentUser() user: AuthenticatedUser,
    @Body() request: CreateBetRequestDto,
  ): Promise<CreateBetResponseDto> {
    return this.betsService.createBet(user, request);
  }
}
