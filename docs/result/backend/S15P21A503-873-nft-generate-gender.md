# [S15P21A503-873] NFT 이미지 생성 요청에 gender 필드 연동 — 결과

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-873](https://ssafy.atlassian.net/browse/S15P21A503-873) |
| 제목 | [BE] NFT 이미지 생성 요청에 gender 필드 연동 |
| 상위 에픽 | [S15P21A503-698](https://ssafy.atlassian.net/browse/S15P21A503-698) [DEV-블록체인] 카드 NFT 발행 |
| 브랜치 | `feature/S15P21A503-873-nft-generate-gender` (`develop` 4136e968 기준) |
| 계획서 | [`docs/plan/backend/S15P21A503-873-nft-generate-gender.md`](../../plan/backend/S15P21A503-873-nft-generate-gender.md) |
| 짝 티켓 | [S15P21A503-875](https://ssafy.atlassian.net/browse/S15P21A503-875) [FE] 업로드 화면의 성별 선택 (진행 중) |

**한 줄 결과** — 사진 업로드 요청이 `gender`(`male`·`female`)를 **필수로** 받아 GPU 생성
요청에 실어 보낸다. 누락·목록 밖 값은 400 으로 경계에서 끊긴다.

---

## 0. 개념 정리

이 문서에 계속 나오는 말부터 잡는다.

| 말 | 뜻 |
|---|---|
| **GPU 서버** | 사용자 사진을 카드 이미지로 재생성하는 **외부 서버**. AI 경기정보(`ai:8000`)와 **다른 서버**다 (ADR-0014 §맥락 ④) |
| **발행 행** | `nft_mints` 테이블의 한 줄. 업로드 순간 `GENERATING` 으로 생기고 결과가 오면 `DECIDING` 이 된다 |
| **`team_key`** | GPU 에 보내는 응원 구단 코드(`'한화'`·`'LG'`…). `users.supportedTeam` 을 **읽어서** 보낸다 |
| **`gender`** | 이 티켓이 추가한 칸. GPU 가 요구하는 `male`·`female` 둘뿐. **읽을 곳이 없어 요청에서 받는다** |
| **경계 검증** | 컨트롤러에 들어오기 전 전역 `ValidationPipe` 가 DTO 를 보고 거절하는 것. 서비스 코드까지 오지 않는다 |

## 1. 무엇이 문제였나

GPU 쪽 `POST /nft/generate` 계약에 필수 `gender` 가 추가됐는데 우리는 보내지 않고 있었다.
그 결과가 **"카드가 한 장도 안 만들어진다"** 였다. 실패가 눈에 잘 안 띄는 모양이라 적어 둔다.

```text
BE ──POST /nft/generate { mint_id, image, team_key }──▶ GPU
                                                         │  gender 없음
BE ◀──────────── 400 ────────────────────────────────────┘
 │
 ├─ HttpGpuAdapter 가 GpuError 로 감싼다        (호출 자체가 실패한 것으로 취급)
 ├─ handOffToGpu 가 방금 만든 행을 FAILED 로 닫는다
 └─ 사용자 화면: 502 "지금은 카드를 만들 수 없습니다. 잠시 뒤 사진을 다시 올려 주세요."
                                                ▲
                                     🔴 다시 올려도 결과가 같다.
                                        빠진 요청 칸은 시간이 지나도 채워지지 않는다.
```

`team_key` 가 빠졌던 `-816` 과 같은 사건인데 **값의 출처가 다르다.**

| | `team_key` | `gender` |
|---|---|---|
| 값이 어디 있나 | `users.supportedTeam` — 이미 DB 에 있다 | **아무 데도 없다.** `users` 에 성별 칸이 없다 |
| BE 가 하는 일 | 조회해서 싣는다 | **요청에서 받아** 검증해 싣는다 |
| 거절 | 422 `NFT_MINT_TEAM_REQUIRED` | 400 `VALIDATION_FAILED` |

거절 코드를 가른 이유는 **사용자가 고치는 자리가 다르기 때문**이다. 구단은 프로필 화면에
가서 고쳐야 하고(그래서 화면이 사용자를 다른 데로 보내야 한다), 성별은 **업로드 폼 안에서**
고친다. 같은 코드로 뭉치면 화면이 그 둘을 가를 근거를 잃는다.

## 2. 구조 — 무엇이 어디에 생겼나

### 2-1. 값이 흐르는 길

```text
POST /api/v1/users/{userId}/nft-mints     multipart: image(파일) + gender(텍스트)
  │
  │  ① NftImageInterceptor (multer)
  │       파일 → @UploadedFile()    ·    텍스트 칸 → req.body
  │
  │  ② 전역 ValidationPipe + StartGenerationRequestDto     ← 🔴 여기가 gender 관문
  │       @IsIn(['male','female']) 위반 → 400 VALIDATION_FAILED
  │
  ▼  NftMintsController.upload(user, body, file)
  │       파일 없으면 400 (인터셉터가 못 잡는 자리라 여기서 본다)
  │
  ▼  NftMintsService.startGeneration(userId, image, gender)
  │       assertCanStart → requireTeamKey(DB 조회) → assertGpuHasRoom → INSERT
  │       🔴 gender 는 검증도 조달도 하지 않는다. 이미 끝났고, 읽어 올 곳도 없다
  │
  ▼  GpuPort.startGeneration(mintId, imageDataUri, teamKey, gender)
  ▼  HttpGpuAdapter → POST /nft/generate { mint_id, image, team_key, gender }
```

**핵심은 ②와 서비스 사이의 관계다.** `team_key` 는 서비스가 DB 에서 **조달**하지만
`gender` 는 경계에서 **검증만 하고 통과**한다. 그래서 서비스에는 검사 코드가 한 줄도 늘지
않았다 — 도달한 값은 이미 둘 중 하나임이 보장된다.

### 2-2. 파일

```text
be/src/
├─ clients/gpu/
│  ├─ gpu.port.ts                          ✏️  GpuGender 타입 추가 · 인자 4번째
│  └─ adapters/
│     ├─ http-gpu.adapter.ts               ✏️  요청 본문에 gender
│     └─ mock-gpu.adapter.ts               ✏️  시그니처 · job_id 해시
└─ modules/nft/
   ├─ dto/start-generation.request.dto.ts  🆕  NFT_GENDERS · 검증 DTO
   ├─ nft-mints.controller.ts              ✏️  @Body() · Swagger 스키마
   ├─ nft-mints.service.ts                 ✏️  인자를 받아 흘려보낸다
   └─ nft-mints.service.spec.ts            ✏️  호출 22곳 + 새 검사 3개

be/test/
├─ nft-image-upload.e2e-spec.ts            ✏️  `성별` 블록 신설 (검사 6개)
├─ nft-mint-discard.e2e-spec.ts            ✏️  업로드 호출 2곳
└─ nft-generation.integration-spec.ts      ✏️  서비스 호출 6곳

docs/ai_api_contract.md                    ✏️  §7-2 요청 본문 · §7 머리말 현행화
```

**DB 마이그레이션이 없다.** 성별을 저장하지 않기로 했기 때문이다 — §3-2 참고.

## 3. 코드 — 무엇을 왜 그렇게 썼나

### 3-1. `dto/start-generation.request.dto.ts` (신규)

```ts
export const NFT_GENDERS = ['male', 'female'] as const;

export class StartGenerationRequestDto {
  @ApiProperty({ enum: NFT_GENDERS, example: 'male', description: '…' })
  @IsIn(NFT_GENDERS, { message: `gender 는 ${NFT_GENDERS.join(' 또는 ')} 여야 합니다.` })
  gender!: GpuGender;
}
```

**`@app/shared` 가 아니라 여기 둔 이유** — 저 패키지는 BE·FE·컨트랙트가 **함께 소유하는**
값이 가는 자리다(`KBO_TEAMS`·`NFT_MINT_STATUSES`). 이 두 값은 **외부 GPU 서버가 소유한다.**
우리가 늘리거나 줄일 수 있는 목록이 아니라서 같은 선반에 놓지 않았다. 같은 성격의
`team_key` 판정도 모듈 안(`nft-team-key.ts`)에 있다.

**멀티파트인데 `@Body()` 가 도는 이유** — Nest 는 인터셉터를 파이프보다 **먼저** 돌린다.
multer(인터셉터)가 파일이 아닌 칸을 `req.body` 에 채워 놓은 뒤에 `ValidationPipe` 가 그것을
본다. JSON 라우트와 똑같이 동작한다.

### 3-2. 성별을 저장하지 않는다

발행 행에도 `users` 에도 넣지 않았다. 그래서 스키마 변경도 마이그레이션도 없다.

- 짝 티켓 `-875` 가 **업로드 화면에서 고르게** 하기로 정했다. 프로필에 저장하라는 요구가 없다
- 개인정보 항목을 하나 더 보관하는 것은 **되돌리기 어려운 결정**이고 이 티켓의 범위가 아니다
- 이 요청 안에서 GPU 로 흘러가고 끝난다 — **원본 사진과 같은 취급**이다

유닛 테스트가 이것을 고정한다(`🔴 성별을 DB 에 저장하지 않는다`).

### 3-3. `gpu.port.ts` — `string` 이 아니라 리터럴 유니온

```ts
export type GpuGender = 'male' | 'female';

startGeneration(mintId: bigint, imageDataUri: string, teamKey: string, gender: GpuGender)
```

`teamKey` 와 `gender` 가 나란히 선다. **둘 다 `string` 이면 바꿔 넣어도 컴파일이 통과하고**,
그 요청은 GPU 에서 400 으로 되돌아온다 — §1 이 설명한 바로 그 실패 모양이다. 값이 둘뿐이라
유니온으로 적는 비용이 없어서 그렇게 했다.

`teamKey` 는 `string` 그대로 뒀다. 값이 10개이고 이 티켓과 무관한 변경이다.

### 3-4. `mock-gpu.adapter.ts` — 해시에 성별을 넣는다

```ts
.update(`${mintId.toString()}:${teamKey}:${gender}:${imageDataUri.length}`)
```

목이 *"같은 입력 → 같은 `job_id`"* 를 지키는데, 새 입력 칸을 해시에서 빠뜨리면 **성별만 다른
두 요청이 같은 `job_id` 를 받는다.** 지금 깨지는 테스트는 없지만 대역의 성질이 조용히
무너지는 자리라 함께 넣었다.

### 3-5. `nft-mints.controller.ts` — Swagger 스키마를 손으로 적는다

```ts
@ApiBody({ schema: { type: 'object', required: [NFT_IMAGE_FIELD, 'gender'], properties: { … } } })
```

⚠️ 이 라우트는 `@ApiBody` 에 스키마를 **직접** 쓰고 있어서 **DTO 의 `@ApiProperty` 가 문서에
반영되지 않는다.** 칸을 늘리면 두 군데를 고쳐야 한다. 코드에 주석으로 남겨 뒀다.

### 3-6. `docs/ai_api_contract.md` §7

요청 예시에 `"gender": "male"` 을 넣고 `team_key` 문단 아래에 `gender` 문단을 붙였다.
**`team_key` 와 출처가 다르다는 것**과 **BE 가 경계에서 400 으로 끊는다는 것**이 그 문단의
요지다.

§7 머리말의 *"상태: 계약만 확정, 구현 전"* 도 한 줄 고쳤다 — `-758`·`-759`·`-816`·`-873` 이
들어간 지금은 사실이 아니었다. 소요 시간 상한(§7-4)이 잠정값이라는 것은 그대로 뒀다.

## 4. 검증 결과

전부 실제로 실행했다.

| 명령 | 결과 |
|---|---|
| `pnpm typecheck` | ✅ be · fe · contracts · shared 모두 통과 |
| `pnpm lint` | ✅ 통과 (1차에 prettier 줄바꿈 1건 지적 → 수정 후 재확인) |
| `pnpm --filter be test` | ✅ **87 suites · 1985 tests 통과** |
| `pnpm --filter be test:e2e` | ✅ **57 suites · 1121 tests 통과** (skip 5 suites·44 tests) |
| `pnpm depcruise` | ✅ 위반 없음 (439 modules · 1882 deps) |

완료 기준별로 무엇이 이를 고정하는지:

| 완료 기준 | 고정하는 검사 |
|---|---|
| 허용된 성별만 GPU 요청 본문에 포함된다 | `nft-mints.service.spec.ts` — `🔴 사진과 구단과 성별을 …`, `🔴 받은 성별이 그대로 GPU 로 간다` |
| 누락이 경계에서 거절된다 | `nft-image-upload.e2e-spec.ts` — `🔴 성별이 없으면 400 … 행이 생기지 않는다` |
| 허용 범위 밖이 거절된다 | 같은 파일 — `'남성'`·`'MALE'`·`'other'`·`''` 네 값으로 400 |
| 기존 결과 조회 흐름이 유지된다 | 전체 e2e 통과. 특히 `nft-mint-status`·`nft-mint-discard`·`nft-generation` |

**행이 생기지 않는 것까지 본다.** 400 만 확인하고 넘어가면, 거절된 요청이 `GENERATING` 행을
남겼을 때 그 사용자는 부분 유니크 인덱스에 막혀 **성별을 제대로 붙여도 다시 못 올린다.**

### 검증하지 못한 것

🔴 **GPU 로 실제로 나가는 HTTP 본문은 자동 검증이 닿지 않는다.**
e2e 는 `MockGpuAdapter` 를 타고, `HttpGpuAdapter` 에는 유닛 테스트가 **원래부터 없다.**
즉 `{ mint_id, image, team_key, gender }` 로 조립되는 것은 **코드 리뷰로만** 확인했다.
`team_key`(`-816`)도 같은 상태로 들어갔으므로 새로 생긴 구멍은 아니지만, **실제 GPU 서버와의
연동 확인은 수동으로 한 번 해야 한다.**

## 5. 아직 안 끝난 것 / 남은 위험

1. 🔴 **배포 순서를 `-875` 와 맞춰야 한다.**
   `gender` 를 필수로 만든 순간부터 그 칸을 안 보내는 클라이언트는 **400** 을 받는다.
   지금도 502 라 카드를 못 만드는 것은 같지만 **실패 코드가 바뀐다.** `-875`(FE, 진행 중)가
   함께 나가야 사용자 눈에 정상으로 보인다.
   완료 기준이 *"누락은 거절"* 이라 선택값으로 두는 선택지는 없었다.

2. **허용값이 `male`·`female` 둘뿐이라는 근거는 티켓 본문 하나다.** GPU 쪽 코드를 직접 본
   것이 아니다. 목록이 늘면 고칠 자리는 `NFT_GENDERS` 한 곳이다.

3. **`HttpGpuAdapter` 에 유닛 테스트가 없다** (§4 검증하지 못한 것). 이 티켓에서 새로 만들지
   않았다 — 없는 것을 여기서 만들면 범위가 커진다. **보고만 한다.**

4. **Swagger 스키마가 DTO 와 이중 관리다** (§3-5). 이 라우트에 칸을 더 늘리는 사람이
   밟을 함정이라 코드에 주석을 남겼다.

5. **Jira 티켓 상태를 Claude 가 바꾸지 못했다.** 이 세션의 Atlassian 연동이 읽기 전용이라
   (`transitionJiraIssue` → 403 `The app is not installed on this instance`) `진행 중` 으로도
   못 옮겼다. **머지 후 `완료` 로 직접 바꿔야 한다.**
