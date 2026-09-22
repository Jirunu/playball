# S15P21A503-854 · 카드 이미지 열람을 리다이렉트 API 하나로 분리한다

| | |
|---|---|
| 티켓 | [S15P21A503-854](https://ssafy.atlassian.net/browse/S15P21A503-854) · 작업 · `BE` `FE` · Medium · SP 2 |
| 브랜치 | `feature/S15P21A503-854-nft-image-redirect` (`develop` @ `67cddb92`, 2026-09-22) |
| 담당 | 이예준 |
| 상위 에픽 | [S15P21A503-698](https://ssafy.atlassian.net/browse/S15P21A503-698) `[DEV-블록체인] 카드 NFT 발행` |
| 관련 | [-716](https://ssafy.atlassian.net/browse/S15P21A503-716) (Pinata 클라이언트) · [-830](https://ssafy.atlassian.net/browse/S15P21A503-830)·[-832](https://ssafy.atlassian.net/browse/S15P21A503-832) (프로필 사진 CID) · [-831](https://ssafy.atlassian.net/browse/S15P21A503-831) (헤더 아바타) · [-704](https://ssafy.atlassian.net/browse/S15P21A503-704) (`ipfs.io` 429 실측) · [ADR-0014](../../adr/0014-nft-image-pin-on-mint.md) |

> **BE·FE 를 함께 다룬다.** 티켓 하나에 양쪽이 들어 있어 문서도 하나다. BE 는 §4, FE 는 §5.

**완료 기준**

1. `GET /api/v1/nft-images/{cid}` 가 인증 없이 게이트웨이 열람 주소로 **302** 를 낸다
2. `IPFS_GATEWAY_BASE_URL` 을 바꾸고 백엔드를 재시작하면 리다이렉트 대상이 따라 바뀐다
3. **카드 조회·프로필 조회 응답에는 이미지 URL 이 없다** — CID 만 싣는다
4. 화면 코드에 IPFS 게이트웨이 주소가 없다 (목 어댑터 제외)

---

## 0. 설계가 두 번 바뀌었다 — 기록

| 차수 | 안 | 왜 접었나 |
|---|---|---|
| 1 | **BE 이미지 프록시** (서버가 바이트를 대신 받아 전달) | 이미지를 감추지 못한다(§1). 5MB 트래픽이 우리 컨테이너로 옮겨 와 **가용성이 나빠진다** |
| 2 | **`GET /config`** 로 게이트웨이 주소만 주고 화면이 조립 | 화면이 조립하면 **재렌더 함정**이 생긴다(§5-0). 구현·검증까지 마친 뒤 접었다 |
| 3 | **응답에 `imageUrl` 을 함께 싣기** | 구현·검증까지 마쳤으나, *"카드·프로필 조회에 이미지가 섞여 있다"* 는 지적을 받았다 |
| **4 (채택)** | **리다이렉트 API 로 분리** | 응답은 CID 만 싣고, 표시는 `GET /nft-images/{cid}` 가 맡는다 |

커밋 전이라 되돌리는 비용이 없었다. 2·3 안의 산출물 중 **env 키와 조립 순수함수는 그대로
쓰인다** — 바뀐 것은 *"조립한 결과를 어디에 태우는가"* 뿐이다.

### 왜 (가) 대신 리다이렉트인가

*"URL 만 주는 API"* 는 두 모양이 가능했다.

- **(가) JSON 으로 URL 을 주는 API** — 화면은 기존 응답에서 CID 를 받고, **거기에 요청을 하나
  더** 보내 문자열 이어붙이기 결과를 받아 온다. **결합은 그대로 남고 왕복만 는다.**
- **(나) 리다이렉트** — 화면이 `<img src>` 에 우리 경로를 넣으면 브라우저가 알아서 따라간다.
  **JS 왕복이 없고** 응답에서 URL 을 완전히 뺄 수 있다.

(나)를 택했다.

---

## 1. 왜 이 작업이 필요한가

**게이트웨이가 죽으면 손쓸 방법이 없었다.**

주소가 화면 소스의 상수였다(`fe/src/features/nft-cards/lib/ipfsGateway.ts`). 화면 값을
바꾸려면 **번들을 다시 빌드해서 다시 배포**해야 한다 — 시연 중에 할 수 있는 일이 아니다.
`gateway.pinata.cloud` 는 공용 서버라 속도 제한이 우리 통제 밖이고,
[-704](https://ssafy.atlassian.net/browse/S15P21A503-704) 가 다른 게이트웨이에서 429 를 실측했다.

**백엔드 환경변수는 다르다.** 배포에서 백엔드는 `env_file` 로 환경을 받으므로
([`infra/compose/compose.yml`](../../../infra/compose/compose.yml)) 서버 env 한 줄을 고치고
**백엔드 컨테이너만 재시작**하면 값이 바뀐다.

### ⚠️ 보안 대책이 아니다

논의의 출발점은 *"게이트웨이 노출이 취약점"* 이었고 첫 요청은 **프록시**였다. 만들지 않는다.

이미지는 `network=public` 으로 올라가고
([`http-pinata.adapter.ts:71`](../../../be/src/clients/pinata/adapters/http-pinata.adapter.ts))
CID 는 [`PlayerCard.sol` 의 `tokenURI()`](../../../contracts/contracts/PlayerCard.sol) 가
공개한다. **누구나 컨트랙트를 읽어 아무 게이트웨이로나 원본을 가져갈 수 있다.**

**리다이렉트는 프록시와 다르다.** 바이트를 나르지 않고 헤더만 낸다 — 5MB 이미지
([`NFT_IMAGE_MAX_BYTES`](../../../be/src/modules/nft/nft-image-upload.ts))를 대신 받아 주는
것과 위험이 비교되지 않는다. **이 티켓이 얻는 것은 가용성이다.**

---

## 2. 현재 상태

| 자리 | 지금 |
|---|---|
| CID 를 내려주는 응답 | `NftMintStatusResponseDto.imageCid` · `MyProfileResponseDto.profileImageCid` |
| 조립 | 화면의 `ipfsImageUrl(cid)` — 호출부 3곳 (`AppHeader` · `MyNftCardPage` ×2) |
| 게이트웨이 주소 | 화면 상수 `GATEWAY = 'https://gateway.pinata.cloud'` |
| 카드 상태 조회 | **5초 폴링** ([`STATUS_POLL_INTERVAL_MS`](../../../fe/src/features/nft-cards/model/types.ts)) |
| 프로필 조회 | 이메일·전화·주소를 싣는다. 폴링용으로 `/balance` 를 **따로 판** 이력이 있다 |
| CID 가 표시 말고도 쓰이는 곳 | 프로필 사진 설정이 CID 를 받는다 · `MintNftResponseDto.cid` 는 **EIP-712 서명 대상** |
| FE 테스트 | 🔴 **없다.** vitest·jest 미설치, 테스트 파일 0개 |
| 전역 응답 봉투 | `ResponseInterceptor` 가 **예외 없이** `{ success, data }` 로 감싼다 |

---

## 3. 무엇을 만들 것인가

```text
be/.env (운영: APP_ENV_FILE)
   IPFS_GATEWAY_BASE_URL=https://gateway.pinata.cloud
        │
        ▼
  env.schema.ts (zod · url · default)
        │
        ▼
  GET /api/v1/nft-images/{cid}     @Public()
        │   302 Location: https://gateway…/ipfs/{cid}
        │   Cache-Control: public, max-age=300
────────┼────────────────────────────────────────
        ▼
  <img src="{apiBase}/api/v1/nft-images/{cid}">
        │
        └─▶ 브라우저가 게이트웨이에서 바이트를 받는다 (서버를 지나지 않는다)
```

**카드·프로필 응답은 건드리지 않는다.** CID 만 그대로 싣는다.

---

## 4. BE

| 파일 | 변경 |
|---|---|
| `common/config/env.schema.ts` | `IPFS_GATEWAY_BASE_URL` 추가 (`z.string().url()` + 기본값) |
| `common/config/env.schema.spec.ts` | 기본값·URL 형식 2건 |
| `.env.example` | 같은 키 + 왜 BE 가 드는지 |
| `common/ipfs/ipfs-image-url.ts` | 🆕 `ipfsImageUrl(baseUrl, cid)` 순수함수 + 오버로드 |
| `common/ipfs/ipfs-image-url.spec.ts` | 🆕 유닛 6건 |
| `modules/nft/nft-images.controller.ts` | 🆕 302 리다이렉트 |
| `modules/nft/nft-images.controller.spec.ts` | 🆕 유닛 10건 |
| `modules/nft/nft.module.ts` | 컨트롤러 등록 |
| 두 DTO 주석 | 새 엔드포인트를 가리키게 |

### 4-1. 🔴 `@Public()` 은 선택이 아니다

**`<img src>` 는 `Authorization` 헤더를 보낼 수 없다.** 우리 인증은 Bearer 토큰이므로, 이
라우트가 잠겨 있으면 **카드 이미지가 한 장도 안 뜬다.** 공개해도 잃는 것은 없다 — 알려 주는
것이 *"누구나 컨트랙트에서 알아낼 수 있는 것"* 뿐이다.

### 4-2. 🔴 CID 검증이 보안 장치다

이 값이 **`Location` 헤더에 들어간다.** 검사 없이 통과시키면 **헤더 인젝션**(CR·LF)과
**경로 조작**(`../`)이 열린다. *"위험한 문자를 막는다"* 가 아니라 **"영숫자만 허용한다"** 로
짠다 — 막을 목록을 세는 방식은 빠뜨린 하나가 곧 구멍이다.

길이는 40~100. 상한은 `schema.prisma` 의 `imageCid VarChar(100)` 과 같다.

### 4-3. 🔴 `@Res()` 를 쓴다 — 다른 방법이 없다

`ResponseInterceptor` 가 전역이고 예외가 없어 반환값을 `{ success, data }` 로 감싼다.
Nest 의 `@Redirect()` 는 **인터셉터를 지난 값**에서 `url` 을 찾으므로 봉투 안의 `url` 을
보지 못하고 **리다이렉트가 조용히 실패한다.**

[`generated-image.response.dto.ts`](../../../be/src/modules/nft/dto/generated-image.response.dto.ts)
가 같은 제약을 만나 data URI 를 택하면서 *"`@Res()` 는 응답 계약에 구멍을 내는 변경"* 이라고
적어 뒀다. 여기서 쓰는 이유는 **리다이렉트가 애초에 JSON 응답이 아니기 때문**이다 — 봉투로
감쌀 본문이 없다. 저쪽은 봉투 안에 담을 표현(data URI)이 있었지만 302 에는 없다.

⚠️ **이 라우트 하나에 한정한다.** JSON 을 돌려주는 자리에 퍼뜨리면 응답 계약이 무너진다.

### 4-4. 캐시는 302 + `max-age=300`

길게 잡으면 요청이 줄지만 **게이트웨이를 갈아끼워도 이미 본 사용자는 옛 주소로 간다** — 이
엔드포인트의 존재 이유가 교체라 그 지연이 곧 기능 상실이다. 🔴 **`301` 은 금지** (브라우저가
무기한 기억한다).

### 4-5. 건드리지 않는 것

- **카드·프로필 응답 본문** — CID 만 싣는 지금 모양 그대로
- **`MintNftResponseDto.cid`** — EIP-712 서명 대상. URL 로 바꾸면 **온체인 검증이 깨진다**
- **DB 컬럼** — 여전히 CID 만 저장한다 ([-832](https://ssafy.atlassian.net/browse/S15P21A503-832) 결정)
- **`PinataPort`** — 열람은 이 포트가 하지 않는다

---

## 5. FE

### 5-0. 왜 화면이 게이트웨이를 알면 안 되나

2차 안(주소만 주고 화면이 조립)을 접은 이유다. 화면이 조립하려면 주소를 **부팅 때 따로 받아
와** 모듈 변수에 넣어야 하는데, **모듈 변수는 React 상태가 아니다.**

```text
① 앱 마운트, 설정 조회 시작
② 아바타가 폴백(= 죽은 게이트웨이)으로 렌더 → 이미지 실패
③ 설정 도착, 모듈 변수는 새 주소로 바뀜
④ 아무도 다시 그리지 않음 → 화면은 깨진 채로 남음
```

**게이트웨이가 죽은 상황이 정확히 이 티켓이 대비하려는 상황**인데 거기서 안 듣는다.

리다이렉트 경로는 이 문제가 **없다.** `{apiBase}/api/v1/nft-images/{cid}` 는 빌드 시점에
고정된 값이라 부팅 조회도, 폴백도, 재렌더 장치도 필요 없다.

### 5-1. 변경

| 파일 | 변경 |
|---|---|
| `features/nft-cards/lib/ipfsGateway.ts` | **삭제** |
| `features/nft-cards/lib/nftImageUrl.ts` | 🆕 `nftImageUrl(cid)` — 우리 서버 경로 |
| `features/nft-cards/index.ts` | 내보내기 이름 교체 |
| `app/api/client.ts` | `apiBaseUrl` 내보내기 |
| `app/components/AppHeader.tsx` · `MyNftCardPage.tsx` | 호출 이름만 교체 |

**타입·파서·목 어댑터는 건드리지 않는다.** 응답 계약이 안 바뀌기 때문이다 — 3차 안 대비
가장 큰 이득이다.

### 5-2. 🔴 `apiBaseUrl` 을 붙여야 한다

`fe/.env` 의 `VITE_API_BASE_URL=http://localhost:3000` 이라 백엔드가 **다른 오리진**이다.
상대 경로만 쓰면 프런트 서버(5173)로 가서 404 가 된다. `client.ts` 가 들고 있는 값을
내보내 같은 베이스를 쓴다 — 그 파일이 도메인 경로를 모른다는 규칙은 그대로다.

---

## 6. 함정과 대응

| 함정 | 왜 위험한가 | 대응 |
|---|---|---|
| `@Public()` 누락 | `<img>` 가 토큰을 못 보내 **모든 카드 이미지가 401** | 유닛이 메타데이터를 단정 |
| `@Redirect()` 사용 | 전역 봉투에 `url` 이 묻혀 **조용히 실패** | `@Res()` (§4-3) + 실기동 확인 |
| CID 검증 누락 | 헤더 인젝션·경로 조작 | 영숫자 화이트리스트 + 유닛 7건 |
| `301` 사용 | 게이트웨이를 **영영 못 바꾼다** | 302 + `max-age=300` |
| 캐시 헤더 누락 | 302 는 기본 비캐시 — 이미지마다 서버를 탄다 | `Cache-Control` 단정 |
| `apiBaseUrl` 누락 | 개발에서 프런트 서버로 가 404 | §5-2 |
| 기본값 없이 env 추가 | `.env.test` 에 키가 없어 **e2e 부팅이 깨진다** | `.default()` 필수 |
| 끝에 `/` 가 붙은 env 값 | `//ipfs/<cid>` | 조립 함수가 벗긴다 + 유닛 |

---

## 7. 검증

| # | 무엇 | 방법 | 자동? |
|---|---|---|---|
| 1 | 조립 함수 | `common/ipfs/ipfs-image-url.spec.ts` | ✅ CI |
| 2 | 302 · 캐시 헤더 · CID 거절 · `@Public()` | `nft-images.controller.spec.ts` | ✅ CI |
| 3 | env 기본값·형식 | `env.schema.spec.ts` | ✅ CI |
| 4 | **봉투 우회가 실제로 되는가** | 서버 기동 + `curl -i` | ❌ 수동 (가장 중요) |
| 5 | env 를 바꾸면 Location 이 바뀐다 | 같은 기동에서 확인 | ❌ 수동 |
| 6 | 화면에 게이트웨이 주소 없음 | `grep -rn "gateway.pinata\|ipfsGateway" fe/src` | ❌ 수동 |
| 7 | 카드·아바타가 뜬다 | `pnpm fe:dev` 눈 확인 | ❌ 수동 (FE 테스트 없음) |
| 8 | 정적 검사 | `pnpm lint` · `pnpm typecheck` · `pnpm depcruise` | — |

> **4번이 이번 설계의 핵심 위험이다.** 유닛은 컨트롤러 메서드만 보므로 인터셉터와의 상호작용을
> 확인하지 못한다. 반드시 실제로 띄워 본다.

---

## 8. 하지 않을 것

- **BE 이미지 프록시** — 바이트를 나르지 않는다 (§1)
- **`GET /config` 설정 엔드포인트** — 2차 안. 접었다 (§0)
- **응답 DTO 에 `imageUrl` 싣기** — 3차 안. 이번 티켓이 **되돌리는 대상**이다
- **`network=private` 전환** — ADR-0014 를 뒤집는 별도 논의
- **FE 테스트 프레임워크 도입** — 범위 밖. 없다는 사실만 기록한다

---

## 9. 열린 질문

1. **운영 env(`APP_ENV_FILE`)에 키를 넣는 것은 누가 하는가?** 저장소 밖이라 이 MR 로 닿지
   않는다. 안 넣어도 기본값으로 **정상 동작하기 때문에 빠뜨려도 증상이 없다.** 인프라
   담당자에게 전달이 필요하다.
2. [`docs/pinata_integration.md` §6](../../pinata_integration.md) 이 *"게이트웨이 변환은 FE 가
   한다"* 고 적혀 있어 이제 사실과 다르다. **범위 밖이라 고치지 않고 보고만 한다.**
