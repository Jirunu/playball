# modules

비즈니스 도메인 기능 슬라이스 모듈입니다.

각 모듈은 독립적인 도메인 책임을 가지며, HTTP 컨트롤러, 비즈니스 서비스, DTO, 가드로 구성됩니다.
내부 데이터 흐름은 **Controller → Service → Prisma / Clients** 단방향으로만 흐릅니다.

---

## 구현된 모듈 목록

### 1. `auth` (인증 및 계정 관리)
- **책임**: 회원가입, 로그인/로그아웃, 지갑 소유권 증명, **Bearer 액세스 토큰** 발급 및 인가 가드 제공.
- **주요 엔드포인트** (`/api/v1/auth`):
  - `GET /availability`: 아이디·닉네임 사용 가능 여부 확인
  - `POST /wallet-nonce`: 지갑 소유권 챌린지 발급 (**200** — 저장소 없는 stateless 논스)
  - `POST /sign-up`: 회원가입 (비밀번호 scrypt 해싱). 이용약관·개인정보 수집이용 **동의가 필수**이고
    `user_consents` 에 사용자와 같은 트랜잭션으로 기록된다 (S15P21A503-722)
  - `POST /log-in`: 로그인 (**200**). 응답의 `accessToken` 을 이후 요청에 쓴다
  - `POST /log-out`: 로그아웃 (**200**, 인증 필요)
  - `GET /session`: 세션 조회 (인증 필요)
- 🔴 **토큰은 쿠키가 아니라 `Authorization: Bearer <accessToken>` 헤더다.** 브라우저가
  자동으로 붙여 주지 않으므로 **클라이언트가 직접 실어야 한다.** `auth/` 와 `common/guards/`
  어디에도 쿠키를 다루는 코드가 없다.
- **가드 동작**: `JwtAuthGuard` 가 `APP_GUARD` 로 **전역 적용**된다. 그래서 기본값이
  *"인증 필요"* 이고, 열어 두려면 `@Public()` 을 붙인다 — 위 목록에서 `availability` ·
  `wallet-nonce` · `sign-up` · `log-in` 넷이 그렇다. **빠뜨리면 닫히는 쪽으로 실패한다.**
- 🔴 **로그아웃은 토큰을 지우지 않는다.** 서버가 `users.tokenVersion` 을 1 올려 **이전에
  발급된 토큰을 전부 무효화**한다(`auth.service.ts` 의 `logOut`). 클라이언트가 들고 있는
  문자열 자체는 그대로이므로 **클라이언트도 버려야 한다.**

### 2. `betting-events` (예측 이벤트 관리)
- **책임**: 예측 경기 이벤트의 공개 조회 및 관리자 오프체인 이벤트 생성/결과 확정·취소 체인 제출.
- **주요 엔드포인트**:
  - `GET /api/v1/betting-events`: 공개 이벤트 목록 조회 (상태 필터링, 정렬, 페이징)
  - `GET /api/v1/betting-events/:id`: 이벤트 상세 조회 (선택지별 누적 금액, 실시간 배당률 프로젝션). 풀은 확정(`CONFIRMED`) 베팅만 세어 온체인 풀과 일치하며, 배당률은 기준점 정수 문자열(`10000` = 1.00배)이고 **산정할 수 없을 때는 센티널 `"0"`** 이다
  - `POST /api/v1/admin/betting-events`: 관리자 신규 예측 이벤트 생성 (메타데이터 해시 검증 및 `admin-tx` 체인 전송). **202** — 응답에 이벤트 번호가 없다
  - `GET /api/v1/admin/betting-events/pending`: 온체인 트랜잭션 제출 후 인덱서 수신 대기 중인 PENDING 이벤트 목록 조회
  - `POST /api/v1/admin/betting-events/:id/settlement`: 관리자 결과 확정 요청. **202** — 접수증만 돌려주고 `SETTLED` 전이·배당 산출은 인덱서가 한다. 마감 판정은 **온체인 마감(`closesAt`)** 기준이라 화면 마감과 다르다
  - `POST /api/v1/admin/betting-events/:id/cancellation`: 관리자 경기 취소 요청. **202** — 마감 전에도 취소된다. 확정된 베팅의 원금 환불은 수령 경로(`claims` 모듈)가 `Refunded` 로 처리한다

