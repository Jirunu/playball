# [S15P21A503-716] Pinata 업로드·삭제 클라이언트 — 계획서

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-716](https://ssafy.atlassian.net/browse/S15P21A503-716) |
| 제목 | [BE] Pinata 업로드·삭제 클라이언트 구현 |
| 상위 에픽 | [S15P21A503-698](https://ssafy.atlassian.net/browse/S15P21A503-698) `[DEV-블록체인] 카드 NFT 발행` |
| 브랜치 | `feature/S15P21A503-716-pinata-client` (`develop` 기준, worktree) |
| 담당 | 이예준 (티켓 담당자) |
| 우선순위 · SP | Medium · 3 |
| 근거 문서 | [`pinata_integration.md`](../../pinata_integration.md) §2·§3·§4·§5 · [`adr/0014-nft-image-pin-on-mint.md`](../../adr/0014-nft-image-pin-on-mint.md) |

**완료 기준(티켓 원문)**

1. 업로드가 **`network=public`** 으로 나간다 (기본값 `private` 이면 게이트웨이로 못 읽는다)
2. 응답에서 **`cid` 와 파일 `id` 를 함께** 보관한다 — 삭제에 파일 id 가 필요하다
3. 삭제가 동작하고, **이미 지워진 파일에 대해 안전하다**
4. `PINATA_JWT` 가 env 스키마에 있고 **로그·오류 메시지에 노출되지 않는다**
5. **외부 호출을 막은 상태에서** 도는 테스트가 있다

> **전제(티켓 원문)** — 팀 Pinata 계정과 JWT 가 발급되어 있어야 한다. 없으면 발급이 먼저다.
> → §7-1 에서 확인받는다.

---

## 1. 왜 이 작업이 필요한가

[`pinata_integration.md` §5](../../pinata_integration.md) 가 발행 절차를 이렇게 고정해 뒀다.

```text
① 진행 중 행 확인
      ↓
② Pinata 업로드        ← 🔴 이 코드가 없다
      ↓
③ imageCid 기록        ← -715 가 만든 관문(부분 유니크 인덱스)
      ↓
④ 실패하면 unpin       ← 🔴 이 코드도 없다
      ↓
⑤ 체인 전송
```

**②와 ④를 담당할 코드가 저장소에 하나도 없다.** 직전 티켓
[-715](https://ssafy.atlassian.net/browse/S15P21A503-715) 가 `nft_mints` 표를 만들면서
`imageCid` 와 `pinataFileId` 자리를 비워 뒀는데, 그 두 값을 만들어 내는 쪽이 이 티켓이다.

**`pinataFileId` 가 특히 중요하다.** 문서가 🔴 로 못 박았다 — *"`id` 를 저장하지 않으면 정리를
못 한다. 삭제 엔드포인트가 CID 가 아니라 이 id 를 받는다."* 경합에서 진 워커가 방금 올린
파일을 되돌리지 못하면 **Pinata 무료 한도(파일 500개)가 쓰레기로 찬다.**

---

## 2. 현재 상태

### 2-1. 외부 HTTP 클라이언트 패턴이 이미 둘 있다

| | `clients/ai` | `clients/kbo` |
|---|---|---|
| 구조 | `ai.port.ts` + `adapters/http-ai.adapter.ts` + `ai.module.ts` | 같은 모양 |
| 호출 | 전역 `fetch` + `AbortSignal.timeout` | 같음 |
| 오류 | `AiError` 한 종류로 감싸 던진다 | 같음 |
| 배선 | 모듈 팩토리가 env 로 어댑터를 고른다 | 같음 |

[`http-ai.adapter.ts:296-326`](../../../be/src/clients/ai/adapters/http-ai.adapter.ts) 의
`send()` 가 정본이다 — `fetch` 를 try/catch 로 감싸고, `!response.ok` 면 본문을 잘라 메시지에
싣고, JSON 파싱 실패도 따로 잡는다. **새로 발명할 것이 없다.**

### 2-2. 테스트가 외부 호출을 막는 방식도 정해져 있다

[`http-ai.adapter.spec.ts:152-166`](../../../be/src/clients/ai/adapters/http-ai.adapter.spec.ts)

```ts
function mockFetch(impl: (url: URL, init?: RequestInit) => Promise<Response> | Response) {
  return jest.spyOn(globalThis, 'fetch').mockImplementation(/* … */);
}
function jsonResponse(body: unknown, status = 200): Response { /* … */ }
```

`afterEach(() => jest.restoreAllMocks())` 와 짝이다. **완료 기준 5 가 요구하는 것이 정확히 이
모양이다.**

### 2-3. 비밀값은 env 스키마에 zod 로, 마스킹 헬퍼는 없다

`CHAIN_ADMIN_PRIVATE_KEY` · `JWT_SECRET` · `WALLET_CHALLENGE_SECRET` 이 선례다. 다만
**저장소에 비밀값 마스킹 헬퍼가 없다**(`be/src/common` 전체 grep 0건). 그래서 완료 기준 4 는
*"가리는 것"* 이 아니라 **"애초에 메시지에 넣지 않는 것"** 으로 달성한다.

### 2-4. 없는 것

- `be/src/clients/pinata/` — 폴더 자체가 없다
- `PINATA_*` env — `env.schema.ts` · `.env.example` 어디에도 없다 (grep 0건)
- 발행 파이프라인 — 이 포트를 **부를 쪽이 아직 없다**

---

## 3. 무엇을 할 것인가

| 파일 | 내용 |
|---|---|
| `be/src/clients/pinata/pinata.port.ts` | `PinataPort` 인터페이스 · `PinnedFile` 타입 · `PinataError` · `PINATA_PORT` 토큰 |
| `be/src/clients/pinata/adapters/http-pinata.adapter.ts` | `fetch` 로 업로드·삭제 |
| `be/src/clients/pinata/pinata.module.ts` | 모듈 팩토리 |
| `be/src/common/config/env.schema.ts` | `PINATA_JWT` · `PINATA_TIMEOUT_MS` 추가 |
| `be/.env.example` | 두 값의 설명 |
| `…/http-pinata.adapter.spec.ts` · `…/pinata.module.spec.ts` | 테스트 |

### 3-1. 포트

```ts
/** 업로드 결과. cid 와 id 를 **함께** 들고 다닌다 — 하나만 쥐면 정리를 못 한다. */
export interface PinnedFile {
  /** 컨트랙트에 들어갈 값. `ipfs://` 접두사는 붙이지 않는다 */
  cid: string;
  /** 삭제에 필요한 Pinata 파일 id. **CID 로는 지울 수 없다** */
  id: string;
}

export interface PinataPort {
  upload(image: Uint8Array, fileName: string): Promise<PinnedFile>;
  /** 이미 없는 파일에도 안전하다(멱등). */
  remove(fileId: string): Promise<void>;
}
```

### 3-2. 업로드 — `network=public` 이 핵심이다

```ts
const form = new FormData();
form.append('file', new File([image], fileName, { type: 'image/png' }));
form.append('network', 'public');   // 🔴 빠뜨리면 업로드는 성공하는데 게이트웨이로 안 읽힌다
```

`POST https://uploads.pinata.cloud/v3/files`, `Authorization: Bearer <JWT>`.
응답 `data.cid` · `data.id` 를 꺼내 `PinnedFile` 로 돌려준다. **zod 로 검증한다** — AI 어댑터가
응답 형식 불일치를 따로 잡는 것과 같은 이유다(값을 쓰지 못하게 막는다).

### 3-3. 삭제 — 404 를 성공으로 본다

`DELETE https://api.pinata.cloud/v3/files/public/{id}`.

완료 기준 3 의 *"이미 지워진 파일에 대해 안전하다"* 를 **404 를 성공으로 처리**해 만족시킨다.
삭제는 *"그 파일이 없기를 바라는 것"* 이고, 이미 없으면 목적이 달성된 것이다. 경합 정리
경로에서 두 번 부를 수 있다는 점도 같은 결론을 가리킨다.

### 3-4. 🔴 JWT 를 메시지에 넣지 않는다

- 토큰은 **`Authorization` 헤더에만** 쓴다. 어댑터가 필드로 들고 있고 어디에도 찍지 않는다
- 오류 메시지에 `init` · `headers` · `request` 를 **넣지 않는다**
- 응답 본문은 잘라서 싣되(AI 와 같은 방식), **요청 쪽은 URL 과 상태 코드만** 싣는다
- 테스트로 못 박는다 — *"던져진 메시지에 토큰 문자열이 들어 있지 않다"*

### 3-5. env

```ts
PINATA_JWT: z.string().min(1).optional(),
PINATA_TIMEOUT_MS: z.coerce.number().int().default(30000),
```

**`.optional()` 로 둔다.** 필수로 하면 JWT 가 없는 모든 로컬·CI 부팅이 즉시 깨진다. 지금 이
포트를 부르는 쪽이 없으므로 모듈이 조립되지도 않는다. 모듈 팩토리에서 없으면 던져,
**실제로 쓰는 순간에만** 실패하게 한다 (`AiModule` 이 `AI_BASE_URL` 에 하는 것과 같다).

---

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| 1. 업로드가 `network=public` 으로 나간다 | 목 `fetch` 가 받은 `FormData` 에서 `network` 값을 꺼내 단언 (완료 기준 1) |
| 2. `cid` 와 `id` 를 함께 돌려준다 | 응답 목을 주고 반환값 단언 (완료 기준 2) |
| 3. 삭제가 DELETE 로 그 id 에 나간다 | URL·메서드 단언 |
| 4. 404 에 던지지 않는다 | 404 응답 목 → `resolves` (완료 기준 3) |
| 5. 그 외 실패는 던진다 | 500 목 → `rejects` |
| 6. 🔴 메시지에 토큰이 없다 | 실패 목으로 던지게 하고 `expect(message).not.toContain(JWT)` (완료 기준 4) |
| 7. 타임아웃이 걸려 있다 | `init.signal` 이 있는지 단언 |
| 8. 외부 호출 0건 | `jest.spyOn(globalThis,'fetch')` 로 전부 가로챈다 (완료 기준 5) |
| 9. 모듈 배선 | `PINATA_JWT` 없으면 팩토리가 던진다 |
| 10. 회귀·정적검사 | `npx jest` (be 전체) · MR 직전 `pnpm lint` · `pnpm typecheck` 각 1회 |

**테스트를 먼저 쓴다.**

---

## 5. 하지 않을 것

- **Pinata SDK(`pinata` npm)를 도입하지 않는다.** 호출이 둘뿐이고 문서가 요청·응답을 이미
  고정했다. 새 의존성의 값이 없다 (CLAUDE.md §3).
- **재시도·백오프를 넣지 않는다.** 문서가 *"같은 바이트는 항상 같은 CID 라 재시도가 안전하다"*
  고 적었지만, **언제 재시도할지는 파이프라인이 정한다.**
- **`nft_mints` 를 읽거나 쓰지 않는다.** 이 클라이언트는 DB 를 모른다.
- **열람(게이트웨이 URL 조립)을 만들지 않는다.** 문서 §6 이 **FE 가 한다**고 못 박았다.
- **한도(500개) 감시를 만들지 않는다.**
- **목 어댑터를 만들지 않는다** (→ §7-2).
- **기존 클라이언트를 건드리지 않는다.**

---

## 6. 함정과 대응

| 함정 | 왜 위험한가 | 대응 |
|---|---|---|
| **`network=public` 을 빠뜨린다** | 기본값이 `private` 이라 **업로드는 성공하는데** 게이트웨이로 안 읽힌다. 화면에서야 드러난다 | 테스트가 `FormData` 의 `network` 값을 직접 꺼내 단언한다. 이 한 줄이 완료 기준 1 이다 |
| **응답에서 `id` 를 안 챙긴다** | CID 로는 못 지운다 → 경합 정리 불가 → 무료 한도가 쓰레기로 찬다 | 포트 타입이 `{ cid, id }` 를 **함께** 요구한다. 하나만 돌려줄 수 없다 |
| **오류에 요청 객체를 싣는다** | `init`·`headers` 를 문자열화하면 **토큰이 로그로 샌다** | 메시지에 URL·상태·응답 본문만. 테스트로 못 박는다 |
| **404 를 실패로 본다** | 경합 정리에서 두 번 부르면 두 번째가 터진다 | 404 를 성공으로 처리 |
| **모든 오류를 404 처럼 삼킨다** | 401(토큰 만료)·429(한도)가 조용히 넘어가면 **정리가 안 되는 줄 모른다** | 404 **만** 성공. 나머지는 던진다 |
| **타임아웃을 AI 값에서 빌려 온다** | 업로드는 수 MB 전송이라 성격이 다르다 | `PINATA_TIMEOUT_MS` 를 따로 둔다 |
| **`File`·`FormData` 가 없다고 가정한다** | 구버전 Node 이야기다 | Node 22 고정이라 전역으로 있다. 폴리필·의존성 불필요 |
| **JWT 를 `.env.example` 에 실제 값으로 적는다** | 저장소에 비밀값이 박힌다 | 빈 값 + 발급 절차 주석만 |

---

## 7. 열린 질문

### 7-1. 🔴 팀 Pinata 계정과 JWT 가 발급되어 있는가 (티켓의 전제)

저장소에 `PINATA` 문자열이 **0건**이다. 발급 여부에 따라 이 티켓의 결말이 갈린다.

| | 결과 |
|---|---|
| **발급됨** | 구현 + 목 테스트 + **실제 업로드 1회 수동 확인**까지 한다. `network=public` 누락 같은 실수는 실제로 올려 봐야 드러난다 |
| **미발급** | 구현 + 목 테스트까지만 된다. **"한 번도 진짜로 안 올려본 클라이언트"** 가 되고, 결과 문서에 그 사실을 남긴다 |

**미발급이어도 착수는 가능하다** — 완료 기준 5 가 *"외부 호출을 막은 상태에서 도는 테스트"* 라
목 테스트가 정본이다. 다만 위험이 남는다는 것을 알고 가는 것과 모르고 가는 것은 다르다.

### 7-2. 목 어댑터(`PINATA_ADAPTER` 스위치)를 둘까 🟡

`AI_ADAPTER` · `CHAIN_ADAPTER` 처럼 `http` / `mock` 을 고르게 할 수 있다.

**제안: 두지 않는다.** 지금 이 포트를 부르는 쪽이 없어 목이 해결할 문제가 아직 없고,
CLAUDE.md §2-2 의 *"요청받지 않은 유연성을 만들지 않는다"* 에 걸린다. 파이프라인 티켓이
**JWT 없이 로컬에서 돌려야 한다**고 판단하면 그때 붙이는 것이 맞다. 다만 두 선례가 모두 그
스위치를 갖고 있어서, 일관성을 이유로 지금 넣자는 판단도 가능하다.

### 7-3. `PINATA_TIMEOUT_MS` 기본값을 30초로 할까 🟢

이미지가 2MB 안팎이고 업로드는 한 번뿐이다. 기존 값들의 눈금은 `AI_TIMEOUT_MS` 15초 ·
`AI_SCHEDULE_TIMEOUT_MS` 35초 · `AI_RECAP_TIMEOUT_MS` 70초다. **30초를 제안한다** —
실측이 없으니 넉넉한 쪽으로 잡고, 파이프라인이 붙은 뒤 조정한다.

---

> ⛔ **여기서 멈춘다.** §7-1 의 답을 받은 뒤 테스트부터 쓴다.
