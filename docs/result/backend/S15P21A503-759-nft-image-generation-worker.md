# S15P21A503-759 — NFT 이미지 생성 결과 수신 워커 (결과)

| | |
|---|---|
| 티켓 | [S15P21A503-759](https://ssafy.atlassian.net/browse/S15P21A503-759) · **[BE] NFT 이미지 생성 결과 수신 워커 구현** |
| 상위 에픽 | [S15P21A503-698](https://ssafy.atlassian.net/browse/S15P21A503-698) · [DEV-블록체인] 카드 NFT 발행 |
| 브랜치 | `feature/S15P21A503-759-nft-image-generation-worker` (`develop` `9bcda189` 기준) |
| 계획서 | [`S15P21A503-759-nft-image-generation-worker.md`](../../plan/backend/S15P21A503-759-nft-image-generation-worker.md) |
| 담당 | 이정태 |

**결과 한 줄** — 업로드된 사진을 **그 요청 안에서** 외부 GPU 서버에 넘기고, 워커가 결과를
되받아 `GENERATING → DECIDING` 으로 옮긴다. **원본 사진은 DB 에 저장하지 않는다.**

---

## 0. 먼저 알아야 할 것

이 문서에 계속 나오는 말이다.

| 말 | 뜻 |
|---|---|
| **GPU 서버** | 사용자 사진을 야구 카드 이미지로 재생성하는 **외부 서버**. ⚠️ `ai:8000`(경기 정보 LLM)과 **다른 서버**다 |
| **`nft_mints`** | 카드 발행 한 건을 담는 표. 생성물·CID·상태가 한 행에 있다 |
| **`GENERATING` / `DECIDING`** | 생성 중 → 사용자가 민팅할지 결정 중 |
| **`job_id`** | GPU 가 발급하는 생성 작업 번호. **결과를 되짚는 유일한 열쇠** |
| **폴링** | 우리가 5초마다 GPU 에 *"다 됐나요"* 를 묻는 것 |
| **`team_key`** | 어느 구단 유니폼을 입힐지. 값은 `users.supportedTeam` 이다 |
| **고아 행** | 접수는 됐는데 `job_id` 를 못 받은 행. 되살릴 수 없어 닫기만 한다 |

### 🔴 두 가지가 설계 전부를 정했다

**① 콜백을 쓸 수 없다.** EC2 는 80·443 인바운드가 막혀 있다
([ADR-0014](../../adr/0014-nft-image-pin-on-mint.md) §맥락 ④). GPU 가 다 만든 뒤 우리를
부를 방법이 없으니 **우리가 계속 물어본다.**

**② 그런데 "시작" 은 느리지 않다.** 계약([`ai_api_contract.md`](../../ai_api_contract.md)
§7-2)의 `POST /nft/generate` 는 **202 를 즉시** 돌려준다. 느린 것은 생성 완료를 기다리는
쪽이다. 그래서 **시작은 요청 안에서 하고, 기다리는 것만 워커가 한다.**

```text
 사용자              BE                                    GPU 서버
   │  사진 업로드      │                                       │
   │ ───────────────▶ │  ① INSERT (자리 확보)                  │
   │                  │  ② POST /nft/generate (사진 + team_key)│
   │                  │ ─────────────────────────────────────▶│
   │                  │     202 { job_id }                     │
   │                  │ ◀───────────────────────────────────── │
   │                  │  ③ UPDATE gpuJobId                     │
   │  201 (접수)       │     🔴 사진은 여기서 끝. DB 에 없다      │
   │ ◀─────────────── │                                       │
   │                  │                                       │
   │  GET status      │  ── 워커, 5초마다 ──                    │
   │ ⇄ 폴링           │     GET /nft/generate/{job_id}         │
   │  GENERATING      │ ─────────────────────────────────────▶│
   │                  │     { PENDING } … { DONE, image }      │
   │                  │ ◀───────────────────────────────────── │
   │  DECIDING        │  DB: 생성 이미지 저장                    │
   │ ◀─────────────── │                                       │
```

### 🔴 왜 원본 사진을 DB 에 두지 않나 — ADR 을 고쳤다

ADR-0014 는 원본을 DB `bytea` 에 두고 *"생성 성공 즉시 NULL"* 로 정했다. 근거는 §맥락 ④ 의
*"생성에 수십 초가 걸려 요청 핸들러 안에서 끝낼 수 없다"* 였는데, **그것은 생성 완료를
기다리는 이야기다.** ADR 은 2026-09-16, 계약은 09-18 — **ADR 이 계약보다 먼저 쓰였다.**

-758 도 *"`job_id` 를 담을 칸이 없어서 여기서 GPU 를 불러 봐야 되짚을 방법이 없다"* 고
미뤄 뒀는데, **그 칸을 이 티켓이 만들었다.** 막던 이유가 사라졌다.

| | |
|---|---|
| **얻은 것** | 얼굴 사진이 Postgres 에 들어가지 않는다. 파기 로직도, 파기를 놓칠 자리도 없다 |
| **잃은 것** | 일시적 GPU 장애의 자동 재시도. 되살릴 사진이 없어 **사용자가 다시 올린다** |
| **Redis 는?** | 저장소에 **아예 없다**(`infra/` compose 8개·`package.json` 전부 0건). 재업로드가 두 번 탭이라 새 의존성이 값을 못 한다 (CLAUDE.md §3) |

⚠️ **생성 *결과* 는 그대로 DB 에 둔다.** ADR 대안 E 가 옳게 기각한 부분이다 — 탭을 닫으면
유실되어 *"나중에 민팅"* 이 성립하지 않는다. 바뀐 것은 **원본 사진 한 줄뿐**이다.

---

## 1. 구조 — 무엇이 어디에 생겼나

```text
be/
├── prisma/
│   ├── schema.prisma                         [수정] sourceImage 제거 · 칸 2개 추가
│   └── migrations/20260921020000_add_nft_generation_columns/
│       └── migration.sql                     [신규]
│
├── src/clients/gpu/                          [신규] ← GPU 서버와 말하는 유일한 통로
│   ├── gpu.port.ts                             인터페이스 · GpuError · DI 토큰
│   ├── gpu.module.ts                           GPU_ADAPTER 로 http | mock 선택
│   └── adapters/
│       ├── http-gpu.adapter.ts                 실제 HTTP. snake_case 를 여기서 끝낸다
│       └── mock-gpu.adapter.ts                 주소 없는 로컬·CI 용
│
├── src/modules/nft/
│   ├── nft-mints.service.ts                  [수정] ★ 접수가 GPU 를 부른다
│   ├── nft-mints.service.spec.ts             [수정] 접수 검사 9개 추가
│   ├── nft-mints.controller.ts               [수정] 422·502 Swagger
│   ├── nft-generation.worker.ts              [신규] ★ 결과 수신 + 고아 정리
│   ├── nft-generation.worker.spec.ts         [신규] 유닛 15개
│   ├── nft-generation.scheduler.ts           [신규] 5초 타이머 + 겹침 차단
│   ├── nft-team-key.ts                       [신규] 구단 코드 판정
│   ├── nft-image-upload.ts                   [수정] toImageDataUri 추가
│   └── nft.module.ts                         [수정] 배선
│
├── src/common/
│   ├── config/env.schema.ts                  [수정] env 5개 + refine 1개
│   └── errors/codes.ts                       [수정] 에러 코드 2개
│
├── .env.example                              [수정] 같은 env 5개 주석
└── test/
    ├── nft-generation.integration-spec.ts    [신규] 실 DB 통합 10개
    ├── nft-image-upload.e2e-spec.ts          [수정] 구단 블록 3개 + seed·단언 수정
    └── nft-mint-status.e2e-spec.ts           [수정] sourceImage seed 제거

docs/adr/0014-nft-image-pin-on-mint.md        [수정] 저장 계층 표 첫 줄 개정
```

### 1-1. 파이프라인에서 이 티켓이 앉은 자리

```text
∅ ──────────────▶ GENERATING ─────────────▶ DECIDING ──────▶ MINTING ──▶ MINTED
   POST (-758)         │      ★ -759 (이번)      │ passGate      │ 인덱서
   +GPU 호출(-759)      │                        │  (-760)       │
                       ▼                        ▼               ▼
                    FAILED                   EXPIRED         FAILED
              (생성 실패·타임아웃·             (-763)         (-762 환불)
               고아·GPU 미가용)
```

### 1-2. 상태를 새로 만들지 않았다

생성 중인 행은 전부 `GENERATING` 하나다. 단계는 **`gpuJobId` 의 NULL 여부로 읽는다.**

| `gpuJobId` | 뜻 | 누가 집나 |
|---|---|---|
| NULL | 접수됐지만 `job_id` 를 못 받았다 (**고아**) | 워커의 고아 정리 |
| 값 | GPU 가 만들고 있다 | 워커의 조회 패스 |

🔴 **쪼개지 않은 것이 중요하다.** 새 상태값을 만들면 마이그레이션에 박힌
`nft_mints_user_active_unique`(`WHERE status IN ('GENERATING','DECIDING')`)를 함께 고쳐야
하고, 빠뜨리면 **사용자가 발행을 동시에 둘 시작할 수 있게 된다.**
`nft-chain-send.worker.ts` 가 `mintRawTx` 로 같은 일을 한다.

---

## 2. 코드 — 파일별로 무엇을 왜

### 2-1. 스키마

| 변경 | 왜 |
|---|---|
| **`sourceImage` 제거** | §0. 얼굴 사진이 Postgres 에 머무는 구간을 없앴다 |
| `gpuJobId VarChar(64)?` | 폴링의 열쇠. 없으면 결과를 되짚을 방법이 없다 |
| `generationFailReason VarChar(200)?` | `status=FAILED` 만으로는 생성 실패·타임아웃·고아를 구분할 수 없다 |

**시작 시각 칸을 두지 않았다.** 업로드와 GPU 시작이 같은 요청 안에서 끝나 간격이 1~2초다 —
상한은 `createdAt` 으로 잰다. (초안은 워커가 나중에 맡기는 구조라 별도 칸이 필요했다.)

**`team_key` 칸도 두지 않았다.** `users.supportedTeam` 이 정본이고, 접수가 **그 자리에서**
읽어 GPU 로 보낸다. 복사해 두면 *"업로드 시점의 구단"* 과 *"지금 구단"* 두 값이 생긴다.

### 2-2. GPU 클라이언트 — `be/src/clients/gpu/`

`PinataModule` 과 같은 모양이다. **포트 + 어댑터 둘 + 환경변수 스위치.**

```ts
interface GpuPort {
  startGeneration(mintId, imageDataUri, teamKey): Promise<string /* job_id */>;
  getGeneration(jobId): Promise<
    | { status: 'PENDING' }
    | { status: 'DONE'; image: string }
    | { status: 'FAILED'; error: string }
  >;
}
```

**snake_case 를 어댑터에서 끝낸다.** 계약의 본문은 `mint_id` · `team_key` 인데 포트는
camelCase 다. GPU 가 이름을 바꿔도 고칠 자리가 한 파일이다.

🔴 **목을 반드시 만들어야 했다.** `be/.env.test` 에 GPU 주소가 없어, 목이 없으면
`GpuModule` 을 import 하는 순간 **e2e 와 CI 부팅이 통째로 깨진다.** `PinataModule` 이
-716 → -760 에서 정확히 이 함정을 밟았다.

**404 를 `FAILED` 로 바꾼다.** GPU 가 TTL 로 오래된 `job_id` 를 지우면 404 가 오는데,
*"그 작업은 없다"* 이고 더 기다려도 생기지 않는다. ⚠️ **계약에 없는 동작이다** — §5.

### 2-3. 업로드 접수 — `nft-mints.service.ts` (구조가 바뀐 곳)

```text
① assertImageBytes     시그니처 검사 (헤더는 안 믿는다)
② assertCanStart       이미 발행했나 · 진행 중인가
③ requireTeamKey       구단이 없으면 422. 🔴 있으면 그 값을 돌려준다 (검사이면서 조달)
④ INSERT (GENERATING)  🔴 부분 유니크가 1인 1발행을 여기서 잡는다
⑤ POST /nft/generate   🔴 트랜잭션 밖. 실패하면 ④ 를 FAILED 로 닫는다
⑥ UPDATE gpuJobId      여기부터 워커가 폴링한다
```

**🔴 ④가 ⑤보다 먼저다.** 뒤집으면 같은 사용자의 동시 요청 둘이 **GPU 작업을 둘 만든 뒤**
하나가 INSERT 에서 막힌다 — 고아 작업이 생긴다.

**🔴 ⑤가 실패하면 ④를 닫는다.** 안 닫으면 `GENERATING` 이 부분 유니크를 잡고 있어
*"잠시 뒤 다시 올려 주세요"* 라고 해 놓고 **문을 잠그는** 셈이 된다.

**⑤는 트랜잭션 밖이다.** 외부 HTTP 를 트랜잭션에 넣으면 DB 커넥션이 네트워크 대기만큼
잡힌다 — 민팅의 Pinata 업로드가 이미 같은 규칙을 따른다.

**③이 검사이면서 조달인 것이 포인트다.** 같은 요청 안에서 GPU 를 부르므로 읽은 값이 그대로
실려 나간다. 초안이 걱정했던 *"업로드 뒤 구단이 바뀌는 경합"* 이 **성립하지 않는다** —
읽는 시점과 보내는 시점이 갈리지 않는다.

#### 새 에러 코드 2개

```text
NFT_MINT_TEAM_REQUIRED       422   응원 구단 미선택
NFT_GENERATION_BUSY          429   GPU 가 상한(10건)만큼 물고 있음 (§2-8)
NFT_GENERATION_UNAVAILABLE   502   GPU 가 요청을 받지 못함
```

**422 인 이유**는 `NFT_MINT_INSUFFICIENT_MILEAGE`(422)와 성격이 같아서다 — *"요청은 멀쩡한데
계정이 조건을 못 갖췄다"*. 409(`NFT_MINT_IN_PROGRESS`)는 *"이미 하고 있다"* 라 화면 행동이
다르다.

**502 는 재시도 가능하지만 자동이 아니다.** 사용자가 **같은 사진을 다시 올려야** 한다 —
서버가 들고 있지 않다. 그 문구를 Swagger 와 에러 코드 주석 양쪽에 적었다.

### 2-4. `team_key` — 계약 -816

GPU 파이프라인(`generate_avatar(user_photo_path, team_key)`)이 어느 구단 유니폼을 입힐지
알아야 한다. 값은 `users.supportedTeam` 을 **그대로** 싣는다 — `KBO_TEAMS` 10개 코드와 GPU
템플릿 파일명이 1:1 이라 **변환표가 없다.**

**미선택이 정상값이다.** 그 칸은 nullable 이고 기본값도 백필도 없다(`schema.prisma:75-76`).
**목록에 없는 문자열도 같은 거절**로 모은다 — DB 에 FK 도 CHECK 도 없어 이론상 아무 값이나
들어갈 수 있고, GPU 템플릿은 정확히 10개라 목록 밖은 확정 실패다. 사용자가 할 일이
*"구단을 (다시) 고르는 것"* 하나로 같아서 가르지 않는다. 판정은 `nft-team-key.ts` 한곳이다.

**순서가 있다** — `assertCanStart` 가 **먼저**다. 이미 발행한 사용자에게 *"구단을 고르세요"*
라고 하면 안 된다. 골라도 어차피 못 올린다.

### 2-5. 워커 — `nft-generation.worker.ts`

**생성을 맡기지 않는다.** 결과를 받아 오는 것과 끝나지 않은 행을 닫는 것 둘이다.

```text
runOnce(now)
 ├─ ① 조회 패스   gpuJobId ≠ NULL
 │    ├─ DONE    ─▶ generatedImage 채움 · DECIDING
 │    ├─ FAILED  ─▶ FAILED · 사유
 │    └─ PENDING ─▶ 상한 초과면 FAILED, 아니면 그대로
 │
 └─ ② 고아 정리   gpuJobId = NULL 이고 상한 초과 ─▶ FAILED (일괄 updateMany 한 문장)
```

#### 🔴 멱등 — `where` 의 `status: GENERATING`

저장소에 advisory lock 도 `SELECT … FOR UPDATE` 도 없다. 관례는 **직전 상태를 `where` 에
넣는 낙관적 잠금**이다.

```ts
const moved = await this.prisma.nftMint.updateMany({
  where: { id, status: GENERATING },   // 🔴 이 조건이 멱등의 전부다
  data: { generatedImage: image, status: DECIDING },
});
// moved.count === 0 → 남이 처리했거나 행이 사라졌다. 조용히 넘어간다
```

#### 🔴 고아 정리의 `createdAt` 조건

```ts
where: { status: GENERATING, gpuJobId: null, createdAt: { lt: threshold } }
```

**이 조건이 빠지면 방금 INSERT 된 행을 그 자리에서 죽인다** — 업로드 요청이 아직 ⑤⑥ 을
밟는 중이다. 정상 경로가 통째로 깨진다. 유닛·통합 양쪽에서 이것만 따로 본다.

외부 호출이 없어 **한 문장으로 끝난다** — 조회 패스처럼 행마다 돌 이유가 없다.

#### 🔴 이미지 바이트를 목록 조회로 끌어오지 않는다

`generatedImage` 는 수 MB 다. 조회 패스의 `select` 에 넣으면 **틱마다(5초) 이미지 × 배치
20행**이 메모리에 올라온다. 유닛 테스트가 `select` 를 직접 단언한다.

#### 재시도 정책 (완료 기준 3)

| 무엇 | 어떻게 | 근거 |
|---|---|---|
| GPU 가 `FAILED` | **재시도하지 않는다** | 계약 §7-3 — *"재시도해도 같은 사진이면 또 실패할 가능성이 높다"*. 무엇보다 우리에게 그 사진이 없다 |
| 상한(180초) 초과 | **재시도하지 않는다** | 계약 §7-4. GPU 에 취소 요청도 보내지 않는다 |
| 조회 호출 자체 실패 | **다음 틱에 다시** | 일시적일 수 있다. 상한이 대신 끊는다 |
| 고아 행 | **되살릴 수 없다** | 사진이 없다. 닫아서 문을 여는 것이 전부다 |

**종단이 `FAILED` 인 것이 핵심이다.** `FAILED` 는 `nft_mints_user_active_unique` 의 조건
**밖**이라 이 전이가 **그 사용자의 재업로드를 푼다.** 통합 테스트가 실 DB 로 확인한다.

### 2-6. 스케줄러

`setInterval` + `isRunning` 겹침 차단 + `inFlight` 종료 대기 (저장소 관례, `@Cron` 은 kbo
수집 넷만 쓴다).

- `NODE_ENV === 'test'` 면 타이머를 걸지 않는다 — e2e 가 워커를 직접 부른다
- **부팅 시 한 번 돌린다.** 재시작 중에 접수만 되고 GPU 로 못 간 **고아 행**이 그 첫 틱에
  정리된다 (만료 배치가 부팅 실행을 안 하는 것과 판단이 갈린다)

### 2-9. FE 에 닿은 변경 셋

BE 티켓이지만 **이 변경이 FE 를 세 군데 건드린다.** 전부 문구·상수라 화면 구조는 그대로다.

| 파일 | 무엇 | 왜 |
|---|---|---|
| `app/api/client.ts` | `ERROR_MESSAGES` 3줄 | 새 코드 `NFT_MINT_TEAM_REQUIRED`·`NFT_GENERATION_BUSY`·`NFT_GENERATION_UNAVAILABLE`. 없으면 일반 오류 문구로 떨어진다 |
| `features/nft-cards/model/types.ts` | `GENERATION_TIMEOUT_SECONDS` 180 → 240 | 안내 문구용. 화면이 "3분" 이라 해 놓고 서버가 4분까지 기다리면 사용자가 포기한 뒤에 결과가 나온다 |
| `features/nft-cards/components/NftUploadPage.tsx` | `FAILED` 안내 문구 | 🔴 **아래** |

#### 🔴 `FAILED` 문구가 거짓이 될 뻔했다

기존 문구는 *"지난번 발행이 끝내 실패했어요. **마일리지는 돌려드렸고**…"* 였다.
-762(전송 확정 실패 후 환불)를 전제로 쓴 말이다.

**이 티켓이 `GENERATING → FAILED` 라는 새 경로를 만든다.** 그쪽은 **마일리지가 빠진 적이
없다** — 차감은 발행 관문(`DECIDING → MINTING`)에서 일어난다. 그대로 뒀으면 **없던 환불을
있었다고 말하게 된다.**

상태 응답은 둘을 구분할 근거를 주지 않으므로(`status` 만 온다) **양쪽에 모두 참인 말**로
바꿨다 — *"마일리지는 그대로니 다시 시도하실 수 있어요."* 결과적으로 잔액이 그대로인 것은
두 경로가 같다.

> **더 정교하게 하려면** 상태 응답에 `spentMileage` 를 실어 FE 가 가르면 된다 — 관문을
> 통과해야 채워지고 되돌림이 그 값을 지우지 않아 *"돈이 움직였는가"* 의 정확한 표식이다.
> 공개 API 에 칸을 늘리는 일이라 **이 티켓에서 하지 않았다.**

### 2-8. GPU 동시 상한 (2026-09-21 추가)

GPU 는 **한 장당 10~18초, 순차 처리**다. 많이 보낸다고 빨라지지 않고 **뒤쪽이 타임아웃될
뿐**이라, 접수 단계에서 상한을 본다.

```ts
private async assertGpuHasRoom(): Promise<void> {
  const inFlight = await this.prisma.nftMint.count({
    where: { status: GENERATING, gpuJobId: { not: null } },
  });
  if (inFlight < this.maxInFlight) return;      // 기본 10
  throw new AppException(ERROR_CODES.NFT_GENERATION_BUSY, 429, …, { inFlight, maxInFlight });
}
```

**🔴 무엇을 세는지가 핵심이다.** `gpuJobId` 가 **있는** `GENERATING` 행만 센다.

| 제외하는 것 | 왜 |
|---|---|
| `gpuJobId` NULL (고아) | **아직 GPU 에 안 갔다.** 세면 GPU 는 한가한데 우리가 막는다 |
| `DECIDING` | **GPU 가 이미 놓아준** 행이다(사용자가 30분 안에 결정 중). 부하와 무관 |

#### 이 `count` 가 인덱스를 타나 — **지금은 Seq Scan 이고, 그게 맞다**

`@@index([status, createdAt])` 의 선행 컬럼이 `status` 라 **인덱스가 이 조건을 받쳐 줄 수는
있다.** 다만 실측한 계획은 이렇다.

```text
EXPLAIN SELECT count(*) FROM nft_mints WHERE status = 'GENERATING' AND "gpuJobId" IS NOT NULL;

 Aggregate  (cost=1.04..1.05 rows=1 width=8)
   ->  Seq Scan on nft_mints  (cost=0.00..1.04 rows=1 width=0)
         Filter: (("gpuJobId" IS NOT NULL) AND ((status)::text = 'GENERATING'::text))
```

**테이블이 작아 플래너가 Seq Scan 을 고른다 — 인덱스보다 싸서다.** 행이 늘면 플래너가
알아서 인덱스로 옮겨 간다.

⚠️ `gpuJobId IS NOT NULL` 은 **어느 인덱스에도 없다.** 인덱스를 타더라도 힙에서 다시
걸러진다. 그래도 문제가 아닌 이유는 **`GENERATING` 이 전이 상태**여서다 — 행이 거기
쌓이지 않고, 동시 상한이 10 이라 대상이 항상 십여 행이다.

부분 인덱스(`WHERE "gpuJobId" IS NOT NULL`)를 **넣지 않았다.** 지금 필요 없고 필요해지면
마이그레이션 한 줄이다 (CLAUDE.md §2-2).

**⚠️ 사용자당 1건 제약과 다른 축이다.** `nft_mints_user_active_unique` 는 한 사람이 둘을
시작하지 못하게 할 뿐이라 **사람이 다르면 얼마든지 쌓인다.** 그것이 이 상한이 필요한
이유다.

**⚠️ 소프트 상한이다.** 동시 요청 둘이 같은 `count` 를 읽고 둘 다 통과할 수 있다. 1~2건
초과는 타임아웃 여유(55초)가 흡수한다 — 엄밀히 막으려면 DB 제약이 필요한데 과하다.

**429 를 쓰는 이유.** 503 은 `api_convention` §2 상태 코드 표에도 전역 필터의
`STATUS_FALLBACK_CODE` 에도 **없어서** 그대로 쓰면 `INTERNAL_ERROR` 로 둔갑한다 —
`NFT_IMAGE_TOO_LARGE` 가 413 을 포기하고 400 을 쓴 것과 같은 함정이다.

### 2-7. 환경변수 6개

| 이름 | 기본값 | |
|---|---|---|
| `GPU_ADAPTER` | `mock` | 운영은 `http` 를 **명시**해야 한다 |
| `GPU_BASE_URL` | — | `refine` 이 `http` 일 때 필수를 부팅 시 강제 |
| `GPU_TIMEOUT_MS` | `30000` | 개별 호출 상한. 사진 5MB 가 base64 로 ~6.7MB 로 부푼다 |
| `NFT_GENERATION_POLL_MS` | `5000` | 계약 §7-4 권장값 |
| **`NFT_GENERATION_MAX_INFLIGHT`** | **`10`** | GPU 과부하 방지 (§2-8). 넘으면 429 |
| `NFT_GENERATION_TIMEOUT_SECONDS` | `240` | 🔴 상한 10 과 **짝이다** — `10 × 18 + 5 = 185` 에 여유 |

⚠️ **기본값 `mock` 이 운영에 올라가면 1×1 투명 PNG 가 카드로 IPFS 에 박힌다.**
`PINATA_ADAPTER` 와 똑같은 위험이고, 똑같은 방식으로 다룬다.

---

## 3. 검증 결과

| 명령 | 결과 |
|---|---|
| `pnpm generate` | ✅ Prisma Client 재생성 |
| `pnpm typecheck` | ✅ be · fe · contracts · shared 전부 Done |
| `pnpm lint` | ✅ 전부 Done |
| `pnpm depcruise` | ✅ **no dependency violations** (422 modules, 1819 dependencies) |
| `pnpm --filter be exec jest` (단위) | ✅ **82 suites / 1834 tests 통과** |

### 완료 기준 대조

| 완료 기준 | 어떻게 지켰나 |
|---|---|
| 1. 결과를 가져와 `generatedImage` 저장 · `DECIDING` | 워커 조회 패스. 유닛 + 통합 |
| 2. 성공 시 원본을 `NULL` | 🔴 **구조가 대신 지킨다** — 저장하는 칸 자체를 없앴다. 티켓 문구보다 강한 보장이다 |
| 3. 실패·타임아웃을 상태에 남기고 재시도 여부 결정 | `generationFailReason` + §2-5 표. 유닛 8개 |
| 4. 멱등 | 모든 전이가 `where: { status: GENERATING }`. 유닛 + 통합 |

### 구현 중 잡은 것 셋

- **카운터 버그** — 결과가 data URI 형식이 아닐 때 `FAILED` 로 보내면서 `done` 을 세고
  있었다. 유닛 테스트가 잡았고 판정을 `finish` 밖으로 꺼내 고쳤다.
- **타입 불일치** — `Buffer`(`Uint8Array<ArrayBufferLike>`)와 Prisma `Bytes`
  (`Uint8Array<ArrayBuffer>`). 기존 코드와 같은 방식(복사)으로 좁혔다.
- **불필요한 타입 단언** — 린트가 잡았다.

### 🔴 아직 돌리지 못한 것

| | |
|---|---|
| **통합·e2e 테스트** | 🔴 **마이그레이션 파일을 도중에 고쳐서 테스트 DB(5443)와 어긋나 있다.** 리셋이 필요한데 Prisma 가 *"Prisma Migrate detected that it was invoked by Claude Code"* 로 에이전트의 `migrate reset` 을 막는다(적절한 안전장치다). **사람이 한 번 돌려야 한다** — §5 |
| **`pnpm test` (루트 스크립트)** | 🔴 환경 문제. 이 머신 Node 가 **v24.18.0** 인데 저장소 `engines` 가 `>=22 <23` 이라 중첩 pnpm 이 `ERR_PNPM_UNSUPPORTED_ENGINE` 로 멈춘다. jest 직접 호출은 통과한다. **Node 22 로 맞추면 해결된다**(`.nvmrc` 가 이미 그 값이다) |
| **실제 GPU 서버 연동** | 서버가 아직 없다. 목 어댑터와 통합 테스트까지가 범위다 |
| **180초 상한의 타당성** | GPU 실측이 없다. 계약 §7-4 자체가 "잠정" 이다 |

---

## 4. 이 티켓에서 하지 않은 것

| | |
|---|---|
| **FE 화면 동선** | 422 를 받고 프로필 구단 선택으로 보내는 동선은 **[S15P21A503-833](https://ssafy.atlassian.net/browse/S15P21A503-833)** (담당: 이현우)로 분리했다. ⚠️ 원래 -817 이 그 범위였는데 **문구만 반영된 채 `완료` 처리되어** 새로 팠다 |
| GPU 서버 구현 | AI 파트 |
| Redis 등 임시 저장소 | 저장소에 없고, 재업로드로 충분하다 (CLAUDE.md §3) |
| `WorkerStatusStore` 등록 | `WorkerKey` 가 kbo 전용이고 다른 NFT 워커 셋도 미등록이다 |
| 생성 시도 횟수 상한 | ADR-0014 §결과가 열어 둔 결정 |
| 다중 인스턴스 대응 | 저장소 전체가 단일 컨테이너 전제다 |

---

## 5. 남은 위험 · 넘길 것

### 🔴 ① 로컬 DB 리셋이 필요하다 (이 브랜치를 받는 사람 전원)

마이그레이션 `20260921020000` 을 작성 도중에 고쳤다. **이미 그 중간 버전을 적용한 DB 는
`migrate deploy` 로 따라오지 못한다** — 컬럼이 어긋난 채 남는다.

```bash
# 테스트 DB (5443)
cd be && DATABASE_URL=<.env.test 의 값> npx prisma migrate reset --force
# 개발 DB (5442) 도 같은 상태라면 함께
```

**이 브랜치가 머지되기 전에 그 중간 버전을 적용한 사람은 나뿐일 가능성이 높다**(브랜치가
아직 push 되지 않았다). `develop` 에서 처음 받는 사람은 그냥 `pnpm migrate` 로 끝난다.

### 🔴 ② ADR-0014 개정을 팀에 공유해야 한다

저장 계층 표의 **첫 줄**이 바뀌었다 — *"원본 사진: DB `bytea`"* → *"어디에도 저장하지
않는다"*. `docs/adr/` 는 **되돌리기 어려운 결정**을 담는 곳이라 6인 팀의 합의물이다.
문서에 정정 상자와 근거를 적어 두었지만 **구두 공유가 필요하다.**

### ✅ ③ GPU 실측이 나왔다 (2026-09-21) — 동시 상한 10 + 타임아웃 240초

AI 파트 확인 결과 **한 장당 10~18초**, **순차 처리**다. 계약 §7-4 가 *"잠정"* 이라고 적은
값에 근거가 생겼고, 그에 맞춰 **동시 상한을 넣었다**(§2-8).

```text
N 번째 사용자의 완료 시각 ≈ N × 18초 + 폴링 주기 5초
→ 상한 10 이면 10 × 18 + 5 = 185초
→ NFT_GENERATION_TIMEOUT_SECONDS = 240 (55초 여유)
```

🔴 **두 값은 짝이다.** 이전 기본값 180 으로 상한 10 을 두면 **받아 놓고 우리가 끊는다.**
상한을 올리려면 타임아웃도 함께 올려야 한다 — env 주석에 식을 적어 두었다.

> **큐 설계를 검토했다가 폐기했다** (2026-09-21). GPU 에 한 번에 1건만 보내고 나머지를
> 대기시키는 안이었는데, GPU 담당자가 *"그냥 보내도 된다"* 고 확인해 주었고, 큐를 넣으면
> `generationStartedAt` 부활 · 재시작 시 대기분 유실 · 고아 정리 임계값 분리가 함께
> 따라온다(~400줄). **대신 과부하만 막는 동시 상한으로 합의했다.**

**아직 남은 것: GPU 쪽 `job_id` TTL 정책.** 계약 §7-4 가 열어 둔 둘 중 이쪽은 미정이다.
우리는 404 를 즉시 `FAILED` 로 다루므로 동작에 구멍은 없지만, 계약에 적히지 않았다(§4).

### ⚠️ ④ 404 처리가 계약에 없다

GPU 가 TTL 로 `job_id` 를 지운 뒤 우리가 물으면 404 가 온다. **즉시 `FAILED`** 로 다루기로
했는데 계약 §7-3 에 그 경우가 없다. -753 담당자(박진우)와 맞춰 한 줄 추가해야 한다.

### ⚠️ ⑤ 동시 업로드 메모리가 상한 없이 늘어난다

원본을 DB 에 두지 않게 되면서 **요청 하나가 메모리에 올리는 양이 바뀌었다.** 요청 중
살아 있는 것들:

| | 크기 | 어디 |
|---|---|---|
| multer 버퍼 | 5MB | external (Node `Buffer`) |
| `toString('base64')` 결과 | ~6.7MB | 🔴 **V8 힙** |
| `JSON.stringify` 결과 | ~6.7MB | 🔴 **V8 힙** |
| fetch 전송 인코딩 | ~6.7MB | external |

**요청당 약 25MB, 그중 V8 힙이 13.4MB.** 이전(-758, DB 저장)은 약 15MB 였고 **힙은 거의
0** 이었다 — `Buffer` 만 다뤄서다. 🔴 **OOM 으로 죽는 쪽은 딱딱한 상한이 있는 힙이다.**

세 가지가 겹친다.

- **요청은 큐를 타지 않고 동시에 흐른다.** 메모리도 동시에 점유된다
- **가장 오래 붙드는 구간이 하필 GPU 응답 대기**다 — 그동안 다른 요청이 계속 들어온다
- **동시 개수를 막는 장치가 없다.** 전역 throttler 는 IP 당 **빈도**(120회/60초)를 막지
  동시성을 막지 않고, 컨테이너 메모리 제한도 `infra/` 전체에 없다

시연 규모(동시 6명 ≈ 힙 80MB)에서는 문제가 아니다. 줄여야 할 때의 수단은 효과 순으로:

1. **`NFT_IMAGE_MAX_BYTES`(5MB)를 낮춘다** — 위 네 줄이 전부 선형으로 준다. 상수 하나다.
   ⚠️ 사진 품질이 생성 결과를 좌우하므로 AI 파트와 맞춰야 한다
2. **계약을 multipart 로 바꾼다** — base64 를 없애면 **힙 13.4MB 가 통째로 사라지고**
   전송량도 33% 준다. `HttpPinataAdapter` 가 이미 복사 없는 multipart 를 쓴다.
   계약 §7-2 변경이라 -753·AI 파트 합의가 필요하다
3. 업로드 라우트 전용 `@Throttle` (`AUTH_THROTTLE` 등 전례 있음)
4. 컨테이너 메모리 제한 — 인프라 파트

> ⚠️ **형식(multipart vs base64)과 버퍼링(메모리 vs 스트림)은 다른 축이다.** FE→BE 는
> multipart 인데도 multer 가 `memoryStorage` 라 5MB 를 통째로 버퍼링한다. multipart 로
> 바꾸면 ①힙이 사라지고, **그래야 비로소 ②스트리밍이 선택지가 된다** — base64 는 JSON
> 문자열 하나를 완성해야 해서 스트리밍이 원천적으로 막힌다.

### ⚠️ ⑥ 업로드 요청이 GPU 가용성에 묶인다

원본을 저장하지 않기로 한 대가다. GPU 가 죽어 있으면 접수 자체가 502 다. 다만 이전 설계도
180초 뒤 실패했으므로 차이는 *"3분 뒤 실패"* 대 *"즉시 실패"* 이고, 후자가 낫다.

**업로드 요청이 길어진다는 점**은 남는다 — 사진 5MB 를 받고 그것을 base64 로 GPU 에
다시 보낸다. `GPU_TIMEOUT_MS`(30초)가 상한이고, 민팅의 Pinata 업로드가 이미 같은 성격이다.

### ⚠️ ⑦ -753 티켓 상태가 저장소와 어긋나 있다

계약은 저장소에 있는데 Jira 상 `해야 할 일` 이다. 담당자가 옮겨야 한다.

### ⚠️ ⑧ 폴링이 행별이 아니라 틱 단위다

동시에 생성 중인 행이 여럿이면 한 틱(5초)에 GPU 조회가 그 수만큼 나간다. 시연 규모에서
문제가 아니라고 보고 행별 간격을 두지 않았다 — **동시 사용자가 늘면 여기가 먼저 보인다.**
