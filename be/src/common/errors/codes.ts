/**
 * 에러 코드 카탈로그.
 *
 * **화면 분기는 HTTP 상태가 아니라 이 코드로 한다.** 상태 코드 400 하나가 수십 가지
 * 사유를 뭉뚱그리므로, 상태에서 사유를 역산할 수 없다 (S15P21A503-230).
 *
 * `envelope.ts` 의 `ApiErrorBody` 가 여기 값들로 Swagger `enum` 을 만든다.
 * **그래서 아무도 던지지 않는 코드를 미리 넣지 않는다** — 문서가 "이 API 는 이 코드를
 * 낼 수 있다" 고 말하게 되고, `ApiErrorBody` 는 전 엔드포인트가 공유하므로 `/health`
 * 에러 문서에까지 뜬다. 프론트가 오지 않을 코드에 분기를 만들 수 있다.
 *
 * ## 도메인 코드를 더할 때
 *
 * **그 코드를 실제로 던지는 티켓이** 아래 도메인 구획에 자기 코드를 더한다.
 *
 * ```ts
 * // 예: S15P21A503-169 가 회원가입을 만들 때
 * USER_LOGIN_ID_DUPLICATED: 'USER_LOGIN_ID_DUPLICATED',
 * ```
 *
 * ### 이름 규칙은 정해져 있지 않다 — 다시 만들지 말 것
 *
 * 230 이 여기에 접두사 규약(`USER_`·`BET_`·`WALLET_`)을 적었다가 168 에서 지웠다.
 * **팀 합의를 거친 적이 없는데 규약처럼 보였고**, 프론트가 그보다 먼저 확정해 머지한 이름
 * (`NONCE_EXPIRED` · `SIGNATURE_INVALID`)과 어긋났다. 그대로 뒀으면 다음 담당자가 그것을
 * 팀 규약으로 알고 남의 파트 파일을 고치러 갔을 것이다.
 *
 * 인증 도메인의 이름은 `fe/src/features/auth/model/types.ts` 의 `AUTH_ERROR_CODES` 가
 * 이미 정해 두었다. **거기에 맞춘다.** 다른 도메인은 그 도메인의 첫 티켓이 프론트와
 * 맞춰서 정한다. 규약을 세우고 싶으면 코드보다 팀 합의가 먼저다.
 */