> **왜 생성·확정·취소만 202 인가**: 세 API 다 응답 시점에 클라이언트가 가리킬 리소스가 없다 —
> 돌려줄 수 있는 것이 `txHash` 뿐이고 체인이 되돌릴 수도 있다. 충전·베팅·래플 생성은 `id` 를
> 돌려주는 진짜 생성이라 201 그대로다 (S15P21A503-191).

### 3. `claims` (정산 수령)
- **책임**: 적중 배당·취소 환불의 수령 서명 발급과 온체인 **개별** 전송, 그리고 내 정산·수령 현황 조회.
- **주요 엔드포인트**:
  - `POST /api/v1/claims/intents`: 지갑이 서명할 EIP-712 `Claim` 문서 발급. **DB 에 아무것도 쓰지 않는다** (200). 논스도 남기지 않는다
  - `POST /api/v1/claims`: 서명 검증 후 릴레이어가 `claimFor` 를 **단건** 전송. **202** — 접수증만 돌려준다. **배치를 거치지 않는다**
  - `GET /api/v1/users/:userId/claims`: 체결된 내 베팅 전부를 `claimStatus` 5종과 함께 조회. 화면 진입 시 1회
  - `GET /api/v1/users/:userId/claims/:eventId`: 같은 항목의 단건. **확정 폴링 전용**(3초 간격 / 60초 상한)
- **불변식**: 이 모듈이 DB 에 쓰는 것은 `bets.claimTxHash` **하나뿐**이다. `claimedAt` 과
  `users.hardBalance` 는 인덱서가 온체인 `Claimed` / `Refunded` 로그를 보고 쓴다(불변식 2).
  상금은 체인에서 지갑으로 실제 들어온 토큰이라 Soft 를 거치지 않는다(S15P21A503-355).
  `claimTxHash` 가 예외인 것은 **체인이 준 값이 아니라 우리가 보낸 값**이기 때문이고,
  `pending_event_metadata.txHash`(S15P21A503-271)와 같은 판단이다.
- **모듈 경계**: `bets` 와 나누어 둔 이유는 `bets.module.ts` 가 *"체인 포트 모듈을 import 하지
  않는다"* 를 불변식으로 갖고 있기 때문이다. 수령은 접수한 자리에서 직접 전송하므로
  `RelayerTxModule` 이 필요한데, Nest 의 DI 는 모듈 단위 스코프라 그것을 `bets` 에 넣으면
  `BetsService` 도 릴레이어를 주입받을 수 있게 되어 그 경계가 무너진다.

### 4. `users` (사용자 프로필)
- **책임**: 로그인한 사용자의 상세 프로필 및 포인트 잔액·마일리지 적립 내역 조회.
- **주요 엔드포인트**:
  - `GET /api/v1/users/:userId`: 사용자 프로필과 지갑 주소
  - `GET /api/v1/users/:userId/balance`: 포인트 잔액
  - `GET /api/v1/users/:userId/mileage-grants`: 마일리지 적립 내역
- 🔴 **`/me` 가 아니라 `:userId` 다** (S15P21A503-409). 남의 id 를 넣으면 `SelfOnlyGuard`
  (`app.module.ts` 의 `APP_GUARD`)가 막는다 — **경로가 열려 있는 것이 아니라 가드가 잠근다.**

### 5. `chatbot` (경기 상세 밖 고정 질문)
- **책임**: 경기 상세가 아닌 화면의 챗봇이 받을 고정 질문 목록과 그 답변.
- **주요 엔드포인트**:
  - `GET /api/v1/chatbot/questions`: 고정 질문 목록. **라벨만** 주고 배열 순서가 곧 화면 표시 순서다
  - `GET /api/v1/chatbot/questions/:id`: 그 질문의 답변. `{ answer, links[] }` 이고 **문장이 완성된 채로** 나간다. 개인 데이터가 실려 `Cache-Control: private, no-store` 로 응답한다. 🔴 **`links` 는 개수를 가정하면 안 된다** — 열린 경기·응모는 **항목마다 버튼 하나**가 붙어 최대 6개다(S15P21A503-676)
