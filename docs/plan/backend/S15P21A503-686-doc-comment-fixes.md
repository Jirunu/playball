# [S15P21A503-686] 문서·주석 정정 묶음 — 계획

| | |
|---|---|
| 티켓 | [S15P21A503-686](https://ssafy.atlassian.net/browse/S15P21A503-686) `[BE] 문서·주석 정정 묶음 — Swagger 예시 · 617 결과 문서 · ADR 목록 · claimStatus 주석 · 전수 점검 후속` |
| 상위 에픽 | [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) `[DEV] 개발 관련 기본 세팅 준비` |
| 브랜치 | `docs/S15P21A503-686-doc-comment-fixes` (base `develop` = `c492739e`) |
| 담당 | 조은진 (BE) · §9 는 AI·FE 담당자 허락을 받고 함께 고친다 |
| 흡수한 티켓 | [690](https://ssafy.atlassian.net/browse/S15P21A503-690)(ADR 목록) · [615](https://ssafy.atlassian.net/browse/S15P21A503-615)(claimStatus 주석) |
| 가르는 티켓 | [840](https://ssafy.atlassian.net/browse/S15P21A503-840) — **따라 하면 실패하는 서술 8건은 그쪽** |

**완료 기준**

1. §1~§10 의 문자열·주석·문서가 코드와 일치한다
2. **동작 변경이 없다** — 바뀌는 것은 문자열 · 주석 · `.md` 뿐이다
3. 남의 파트 파일은 §9 의 두 개만 건드린다

---

## 1. 왜 이 작업이 필요한가

2026-09-21 에 `docs/plan`·`docs/result` 를 뺀 **살아있는 문서 86건**을 전수 점검했다. 링크·경로를 기계로 대조하고, 라우트·ENV·공유 상수를 코드와 맞춰 보고, 본문을 읽었다.

나온 것이 26건인데 **두 부류의 성질이 다르다.**

| 부류 | 밟으면 무슨 일이 나나 | 어디로 |
|---|---|---|
| 그대로 따라 하면 **실패하거나 반대로 이해**한다 | 문서대로 env 를 채우면 서버가 안 뜨고, ADR 링크를 타면 반대 결론이 나온다 | [840](https://ssafy.atlassian.net/browse/S15P21A503-840) |
| 틀렸지만 **그 자리에서 사고가 나지는 않는다** | 목록에 없는 API 를 못 찾고, 링크가 깨지고, 숫자가 낡았다 | **이 티켓** |

이 티켓이 맡는 쪽은 급하지 않지만 **쌓이면 문서를 안 믿게 된다.** 한 번에 턴다.

### 왜 한 티켓·한 MR 인가

각 항목이 몇 줄짜리다. 티켓과 MR 을 따로 내면 관리 비용이 일보다 크다 — 690·615 를 여기로 흡수한 것과 같은 판단이다.

---

## 2. 무엇을 할 것인가

### §1. Swagger 팀명·제목 예시를 실제 값으로 (BE 소스 주석)

생성 워커가 내는 값은 **축약명**이고 제목에는 **날짜가 없다**(`buildTitle` = `` `${awayTeam} vs ${homeTeam}` ``, [751](https://ssafy.atlassian.net/browse/S15P21A503-751)). Swagger 예시가 둘 다 어긋나 있다.

| 파일 | 줄 | 지금 | 고칠 것 |
|---|---|---|---|
| `betting-event-detail.response.dto.ts` | 70 | `example: '두산 베어스'` · `description: '표시용 라벨'` | `'두산'` · 설명 재작성(아래) |
| `betting-events-page.response.dto.ts` | 28 | 같음 | 같음 |
| `create-betting-event.request.dto.ts` | 33 | `example: '9/5 두산 베어스 vs LG 트윈스'` | `'두산 vs LG'` |
| | 51 | `labels: ['두산 베어스', 'LG 트윈스']` | `['두산', 'LG']` |
| `my-claims.response.dto.ts` | 51 | `example: '두산 베어스'` | `'두산'` |

🔴 `create-betting-event.request.dto.ts:51` 이 특히 문제다 — **관리자에게 정식명 라벨을 권장하는 문서**가 된다. 2026-09-16 합의([ADR-0013](../../adr/0013-team-name-notation.md))는 *"기능은 축약명, 표시에만 정식명"* 이다.

**`'표시용 라벨'` 설명도 사실이 아니다.** 그 값은 온체인 메타데이터 해시의 입력이고 AI 가 팀을 식별할 때도 쓴다. 바꿀 문구:

> `선택지 라벨. 온체인 메타데이터 해시의 입력이라 이벤트가 열린 뒤에는 고칠 수 없다`

**제목 예시의 날짜 6곳도 함께 뺀다** — 티켓 본문에 없던 항목이고, 점검에서 같은 성격으로 추가로 나온 것이다.

`betting-event-detail.response.dto.ts:273` · `betting-events-page.response.dto.ts:88` · `create-betting-event.request.dto.ts:33` · `stale-pending-events.response.dto.ts:20` · `my-claims.response.dto.ts:31` · `my-mileage-grants.response.dto.ts:39` 의 `'9/5 두산 vs LG'` → `'두산 vs LG'`.

### §2. 617 결과 문서에서 취소된 622 를 뺀다

[622](https://ssafy.atlassian.net/browse/S15P21A503-622) 는 제목이 `(취소)` 이고 상태가 `해야 할 일` 이다 — 확인했다.

- `docs/result/backend/S15P21A503-617-supported-team.md:234` — §5 표의 `읽는 곳 | 없다 — 620 · 622 가 응답에 싣는다` → **620 만 남긴다**
- 같은 문서 `:94` — `620·622(응답)` 에서 622 를 뺀다

### §3. ADR 목록 표에 0011 을 채운다 (690 이관)

`docs/adr/README.md` 의 표가 0010 다음 0012 로 건너뛴다. 0010 과 0012 사이에 한 줄을 넣는다.

```
| [0011](./0011-replay-scope-excludes-balance.md) | replay 의 재구축 범위에서 잔액을 제외한다 | 승인 |
```

⚠️ 전수 확인 결과 파일은 `0000`~`0018` 이고 **표에 빠진 것은 0011 하나뿐**, 반대 방향(표에는 있는데 파일 없음)도 없다.

### §4. claimStatus 주석의 "5종" → "6종" (615 이관)

`be/src/modules/claims/claim-status.ts:6` 의 `수령 상태 5종 (S15P21A503-196)` 이 낡았다. 배열은 `PENDING_SETTLEMENT` · `CLAIMABLE` · `ACCEPTED` · `CLAIMING` · `CLAIMED` · `NOTHING_TO_CLAIM` **6개**다 — [693](https://ssafy.atlassian.net/browse/S15P21A503-693) 이 `ACCEPTED` 를 넣으면서 숫자를 안 고쳤다.

### §5. `docs/ARCHITECTURE.md` — 표 넷

| 무엇 | 지금 | 실제 |
|---|---|---|
| 엔드포인트 표 | 44 경로 | **8 경로가 없다** — `GET`·`POST /betting-events/{id}/comments` · `DELETE /comments/{commentId}` · NFT 6개(`POST /users/{userId}/nft-mints` · `GET .../status` · `GET .../{mintId}` · `GET .../{mintId}/generated-image` · `POST .../{mintId}/signature` · `POST .../{mintId}/mint`) |
| 이벤트 생성 상태 코드 | `201` | **`202`** (`@HttpCode(HttpStatus.ACCEPTED)`) — `modules/README` 는 202 로 맞게 적혀 있다 |
| `AI_TIMEOUT_MS` 기본값 | `3000` | **`15000`** — 같은 문서 엔드포인트 표가 "타임아웃 15초" 라고 적어 **문서가 자기 자신과 모순**이다 |
| 프로젝션 핸들러 | "6종" | **10종** — `Claimed`·`Refunded`·`Withdrawn`·`CardMinted` 가 빠졌다 (`handlers/index.ts` 의 `HANDLERS`) |
| `/users/{userId}` 하위 | "10 개" | **16개** (NFT 6개가 늘었다). `api_convention` §1 의 † 각주도 같은 숫자다 |

엔드포인트 표의 새 줄은 **컨트롤러의 Swagger 서술에서 가져온다** — 손으로 새로 쓰지 않는다.

### §6. `docs/api_convention.md` — 세 곳

- **§9-3** *"알려진 불일치 — `TOKEN_EXPIRED`: 백엔드는 이 코드를 보내지 않는다"* → `auth.service.ts:413` 이 던지고 `auth.service.spec.ts` 가 잠근다. **절을 지우고**, 같은 문서 §4 의 인증 코드 서술은 그대로 둔다(이미 맞다)
- **§9 "지금 공유되는 것"** 목록에 `teams.ts`·`nft-mint.ts`·`settlement.ts`·`payout-quote.ts`·`charge-amount.ts`·`chatbot-links.ts`·`consents.ts`·`mock-payment.ts` 가 없다. §6 이 `NFT_MINT_STATUSES` 를 공유 상수로 쓰면서 §9 목록엔 없어 **문서 안에서 어긋난다.** `packages/shared/README.md` 의 "들어 있는 것" 표도 같은 누락이라 함께 채운다
- **§6 상태 표**에 `KBO_GAME_STATUSES` 를 더한다

### §7. 폴더 README 네 개의 목록

| 파일 | 고칠 것 |
|---|---|
| `be/src/clients/README.md` | 포트 표에 `pinata`·`gpu` 두 경계를 더한다 |
| `be/src/modules/README.md` | "구현된 모듈 목록" 이 11개 중 6개만이다. `bets`·`point-transactions`·`raffle-events`·`nft`·`kbo-games` 를 더한다. `:111` 의 `common/response/response.envelope.ts` 는 **없는 경로** → `common/interceptors/response.interceptor.ts` |
| `be/README.md` | 폴더 구조에 `balance`·`reorg`·`reconcile` 을 더한다. ⚠️ 셋 다 README 가 없으므로 *"각 폴더에 README 가 있다"* 문장도 함께 고친다 |
| 루트 `README.md` | 스크립트 표에 `pnpm reconcile`·`pnpm chain:deploy:amoy` 를 더한다 |

### §8. 끊긴 링크 · 낡은 숫자

| 위치 | 고칠 것 |
|---|---|
| `design_priority.md:15` | `docs/state_machine.md` 링크가 깨져 있다. **그 문서는 노션에만 있고 저장소로 온 적이 없다** → 링크를 걷고 "노션에 있다" 로 적는다 |
| `design_priority.md:104` | `be/src/blockchain/relayer/` → `be/src/relayer/` |
| `design_priority.md:16` | 2계층을 "`ADR-0001`~`ADR-0007`" 로 못박아 0008~0018 이 계층에서 빠진다 → `docs/adr/` 전체로 |
| `design_priority.md:63` · `be/prisma/schema.prisma:1` | "13개 도메인 + 2" · "15테이블 + 2" → **19 + 2** (`model` 21개 중 `ChainEvent`·`IndexerCursor` 가 원장) |
| `infra/PROD-SETUP.md:153,164,255` | `contracts/deployments/80002.json` → [704](https://ssafy.atlassian.net/browse/S15P21A503-704) 가 `.dev`·`.prod` 로 나눴다. **prod 문서이므로 `80002.prod.json`** 으로 가리킨다 |

### §9. 파트 밖 두 건 (담당자 허락 받음 · 2026-09-21)

- `ai/README.md:57` — *"실시간 중계는 프로토타입뿐, FE/BE 정식 이식은 아직 안 됨"* → BE `betting-event-relay.controller.ts`·`.service.ts` · FE `LiveRelayPanel`·`relayApi` 로 **이미 동작한다**
- `fe/docs/api/betting-events-list-card-fields.md` — 요청 5건 중 4건(`pool`·`poolShareBp`·`myBetPlaced`·`participantCount`)이 이미 구현됐다. **남은 것은 경기장 하나뿐**이므로 표의 상태 칸만 갱신한다

### §10. ADR-0014 상태를 `승인` 으로

상태가 `제안` 인데 결정은 구현까지 끝났고([716](https://ssafy.atlassian.net/browse/S15P21A503-716)·758~761), **ADR-0016 이 이 결정을 근거로 `승인`** 됐다.

---

## 3. 검증

| 단계 | 확인 방법 |
|---|---|
| Swagger 예시(§1) | `grep -rn "베어스\|트윈스\|9/5" be/src/modules --include="*.dto.ts"` 가 **0건** |
| 엔드포인트 표(§5) | 컨트롤러에서 뽑은 55개 경로와 표를 대조해 **차집합 0** |
| 링크(§8) | 문서의 상대 링크 전수 검사에서 `design_priority`·`PROD-SETUP` 항목이 사라진다 |
| 나머지 | 고친 줄을 근거 파일과 1:1 대조 |
| 빌드 | **`pnpm lint`·`pnpm typecheck` 를 MR 직전 한 번씩.** `.ts` 주석·문자열이 바뀌므로 대상이다 |

`pnpm test` 는 돌리지 않는다 — 바뀌는 `.ts` 는 전부 Swagger 데코레이터의 `example`·`description` 과 주석이라 단언에 걸리는 값이 없다. **단, `grep` 으로 그 문자열을 기대하는 스펙이 없는지 먼저 확인하고**, 하나라도 있으면 그때 돌린다.

## 4. 하지 않을 것

- **840 의 8건** — 성질이 달라 티켓을 갈랐다
- **`docs/plan`·`docs/result` 의 시점 기록** — 557·699·717 의 *"이 티켓 범위 밖이라 고치지 않는다"* 세 줄은 그 시점에 참인 서술이다. §2 만 예외인 이유는 622 **취소**로 사실 자체가 뒤집혀서다
- **`claim-status.ts` 의 "`@app/shared` 에 올리지 않는다" 판단** — 615 재검토 결과가 유지다
- **FE `fe/src/features/claims/model/types.ts` 의 같은 "5종"** — 남의 소스 파일이다. §9 의 둘은 **문서**라 허락을 받고 고치지만 소스는 건드리지 않는다
- **`ARCHITECTURE.md` env 표를 70여 개 전부 채우는 것** — 지금 22개다. 전부 옮기면 `env.schema.ts` 와 두 벌이 되어 다음에 또 어긋난다. 이번에는 **틀린 값(`AI_TIMEOUT_MS`)만** 고친다
- **`modules/README` 의 새 모듈 절을 길게 쓰는 것** — 기존 여섯 절과 같은 깊이로 쓰면 이 티켓이 하루를 먹는다. 새 다섯은 **책임 한 줄 + 주요 엔드포인트**까지만
- **워킹트리에 있는 687 작업분**(`be/prisma/seed.ts` · `contracts/deployments/31337.json`) — 커밋에 담지 않는다

## 5. 열린 질문

1. **`modules/README` 의 빠진 다섯 모듈을 이번에 채우는가?** 채우는 쪽으로 계획했지만, 절이 다섯 개 늘어 이 티켓에서 가장 큰 덩어리가 된다. 빼고 별도 티켓으로 돌려도 된다
2. **§1 의 제목 날짜 6곳** — 티켓 본문에 없던 항목이라 함께 고칠지 확인이 필요하다