export const ERROR_CODES = {
  // ── 공통 ── 전 트랙이 공유한다. `fe/src/app/types.ts` 의 CommonErrorCode 와 맞춘다
  INVALID_REQUEST: 'INVALID_REQUEST',
  VALIDATION_FAILED: 'VALIDATION_FAILED',
  UNAUTHORIZED: 'UNAUTHORIZED',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  CONFLICT: 'CONFLICT',
  UNPROCESSABLE_ENTITY: 'UNPROCESSABLE_ENTITY',
  TOO_MANY_REQUESTS: 'TOO_MANY_REQUESTS',
  INTERNAL_ERROR: 'INTERNAL_ERROR',

  // ── 인증 도메인 ── 전부 회원가입(S15P21A503-169)이 던진다.
  // 이름은 `fe/src/features/auth/model/types.ts` 의 AUTH_ERROR_CODES 가 원본이다.
  //
  // 중복 셋이 409 인 것은 "요청은 올바른데 지금 상태와 충돌한다" 이기 때문이다.
  // 논스·서명 둘은 400 이다 — 값 자체가 유효하지 않다.
  USER_LOGIN_ID_DUPLICATED: 'USER_LOGIN_ID_DUPLICATED',
  USER_NICKNAME_DUPLICATED: 'USER_NICKNAME_DUPLICATED',
  WALLET_ALREADY_BOUND: 'WALLET_ALREADY_BOUND',
  // 만료뿐 아니라 형식이 깨졌거나 위조된 논스도 이 코드다. 사유를 나눠 알려 주면
  // 어디까지 맞았는지 알려주는 셈이 된다 (wallet-challenge.ts 참고).
  NONCE_EXPIRED: 'NONCE_EXPIRED',
  SIGNATURE_INVALID: 'SIGNATURE_INVALID',
  // 인증 가드(S15P21A503-171)가 던진다. HTTP 상태는 UNAUTHORIZED 와 똑같이 401 이고
  // (api_convention §2 가 "401 = 미인증 / 토큰 만료" 로 묶었다) 구분은 이 코드로 한다.
  //
  // **세션이 끝난 두 경우가 이것이다** — 만료됐거나, 로그아웃으로 무효가 됐거나.
  // 토큰이 아예 없거나 위조된 경우는 UNAUTHORIZED 로 남긴다. 만료는 토큰 안에 평문으로
  // 적혀 있어 알려 줘도 새로 새는 정보가 없지만, 위조는 사유를 나누는 순간
  // "어디까지 맞았는지" 를 알려주는 셈이 된다.
  //
  // 프론트가 먼저 확정한 이름이다 — `fe/src/app/types.ts` 의 AuthErrorCode.
  TOKEN_EXPIRED: 'TOKEN_EXPIRED',

  // ── 베팅 이벤트 도메인 ── 관리자 이벤트 생성(S15P21A503-177)이 던진다.
  //
  // 이 도메인의 첫 티켓이라 이름을 여기서 정한다. 프론트에는 아직 대응 상수가 없고
  // (`fe/src/app/types.ts` 는 공통·인증만 정의한다), 생성 화면은 `message` 를 그대로
  // 띄우므로 **프론트 변경 없이 붙는다.** 화면이 코드로 분기하게 되면 그때 맞춘다.
  //
  // 같은 메타로 두 번 만들려 한 경우다. 해시가 제목+설명+라벨+startsAt 를 덮으므로
  // "완전히 같은 이벤트" 라는 뜻이고, 409 는 "요청은 올바른데 지금 상태와 충돌한다" 다.
  EVENT_METADATA_DUPLICATED: 'EVENT_METADATA_DUPLICATED',
  // 체인이 트랜잭션을 거절했다(revert). 우리 검증이 놓친 입력 오류가 대부분이라
  // **4xx 다** — 5xx 로 두면 예외 필터가 message 를 지워서(내부 정보 보호) 관리자가
  // 사유를 못 본다. 완료 기준의 "입력 검증 실패를 관리자 화면에서 확인할 수 있다" 가
  // 여기에 걸린다.
  EVENT_CHAIN_REJECTED: 'EVENT_CHAIN_REJECTED',
  // 거절이 아니라 보내지 못한 경우 — 노드 불통·가스 부족·논스 충돌. 서버 사정이므로 5xx.
  //
  // **도메인 접두사가 없는 것이 의도다.** 충전(S15P21A503-174)도 같은 코드를 쓴다 —
  // "체인에 못 보냈다" 는 도메인과 무관한 사실이고, 도메인마다 코드를 만들면 프론트가
  // 같은 뜻의 코드 여러 개에 같은 분기를 반복하게 된다.
  CHAIN_SEND_FAILED: 'CHAIN_SEND_FAILED',

  // ── 포인트 충전 도메인 ── 충전 API(S15P21A503-174)가 던진다.
  //
  // 이 도메인의 첫 티켓이라 이름을 여기서 정한다. 프론트에는 아직 대응 상수가 없고
  // 충전 화면(S15P21A503-287)이 착수 전이라, 이름이 갈릴 여지가 있으면 그쪽과 맞춘다.
  //
  // 같은 결제 요청 식별자로 두 번 왔다. **완료 기준 "동일 결제 요청이 두 번 처리되지
  // 않는다" 를 지키는 지점**이고, 판정은 애플리케이션이 아니라 `point_transactions`
  // 의 `paymentId` UNIQUE 가 한다. 409 는 "요청은 올바른데 지금 상태와 충돌한다" 다.
  CHARGE_PAYMENT_DUPLICATED: 'CHARGE_PAYMENT_DUPLICATED',
  // 체인이 민팅을 거절했다(revert · 가스비 부족). 이벤트 생성의 EVENT_CHAIN_REJECTED 와
  // 같은 성질이라 마찬가지로 4xx 다 — 5xx 면 예외 필터가 message 를 지워서(내부 정보
  // 보호) 사용자가 사유를 못 본다.
  //
  // 이 경우 원장 줄은 FAILED 로 남는다. ethers 가 브로드캐스트 **전에** 던지므로
  // 체인에 아무것도 나가지 않은 것이 확실하기 때문이다(point-transactions.service.ts).
  CHARGE_CHAIN_REJECTED: 'CHARGE_CHAIN_REJECTED',
} as const;

export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];