- 🔴 **AI 를 부르지 않는다.** 이름이 챗봇이지만 LLM 이 관여하지 않는다 — 자유 질의응답은
  `betting-events` 의 `POST /betting-events/:id/ai-questions` 이고 **경기 상세에서만** 된다.
  화면별 역할 분리는 [`fe/docs/chatbot-screen-modes.md`](../../../fe/docs/chatbot-screen-modes.md) §2 에 있다.
- 질문은 테이블 없이 소스 상수다(`chatbot.questions.ts`). 목록에 없는 `:id` 는 404 가 아니라
  **400** 이다 — 있다가 없어지는 상태가 존재하지 않아서다.
- 🔴 **다른 모듈의 서비스를 거치지 않고 Prisma 로 직접 읽는다**(`no-cross-module-import`).
  그래서 *"참여 가능"* · *"응모 가능"* 판정이 `betting-events` · `raffle-events` 와 **두 벌로
  존재한다** — 저쪽 기준이 바뀌면 여기는 조용히 갈라진다.

### 6. `comments` (베팅 이벤트 댓글)
- **책임**: 베팅 이벤트 상세의 댓글 조회·작성·본인 삭제. **전부 오프체인**이고 체인 의존이 없다.
- **주요 엔드포인트**:
  - `GET /api/v1/betting-events/:eventId/comments`: 댓글 목록 조회 (**공개**). 한 라우트가 세 모드를 겸하고 **`after`/`before` 의 유무만으로** 갈린다 — 없으면 최초 진입, `after` 면 폴링(지워진 id 를 `deletedIds` 로 함께 준다), `before` 면 이전 댓글 더 보기
  - `POST /api/v1/betting-events/:eventId/comments`: 댓글 작성 (**201**, 로그인 필요). 부적절한 표현은 **400 `COMMENT_PROFANITY_DETECTED`** 이고 저장되지 않는다
  - `DELETE /api/v1/comments/:commentId`: 내 댓글 삭제 (**204**). **소프트 삭제**라 행은 남고 `deletedAt` 만 찍힌다
- 🔴 **`page`/`size` 페이지네이션이 아니다** (`api_convention` §7 예외). 새 댓글이 계속 앞에 꽂히는 목록이라 offset 이 어긋난다 — id 커서를 쓴다.
- 🔴 **목록 컨트롤러가 `betting-events` 가 아니라 이 모듈에 있다.** 거기 두면 `betting-events` 가 이 모듈의 서비스를 import 해야 해서 `no-cross-module-import` 에 걸린다. Nest 의 `@Controller()` 경로는 폴더와 무관하다 — `claims` 가 `users/:userId/claims` 를 갖는 것과 같은 모양이고, 덕분에 **`betting-events` 모듈은 한 줄도 바뀌지 않았다.**
- 🔴 **이 스키마의 첫 소프트 삭제다.** `deletedAt` 을 보는 방식이 조회마다 다르다 — 목록·댓글 수는 `IS NULL` 로 거르고 **폴링의 `deletedIds` 만 거르지 않는다.** 거기서 걸러 버리면 삭제 반영이 **조용히** 멈춘다. 그래서 조회를 `comments.service.ts` 한 곳으로 묶는다.
- **레이트리밋이 조회와 작성으로 갈린다** — 화면이 1초마다 폴링하므로 조회 상한(`THROTTLE_COMMENT_POLL_LIMIT`)이 기본 묶음보다 넉넉하다. 추적 단위가 **IP** 라 같은 회선을 여럿이 쓰면 올려야 한다.

### 7. `bets` (베팅 접수)

- **책임**: 예상 수령액 견적, EIP-712 `PlaceBet` 서명 재료 발급, 서명 검증 후 접수. **전송은 하지 않는다** — 배치로 묶어 보내는 것은 `relayer/` 다.
- **주요 엔드포인트**:
  - `GET /api/v1/bets/quotes`: 예상 수령액 견적. **접수와 같은 판정이라 여기서 통과한 금액은 접수에서도 통과한다.** 참가할 수 없는 판이면 견적도 내지 않는다
  - `POST /api/v1/bets/intents`: 서명 재료 발급. **DB 에 아무것도 쓰지 않는다**
  - `POST /api/v1/bets`: 접수 (**201**). 잔액을 **예약**하고(총액은 그대로) 체인의 결말을 기다린다. 동시 요청 중 뒤늦은 쪽은 409 — 예약이 조건부 갱신이라 이중 통과가 없다
