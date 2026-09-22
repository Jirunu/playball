# [S15P21A503-873] NFT 이미지 생성 요청에 gender 필드 연동 — 계획서

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-873](https://ssafy.atlassian.net/browse/S15P21A503-873) |
| 제목 | [BE] NFT 이미지 생성 요청에 gender 필드 연동 |
| 상위 에픽 | [S15P21A503-698](https://ssafy.atlassian.net/browse/S15P21A503-698) [DEV-블록체인] 카드 NFT 발행 |
| 브랜치 | `feature/S15P21A503-873-nft-generate-gender` (`develop` 기준) |
| 티켓 담당 | 이정태 |
| 짝 티켓 | [S15P21A503-875](https://ssafy.atlassian.net/browse/S15P21A503-875) [FE] NFT 카드 업로드에 성별 선택 필드 추가 (**진행 중**) |
| 선행 | [`-758`](https://ssafy.atlassian.net/browse/S15P21A503-758) (업로드) · [`-759`](https://ssafy.atlassian.net/browse/S15P21A503-759) (GPU 연동) · [`-816`](https://ssafy.atlassian.net/browse/S15P21A503-816) (`team_key` 계약 추가) |

**완료 기준(티켓 원문)**

> 허용된 성별만 GPU 요청 본문에 포함되며, 누락·허용 범위 밖 입력이 API 경계에서 거절되고
> 기존 결과 조회 흐름은 유지된다.

---

## 1. 왜 이 작업이 필요한가

**지금 배포된 BE 는 카드를 한 장도 만들지 못한다.** GPU 쪽 `POST /nft/generate` 계약에
필수 `gender` 가 추가돼서, `gender` 없이 나가는 우리 요청은 **400 으로 되돌아온다.**

400 이 나면 `handOffToGpu` 가 그것을 `GpuError` 로 받아 방금 만든 행을 `FAILED` 로 닫고
사용자에게는 502 `NFT_GENERATION_UNAVAILABLE`("잠시 뒤 사진을 다시 올려 주세요")을 준다.
**재시도해도 결과가 같다** — 요청 본문에 빠진 칸은 시간이 지난다고 채워지지 않는다.

`team_key` 때와 구조가 같은 사건이다(`-816`). 다른 점은 값의 출처다.

| | `team_key` (`-816`) | `gender` (이 티켓) |
|---|---|---|
| 값이 어디 있나 | `users.supportedTeam` — **이미 DB 에 있다** | **아무 데도 없다.** 사용자 테이블에 성별 칸이 없다 |
| BE 가 할 일 | 조회해서 실어 보낸다 | **요청에서 받아** 검증해 실어 보낸다 |
| 거절 코드 | 422 `NFT_MINT_TEAM_REQUIRED` (프로필 상태 문제) | 400 `VALIDATION_FAILED` (요청 입력 문제) |

값의 출처는 짝 티켓 `-875` 가 정해 준다 — *"선택값을 BE 업로드 요청의 `gender` 필드로
전송한다"*. 즉 **업로드 요청의 새 입력 칸**이고, DB 스키마도 마이그레이션도 건드리지 않는다.

## 2. 현재 상태

### 값이 흘러가는 길 (지금)

```text
POST /api/v1/users/{userId}/nft-mints   multipart: image 하나
  │
  ▼  NftMintsController.upload(user, file)
  │     · 파일 없으면 400 VALIDATION_FAILED
  ▼  NftMintsService.startGeneration(userId, image)
  │     · assertImageBytes        시그니처 검사
  │     · assertCanStart          409 (이미 발행 · 진행 중)
  │     · requireTeamKey          422 (구단 미선택) → teamKey 조달
  │     · assertGpuHasRoom        429
  │     · INSERT nft_mints (GENERATING)
  ▼  GpuPort.startGeneration(mintId, imageDataUri, teamKey)
  ▼  HttpGpuAdapter → POST /nft/generate { mint_id, image, team_key }
```

### 있는 것

| 위치 | 내용 |
|---|---|
| `be/src/modules/nft/nft-mints.controller.ts:156` | `upload(@CurrentUser() user, @UploadedFile() file)` — **`@Body()` 가 없다** |
| `be/src/modules/nft/nft-mints.service.ts:524` | `startGeneration(userId, image)` |
| `be/src/modules/nft/nft-mints.service.ts:609` | `handOffToGpu(mintId, image, teamKey)` |
| `be/src/clients/gpu/gpu.port.ts:70` | `startGeneration(mintId, imageDataUri, teamKey): Promise<string>` |
| `be/src/clients/gpu/adapters/http-gpu.adapter.ts:77` | 요청 본문 `{ mint_id, image, team_key }` |
| `be/src/clients/gpu/adapters/mock-gpu.adapter.ts:49` | `mintId:teamKey:길이` 로 job_id 해시 |
| `be/src/modules/nft/nft-team-key.ts` | 구단 코드 판정 한곳 — **이 티켓이 따를 선례** |
| `be/src/bootstrap.ts:49` | 전역 `ValidationPipe` (`whitelist` · `forbidNonWhitelisted` · `transform`) |
| `docs/ai_api_contract.md` §7-2 | 요청 본문 세 칸(`mint_id` · `image` · `team_key`)만 적혀 있다 |

### 없는 것

- 요청에서 `gender` 를 받을 자리. 컨트롤러에 `@Body()` DTO 자체가 없다
- 허용값(`male` · `female`) 목록이 코드 어디에도 없다 (`grep -ri gender` → 0건)
- `users` 테이블의 성별 칸 (**이 티켓은 만들지 않는다** — §6)

## 3. 무엇을 할 것인가

### 3-1. 새 파일 하나

**`be/src/modules/nft/dto/start-generation.request.dto.ts`**

```ts
export const NFT_GENDERS = ['male', 'female'] as const;

export class StartGenerationRequestDto {
  @IsIn(NFT_GENDERS)
  gender!: GpuGender;
}
```

- 값은 `@app/shared` 가 아니라 **이 모듈 안에 둔다.** 근거는 §7-1 의 열린 질문 참고
- 멀티파트의 텍스트 칸은 multer 가 `req.body` 에 넣는다. 인터셉터가 파이프보다 **먼저**
  돌기 때문에 `@Body()` + 전역 `ValidationPipe` 조합이 그대로 성립한다
- 새 에러 코드를 만들지 않는다. 전역 파이프가 내는 400 `VALIDATION_FAILED` 로 충분하고,
  화면이 할 일도 *"성별을 고르라"* 하나다

### 3-2. 고칠 파일 다섯

| 파일 | 변경 |
|---|---|
| `be/src/clients/gpu/gpu.port.ts` | `export type GpuGender = 'male' \| 'female'` 추가 · `startGeneration` 에 `gender: GpuGender` 4번째 인자 |
| `be/src/clients/gpu/adapters/http-gpu.adapter.ts` | 요청 본문에 `gender` 추가 |
| `be/src/clients/gpu/adapters/mock-gpu.adapter.ts` | 시그니처 맞추고 job_id 해시에 `gender` 포함 (같은 입력 → 같은 job_id 성질 유지) |
| `be/src/modules/nft/nft-mints.controller.ts` | `@Body() body: StartGenerationRequestDto` · Swagger `required: [image, gender]` + `gender` 속성 · `@ApiErrorEnvelope(400, …)` 문구에 성별 추가 · 서비스에 `body.gender` 전달 |
| `be/src/modules/nft/nft-mints.service.ts` | `startGeneration(userId, image, gender)` · `handOffToGpu(mintId, image, teamKey, gender)` · JSDoc `@param` 보강 |

**`gender` 를 `GpuGender` 리터럴 유니온으로 두는 이유** — 포트 인자가 `string` 셋이 되면
`teamKey` 와 `gender` 를 바꿔 넣어도 컴파일이 통과한다. 유니온이면 그 자리에서 잡힌다.
`teamKey` 는 지금처럼 `string` 으로 남긴다(§6).

### 3-3. 계약 문서

**`docs/ai_api_contract.md` §7-2** — 요청 예시에 `"gender": "male"` 을 넣고, `team_key`
문단 아래에 `gender` 문단을 붙인다. 적을 것:

- 허용값은 `male` · `female` 둘뿐이다
- **`team_key` 와 출처가 다르다** — `users` 에 성별 칸이 없어서 업로드 **요청**에서 받는다
- 누락·범위 밖은 BE 가 API 경계에서 400 으로 끊는다 (GPU 까지 가지 않는다)
- §7 머리말의 *"상태: 계약만 확정, 구현 전"* 은 이미 사실과 다르다 → 이 티켓 범위에서
  한 줄만 현행화한다

### 3-4. 테스트

| 파일 | 할 일 |
|---|---|
| `be/src/modules/nft/nft-mints.service.spec.ts` | `startGeneration(USER_ID, PNG_BYTES)` 호출 12곳에 `'male'` 추가 · GPU 인자 검증 테스트에 `gender` 칸 추가 · **새 테스트**: 받은 성별이 그대로 GPU 로 간다 |
| `be/test/nft-image-upload.e2e-spec.ts` | `upload()` 헬퍼에 `.field('gender', 'male')` 기본 탑재 · **새 블록 `성별`**: ① 누락 → 400 `VALIDATION_FAILED` + 행이 생기지 않는다 ② `'남성'` 같은 범위 밖 → 400 ③ `female` 도 201 |
| `be/test/nft-mint-discard.e2e-spec.ts` | 업로드 호출 2곳에 `.field('gender', …)` |
| `be/test/nft-generation.integration-spec.ts` | `mints.startGeneration(ownerId, PHOTO)` 6곳에 인자 추가 |

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| 1. 허용값만 GPU 로 간다 | `nft-mints.service.spec.ts` — `gpu.startGeneration.mock.calls` 의 4번째 인자가 요청값과 같다 |
| 2. 어댑터가 본문에 싣는다 | HTTP 어댑터는 유닛 테스트가 없다 → **e2e 의 mock 어댑터 경로로는 못 본다.** 본문 조립은 코드 리뷰로 확인하고 §5 에 남긴다 |
| 3. 누락이 경계에서 거절된다 | `nft-image-upload.e2e-spec.ts` — 400 `VALIDATION_FAILED` + `nftMint.count() === 0` |
| 4. 범위 밖이 거절된다 | 같은 스펙 — `'남성'` · `'MALE'` 로 400 |
| 5. 기존 흐름이 유지된다 | `pnpm test` 전체 (`nft-mint-status` · `nft-mint-discard` · `nft-generation` · `nft-mint-signature`) |
| 6. 린트·타입 | MR 직전 `pnpm lint` · `pnpm typecheck` **각각 한 번** |

⚠️ `pnpm test` 의 e2e·integration 은 **실 DB(`db-test`, 5443)** 가 떠 있어야 한다.
못 띄우면 결과 문서에 "실행하지 못한 검증" 으로 적는다.

## 5. 남는 위험

1. **`gender` 를 필수로 만드는 순간 현재 배포된 FE 의 업로드가 400 이 된다.**
   지금은 502 라 어차피 못 만들지만, **실패 코드가 바뀐다.** 짝 티켓 `-875` 가 진행 중이니
   머지 순서를 맞춰야 한다 — 이 MR 이 `-875` 보다 먼저 배포되면 그 구간 동안 업로드가
   400 이다. (완료 기준이 "누락은 거절" 이라 선택값으로 두는 선택지는 없다.)
2. **GPU 실제 요청 본문은 자동 검증이 닿지 않는다.** e2e 는 `MockGpuAdapter` 를 타고
   `HttpGpuAdapter` 에는 유닛 테스트가 없다. `team_key` 도 같은 상태로 들어갔다
3. **허용값이 정말 `male`·`female` 둘뿐인지는 티켓 본문이 유일한 근거다.** GPU 쪽 코드를
   직접 확인한 것이 아니다

## 6. 하지 않을 것

| | 왜 |
|---|---|
| `users` 테이블에 성별 칸 추가 · 마이그레이션 | 짝 티켓 `-875` 가 **업로드 요청으로 보낸다**고 정했다. 프로필 저장은 요청받지 않았고 개인정보 항목이 하나 느는 결정이라 티켓 밖이다 |
| `@app/shared` 에 `NFT_GENDERS` 추가 | §7-1 의 열린 질문. 기본은 추가하지 않는 쪽 |
| FE 코드 수정 (`fe/`) | `-875` 담당자 영역 |
| `teamKey` 를 리터럴 유니온으로 바꾸기 | 이 티켓과 무관한 리팩터링 (CLAUDE.md §2-3) |
| `HttpGpuAdapter` 유닛 테스트 신설 | 없는 것을 이 티켓에서 새로 만들면 범위가 커진다. §5-2 로 보고만 한다 |
| `fe/docs/api/` 에 업로드 계약 문서 신설 | 티켓이 지정한 문서는 `docs/ai_api_contract.md` §7 하나다 |
| §7 이외의 `ai_api_contract.md` 손질 | 범위 밖 |

## 7. 열린 질문

### 7-1. `NFT_GENDERS` 를 `@app/shared` 에 둘까, BE 안에 둘까?

FE 도 같은 두 값을 써야 한다(`-875` 의 라디오 버튼). 저장소에는 두 선례가 다 있다.

| | 근거 |
|---|---|
| **BE 안 (권장)** | 값이 **외부 GPU 계약**이 정한 것이라 우리 도메인 상수가 아니다. `nft-team-key.ts` 가 같은 모양이다. `-875` 가 이미 진행 중이라 지금 shared 에 넣으면 그쪽 작업을 다시 건드리게 한다 |
| `@app/shared` | `KBO_TEAMS` · `NFT_MINT_STATUSES` 선례. 철자 드리프트를 실제로 겪은 적이 있다(`CANCELED` vs `CANCELLED`) |

**권장: BE 안.** 값이 둘뿐이고 계약이 고정돼 있어 드리프트 여지가 작다.
다르게 가려면 지금 말씀해 주세요 — 나중에 옮기면 `-875` 와 충돌합니다.

### 7-2. Jira 상태 변경

이 세션의 Jira 연동이 **읽기 전용**이라(`transitionJiraIssue` → 403) 티켓을
`진행 중` 으로 못 옮겼습니다. **직접 바꿔 주세요.**

---

> ⛔ 여기서 멈춥니다. 확인해 주시면 구현을 시작합니다.