- **모듈 경계**: `bets.module.ts` 는 **체인 포트 모듈을 import 하지 않는다.** 이것이 `claims` 를 따로 둔 이유다(위 3번).

### 8. `point-transactions` (충전 · 인출)

- **책임**: 모킹 PG 충전과 온체인 소각 인출, 그리고 그 원장 조회.
- **주요 엔드포인트**:
  - `POST /api/v1/point-transactions/charges`: 충전 (**201**). **거절도 201 이다** — 원장 줄이 `FAILED` 로 만들어지고 구분은 `status` 가 한다. 같은 `paymentId` 재요청은 409
  - `GET /api/v1/point-transactions/charges/:id`: 충전 건 조회. 확정 폴링용
  - `POST /api/v1/point-transactions/withdrawals/intents`: EIP-712 `Withdraw` 문서 발급. **프론트가 채워 넣을 값이 없다**
  - `POST /api/v1/point-transactions/withdrawals`: 인출 접수. 배치를 거치지 않고 그 자리에서 `withdrawFor` 를 전송한다
  - `GET /api/v1/users/:userId/point-transactions` · `GET /api/v1/users/:userId/withdrawals` · `GET /api/v1/users/:userId/withdrawals/:id`: 원장 조회 3종
- 🔴 **충전은 Soft 선지급이다** (ADR-0009). 결제 검증 직후 선지급한 포인트로는 **베팅만 되고 인출은 안 된다** — 체인에 없는 토큰은 소각할 수 없다.

### 9. `raffle-events` (응모 이벤트 · 추첨)

- **책임**: 마일리지로 참여하는 응모 이벤트의 조회·투입·추첨. **전면 오프체인**이라 체인 지연 구간이 없다.
- **주요 엔드포인트**:
  - `GET /api/v1/raffle-events` · `GET /api/v1/raffle-events/:id`: 목록·상세 (**공개**). 목록 항목과 상세가 **같은 모양**이다. ⚠️ 비로그인은 200 이지만 **토큰을 보낸다면 유효해야 한다**(`@OptionalAuth`)
  - `GET /api/v1/raffle-events/:id/result`: 추첨 결과. 당첨자 명단과 **사후 재현 검증용 감사 로그**(`randomValue`·`formula`·`drawnAt`). 추첨 전이면 409
  - `POST /api/v1/raffle-events/:id/entries`: 응모 투입. **차감과 적립이 한 트랜잭션이라 응답 시점에 이미 확정돼 있다.** 같은 `requestId` 재요청은 이중 차감 없이 앞선 결과를 돌려준다
  - `POST /api/v1/admin/raffle-events` · `POST /api/v1/admin/raffle-events/:id/draw`: 등록·추첨 실행. 체인을 거치지 않으므로 **접수증이 아니라 완성된 이벤트가 즉시 응답에 실린다**
  - `GET /api/v1/users/:userId/entries`: 내 응모 이력. **`isWinner` 는 3값이다** — 추첨 전에는 `false` 가 아니라 `null`
- 🔴 **차감 원장을 두지 않는다** (ADR-0008). `entryPrice` 불변성으로 역산한다.

### 10. `nft` (카드 NFT 발행)

- **책임**: 사진 업로드 → 외부 GPU 생성 → 사용자 결정 → IPFS 핀 + 마일리지 차감 → 서명 접수까지. **체인 전송은 워커가 한다.**
- **주요 엔드포인트** (전부 `/api/v1/users/:userId/nft-mints` 하위):
  - `POST /`: 발행 시작 (**201**). 사진을 GPU 에 넘기고 행을 `GENERATING` 으로 만든다. ⚠️ **응답이 왔다고 이미지가 만들어진 것이 아니다**
  - `GET /status`: 내 발행 현재 상태. **이력이 없어도 200** 이고 그때 `status` 가 `null` 이다 — 상태값이 아니라 행이 없다는 뜻이다
  - `GET /:mintId/generated-image`: 생성 결과를 **data URI** 로. 결정 대기 구간 전용
  - `POST /:mintId/mint`: 🔴 **되돌릴 수 없는 지점.** IPFS 핀과 마일리지 차감이 한 트랜잭션이고, 1인 1회를 강제하는 것은 **DB 의 부분 유니크 인덱스**다 (ADR-0016)
  - `POST /:mintId/signature`: EIP-712 `MintCard` 서명 접수 (**200**). **이 호출이 성공해야 체인 전송이 시작된다**
- 🔴 **결정 시간을 넘기면 생성 결과가 폐기된다**(`EXPIRED`). 배치가 그 판정을 한다.

### 11. `kbo-games` (경기 수집 · 이벤트 자동 생성)

- **책임**: AI 스크래퍼에서 경기 일정·결과를 받아 `kbo_games` 에 쌓고, 경기 시작 전에 베팅 이벤트를 자동으로 연다. **대부분이 워커고, 관리자용 경로 셋만 열려 있다.**
- 수집 결과는 `betting-events` 의 응답에 `game` 으로 실려 나간다.
- **주요 엔드포인트** (S15P21A503-862 · -863)
  - `GET /api/v1/admin/kbo-games`: 그날 경기를 **전부** 돌려주고 경기마다 `creatable` 과 불가 사유(`reason`)를 싣는다. 만들 수 없는 경기를 빼지 않는 것이 요점이다 — 왜 못 만드는지 보이는 것이 이 목록의 목적이다
  - `POST /api/v1/admin/kbo-games/:gameId/betting-event`: 경기를 지목해 베팅 이벤트 생성. **202** — 자동 생성 워커와 같은 절차를 태우되 **생성 리드타임(시작 6시간 전)만 면제**하고, 대신 오늘 경기로 제한한다(`TOO_EARLY`)
  - `POST /api/v1/admin/kbo-games/collections`: 날짜를 지정해 경기 일정을 지금 수집. **200** — 자동 수집 잡과 같은 절차를 태우되 **06시 시각 게이트만 면제**한다. 멱등이고, 줄을 채울 뿐 이벤트를 만들 수 있게 되지는 않는다
- 🔴 **두 경로가 `betting-events` 가 아니라 여기 있는 것은 강제다.** depcruise `no-cross-module-import` 가 두 모듈 사이를 막고, 생성 절차를 쥔 `EventCreationWorker` 가 이 모듈에 있다.
- 🔴 **`POST /api/v1/admin/betting-events`(수동 생성)와 다르다.** 저쪽은 `pending_event_metadata.gameId` 가 비어서 **AI 사전 정보·챗봇·결과 요약이 하나도 안 붙는다.** 이 경로는 그 칸을 채운다 — QA 가 확인해야 하는 것이 정확히 그 기능들이라 이 API 가 생겼다.
- 🔴 **이 워커가 팀명이 시스템에 들어오는 유일한 입구다.** 선택지 라벨이 곧 온체인 메타데이터 해시의 입력이라, 표기가 틀린 채 이벤트가 열리면 **나중에 고칠 수 없다** (ADR-0013).

### 12. `rankings` (순위 집계)

- **책임**: 적중률, 수익률, 순수익, 연속 적중, 구단별 지표 기반 랭킹 생성 및 제공.
- **주요 엔드포인트**:
  - `GET /api/v1/rankings`: 개인 랭킹 (지표 및 기간 필터 포함). 비로그인 허용, 로그인 시 `me` 필드 제공. 60초 캐시.
  - `GET /api/v1/rankings/streaks`: 개인 연속 적중 랭킹 (기간 없음). 비로그인 허용, 로그인 시 `me` 필드 제공. 60초 캐시.
  - `GET /api/v1/rankings/teams`: 구단별 랭킹. 비로그인 허용, 로그인 시 `myTeam` 필드 제공. 60초 캐시.
- 🔴 **DB 집계를 직접 수행한다**. Prisma 의 `groupBy` 가 `JOIN` 이 포함된 복잡한 조건을 처리할 수 없으므로 `$queryRaw` 를 통해 raw SQL 로 집계한다.
- 🔴 **`claims` 와 집계 로직이 갈라진다**. 모듈 간 직접 참조 금지 정책에 의해 `claims` 에서 정의한 적중 통계 산출 로직을 직접 import 하지 못하고, 테스트(`ranking-board.spec.ts`)와 e2e(`rankings.e2e-spec.ts` 의 *"적중률이 내 수령 목록의 값과 같다"*)로 일관성을 검증한다.
- 🔴 **관리자 계정은 집계에서 뺀다.** 운영 계정은 결과를 확정하는 쪽이라 같은 표에 설 대상이 아니고, 시연·점검으로 넣은 베팅이 남의 등수를 밀어낸다. 그래서 관리자 본인이 랭킹을 열면 `me` 가 `null` 이다.
- 🔴 **연속 적중만 집계 창이 전 기간**이다. 시즌으로 자르면 1월 1일 00:00 에 지난해 연승자의 줄이 사라져 **연속은 살아 있는데 표에서 없어진다.** 대가로 그 경로의 `periodStart` 가 `1970-01-01` 이다.

### 13. `notifications` (알림 조회)

- **책임**: 내 알림 목록과 헤더 배지용 안 읽음 개수 제공. **적재는 이 모듈이 하지 않는다.**
- **주요 엔드포인트**:
  - `GET /api/v1/users/:userId/notifications`: 내 알림 최신순 + `totalCount`·`unreadCount`. 한 경로가 세 모드를 겸하고 **`after`/`before` 의 유무만으로** 갈린다 — 없으면 최초 진입, `after` 면 폴링, `before` 면 이전 알림 더 보기
- 🔴 **적재는 `src/notifications/notification-log.ts` 다** — `modules/` 밖의 leaf 함수다. indexer·relayer·`modules/point-transactions`·`modules/nft` 가 전부 그것을 부르기 때문에 `modules/` 안에 둘 수 없다(`no-cross-module-import`). 이름이 비슷하지만 **이 모듈은 읽기 전용이고 그 함수를 import 하지 않는다.**
- 🔴 **`page`/`size` 를 쓰지 않는 두 번째 목록이다** (댓글에 이어). 알림은 새 항목이 계속 앞에 꽂혀 offset 이 어긋난다 — 첫 묶음을 본 사이 알림이 오면 다음 묶음에서 한 건을 두 번 본다. 커서 키는 `id` 이고 `@@index([userId, id(sort: Desc)])` 가 이 쿼리를 받는다.
- 🔴 **알림 한 줄에 문장이 없다.** `type` 과 `targetId` 뿐이고 문구·아이콘·목적지는 화면이 만든다(S15P21A503-870). 서버가 더하는 것은 `targetTitle`·`targetDate` 두 칸의 맥락이며, **`type` 이 조인할 표를 고른다** — 경기가 걸린 `BET_REJECTED`·`EVENT_CANCELLED` 에만 값이 있고 충전·인출·NFT 는 이름 칸 자체가 없어 `null` 이다.
- ⚠️ **대상 표를 가로지르는 FK 가 없어 고아 참조가 생긴다.** 가리키는 행이 지워져도 알림은 남고, 그때 두 칸만 `null` 이 된다 — **줄을 목록에서 빼지 않는다.** 빼면 사용자가 받은 알림이 소리 없이 사라진다.

---

## 아키텍처 불변식 및 개발 규칙

1. **`no-cross-module-import` (모듈 간 직접 import 금지)**
   - `modules/auth`에서 `modules/users`를 직접 import하거나 반대로 참조하는 것은 금지됩니다.
   - 모듈 간 결합을 방지하기 위해 이 규칙은 CI의 `pnpm depcruise`에 의해 엄격히 강제됩니다.
   - 공통으로 필요한 유틸리티나 엔티티는 `common/` 또는 `@app/shared`를 통하고, 다른 모듈의 데이터를 식별할 때는 오직 **ID**로만 참조합니다.

2. **온체인 원장 쓰기 분리**
   - 모듈 내부 서비스는 자체 비즈니스 데이터(사용자 계정, 세션, 오프체인 이벤트 메타데이터 등)를 DB에 저장할 수 있습니다.
   - 그러나 온체인 베팅 결과, 체인 이벤트 프로젝션, 블록체인 거래 원장 등 **체인 유래 데이터는 절대 모듈에서 직접 쓰지 않으며, 오직 `indexer/`만이 DB에 기록합니다.**

3. **응답 봉투 표준 준수**
   - 모든 컨트롤러는 통일된 응답 구조(`{ success: true, data: ... }`)를 반환합니다. 봉투는 컨트롤러가 만드는 것이 아니라 `common/interceptors/response.interceptor.ts` 가 전역으로 씌우고, Swagger 쪽 선언은 `common/swagger/envelope.ts` 에 있습니다.