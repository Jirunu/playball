# S15P21A503-854 · 카드 이미지 열람을 리다이렉트 API 하나로 분리한다 (결과)

| | |
|---|---|
| 티켓 | [S15P21A503-854](https://ssafy.atlassian.net/browse/S15P21A503-854) · 작업 · `BE` `FE` · Medium · SP 2 |
| 브랜치 | `feature/S15P21A503-854-nft-image-redirect` (`develop` @ `67cddb92`) |
| 계획서 | [`docs/plan/backend/S15P21A503-854-nft-image-redirect.md`](../../plan/backend/S15P21A503-854-nft-image-redirect.md) |
| 결과 | **카드 이미지를 보여 주는 일을 엔드포인트 하나로 떼어냈다.** `GET /api/v1/nft-images/{cid}` 가 IPFS 게이트웨이로 302 를 낸다. 카드·프로필 조회 응답은 건드리지 않았고, 화면은 게이트웨이 주소를 모른다. 게이트웨이를 바꾸려면 서버 env 한 줄을 고치고 백엔드만 재시작하면 된다. |

---

## 0. 개념 정리

이 프로젝트를 처음 보는 사람을 위해 넷만 먼저 잡는다.

| 말 | 뜻 |
|---|---|
| **IPFS** | 파일을 "내용의 해시" 로 부르는 분산 저장망. NFT 카드 이미지를 여기 둔다 |
| **CID** | 그 해시(`bafkrei…`). **우리 DB·컨트랙트가 저장하는 값** |
| **게이트웨이** | IPFS 를 모르는 브라우저 대신 파일을 꺼내 주는 평범한 웹 서버 |
| **리다이렉트(302)** | *"그건 내가 아니라 저기 있다"* 고 알려 주는 HTTP 응답. 브라우저가 알아서 따라간다 |

**이미지가 화면에 뜨는 경로**는 이렇게 바뀌었다.

```text
[이전]  화면이 게이트웨이 주소 상수를 들고 직접 조립
        <img src="https://gateway.pinata.cloud/ipfs/bafkrei…">

[지금]  화면은 우리 서버 경로만 안다
        <img src="http://localhost:3000/api/v1/nft-images/bafkrei…">
                          │
                          ▼  302 Location: https://gateway.pinata.cloud/ipfs/bafkrei…
                          │
        브라우저가 게이트웨이에서 바이트를 받는다  ← 우리 서버를 지나지 않는다
```

🔴 **서버가 이미지를 날라 주는 것이 아니다.** 주소를 알려 주는 헤더만 낸다. 실제 바이트는
브라우저가 게이트웨이에서 직접 받는다 — **프록시가 아니다.**

---

## 1. 왜 이렇게 했나

### 1-1. 게이트웨이가 죽으면 손쓸 방법이 없었다

주소가 화면 소스의 상수였다. 화면 값을 바꾸려면 **번들을 다시 빌드해서 다시 배포**해야 하는데,
시연 도중에 할 수 있는 일이 아니다. 우리가 쓰는 `gateway.pinata.cloud` 는 공용 서버라 속도
제한(429)이 통제 밖이고, [-704](https://ssafy.atlassian.net/browse/S15P21A503-704) 가 다른
게이트웨이에서 실제로 429 를 관측했다.

백엔드는 `env_file` 로 환경을 받으므로
([`infra/compose/compose.yml`](../../../infra/compose/compose.yml)), 서버 파일 한 줄을 고치고
**백엔드 컨테이너만 재시작**하면 값이 바뀐다.

### 1-2. 조회 응답에 표시용 값을 섞지 않는다

카드 상태 조회는 **5초마다 폴링**되고([`STATUS_POLL_INTERVAL_MS`](../../../fe/src/features/nft-cards/model/types.ts))
프로필 조회는 이메일·전화·주소를 싣는다(폴링용으로 `/balance` 를 **따로 판** 이력이 있다).
표시용 URL 을 그 응답들에 얹으면 관심사가 섞인다. **이미지를 보여 주는 일은 자기 엔드포인트를
갖는다.**

### 1-3. ⚠️ 보안 대책이 아니다 — 가장 오해하기 쉬운 부분

논의의 출발점은 *"게이트웨이 노출이 취약점 아니냐"* 였고 첫 요청은 **서버가 이미지 파일을
대신 받아다 주는 API**(프록시)였다. 만들지 않았다.

- 이미지는 `network=public` 으로 올라간다 ([`http-pinata.adapter.ts:71`](../../../be/src/clients/pinata/adapters/http-pinata.adapter.ts))
- CID 는 [`PlayerCard.sol` 의 `tokenURI()`](../../../contracts/contracts/PlayerCard.sol) 가 공개한다

즉 **공격자는 컨트랙트에서 CID 를 읽어 아무 게이트웨이로나 원본을 가져갈 수 있다.** 프록시는
문을 닫는 게 아니라 하나 더 여는 것이고, 새 문이 더 약하다 — 5MB 이미지
([`NFT_IMAGE_MAX_BYTES`](../../../be/src/modules/nft/nft-image-upload.ts)) 트래픽을 Pinata CDN
대신 우리 컨테이너가 받는다.

**리다이렉트는 다르다.** 바이트를 나르지 않고 200바이트 헤더만 낸다. 얻는 것은 **가용성**이고,
보안 상태는 변경 전후로 똑같다.

---

## 2. 구조

### 2-1. 파일

```text
be/
├─ .env.example                                 (수정)  키 설명
└─ src/
   ├─ common/
   │  ├─ config/env.schema.ts                   (수정)  IPFS_GATEWAY_BASE_URL
   │  ├─ config/env.schema.spec.ts              (수정)  기본값·형식 2건
   │  └─ ipfs/
   │     ├─ ipfs-image-url.ts                   🆕 조립 순수함수
   │     └─ ipfs-image-url.spec.ts              🆕 유닛 6건
   └─ modules/
      ├─ nft/
      │  ├─ nft-images.controller.ts            🆕 302 리다이렉트
      │  ├─ nft-images.controller.spec.ts       🆕 유닛 10건
      │  ├─ nft.module.ts                       (수정)  컨트롤러 등록
      │  └─ dto/nft-mint-status.response.dto.ts (수정)  🔴 주석만
      └─ users/dto/my-profile.response.dto.ts   (수정)  🔴 주석만

fe/src/
├─ app/
│  ├─ api/client.ts                             (수정)  apiBaseUrl 내보내기
│  └─ components/AppHeader.tsx                  (수정)  호출 이름
└─ features/
   ├─ auth/model/types.ts                       (수정)  🔴 주석만
   └─ nft-cards/
      ├─ lib/ipfsGateway.ts                     🗑️ 삭제
      ├─ lib/nftImageUrl.ts                     🆕 우리 서버 경로 조립
      ├─ index.ts                               (수정)  내보내기 이름
      └─ components/MyNftCardPage.tsx           (수정)  호출 이름
```

### 2-2. 🔴 응답 계약은 하나도 안 바뀌었다

`NftMintStatusResponseDto` · `MyProfileResponseDto` 는 **주석만** 바뀌었다. 필드도 타입도
그대로다. 그래서 FE 의 타입·파서·목 어댑터도 손대지 않았다.

| 값 | 쓰임 |
|---|---|
| `imageCid` · `profileImageCid` | 기존 그대로. **표시**에도 쓰고(이 CID 로 경로를 만든다) **쓰기**에도 쓴다(프로필 사진 설정이 CID 를 받는다) |

DB 도 여전히 CID 만 저장한다 — [-832](https://ssafy.atlassian.net/browse/S15P21A503-832) 가
*"URL 을 저장하면 게이트웨이를 바꿀 때 모든 행을 마이그레이션해야 한다"* 고 한 결정 그대로다.

---

## 3. 코드 — 무엇을 왜

### 3-1. `nft-images.controller.ts` — 이 티켓의 본체

세 가지가 서로 맞물려 있다.

**① `@Public()` 은 선택이 아니다**

**`<img src>` 는 `Authorization` 헤더를 보낼 수 없다.** 우리 인증은 Bearer 토큰이므로, 이
라우트가 잠겨 있으면 **카드 이미지가 한 장도 안 뜬다.** 공개해도 잃는 것이 없다 — 알려 주는
것이 *"누구나 컨트랙트에서 알아낼 수 있는 것"* 뿐이다.

**② CID 검증이 보안 장치다**

```ts
const CID_PATTERN = /^[A-Za-z0-9]{40,100}$/;
```

이 값이 **`Location` 헤더에 들어간다.** 검사 없이 통과시키면 **헤더 인젝션**(CR·LF 로 응답
헤더를 쪼갬)과 **경로 조작**(`../`)이 열린다. 그래서 *"위험한 문자를 막는다"* 가 아니라
**"영숫자만 허용한다"** 로 짰다 — 막을 목록을 세는 방식은 빠뜨린 하나가 곧 구멍이다.
상한 100 은 `schema.prisma` 의 `imageCid VarChar(100)` 과 같다.

**③ `@Res()` 를 쓸 수밖에 없었다**

`ResponseInterceptor` 가 전역이고 예외가 없어 반환값을 `{ success, data }` 로 감싼다.
Nest 의 `@Redirect()` 는 **인터셉터를 지난 값**에서 `url` 을 찾으므로, 봉투 안으로 들어간
`url` 을 보지 못하고 **리다이렉트가 조용히 실패한다.**

[`generated-image.response.dto.ts`](../../../be/src/modules/nft/dto/generated-image.response.dto.ts)
가 같은 제약을 만나 data URI 를 택하면서 *"`@Res()` 는 응답 계약에 구멍을 내는 변경"* 이라고
적어 뒀다. 여기서 쓴 이유는 **리다이렉트가 애초에 JSON 응답이 아니기 때문**이다 — 봉투로
감쌀 본문이 없다. 저쪽은 봉투 안에 담을 표현이 있었지만 302 에는 없다. **이 라우트 하나에
한정한다**고 주석에 못 박았다.

### 3-2. 캐시 — 302 + `max-age=300`

두 요구가 반대 방향이다. 길게 잡으면 요청이 줄지만 **게이트웨이를 갈아끼워도 이미 본 사용자는
옛 주소로 간다.** 이 엔드포인트의 존재 이유가 교체라 그 지연이 곧 기능 상실이다. 5분은 교체가
**한 번의 새로고침 안쪽**에 반영되게 하면서 같은 세션의 반복 렌더를 흡수하는 값이다.

🔴 **`301` 은 금지다.** 영구 리다이렉트는 브라우저가 무기한 기억해서 게이트웨이를 영영 못
바꾸게 된다.

### 3-3. FE — `nftImageUrl(cid)`

`ipfsGateway.ts` 를 지우고 같은 자리에 새 함수를 뒀다. 하는 일은 **우리 서버 경로 조립**이다.

🔴 **`apiBaseUrl` 을 붙이는 것이 중요하다.** `fe/.env` 의
`VITE_API_BASE_URL=http://localhost:3000` 이라 백엔드가 **다른 오리진**이다. 상대 경로만 쓰면
프런트 서버(5173)로 가서 404 가 된다. `client.ts` 가 들고 있던 값을 내보내 같은 베이스를
쓰게 했다 — 그 파일이 도메인 경로를 모른다는 규칙은 그대로다.

---

## 4. 설계가 세 번 바뀌었다 — 왜 지금 모양인가

| 차수 | 안 | 어디까지 갔나 | 왜 접었나 |
|---|---|---|---|
| 1 | BE 이미지 **프록시** | 착수 전 | 이미지를 감추지 못하고(§1-3) 5MB 트래픽이 우리 컨테이너로 온다 |
| 2 | **`GET /config`** 로 주소만 주고 화면이 조립 | **구현·검증 완료** | 화면이 조립하면 재렌더 함정이 생긴다(아래) |
| 3 | 응답에 **`imageUrl` 함께 싣기** | **구현·검증 완료** | *"카드·프로필 조회에 이미지가 섞여 있다"* 는 지적 |
| **4** | **리다이렉트 API 로 분리** | 채택 | — |

**2차 안의 함정**: `ipfsImageUrl` 이 모듈 변수를 읽는데 **모듈 변수는 React 상태가 아니다.**
설정이 늦게 도착하면 ① 아바타가 죽은 게이트웨이로 렌더 → ② 실패 → ③ 주소는 바뀌었지만
④ 아무도 다시 그리지 않음. **게이트웨이가 죽은 상황이 정확히 이 티켓이 대비하려던 상황**인데
거기서 안 들었다. 막으려면 서브트리 강제 재렌더 + 실패 래치 해제, 두 장치가 더 필요했다.

**4차 안에는 이 문제가 없다.** `{apiBase}/api/v1/nft-images/{cid}` 는 빌드 시점에 고정이라
부팅 조회도, 폴백도, 재렌더 장치도 필요 없다. 2·3차 안의 산출물 중 **env 키와 조립 순수함수는
그대로 살아남았다** — 바뀐 것은 조립 결과를 어디에 태우는가뿐이다.

커밋 전이라 되돌리는 비용은 없었다.

> **이 안의 대가**: 이미지마다 HTTP 요청이 2번이다(302 + 게이트웨이). `max-age=300` 으로
> 완화하지만 0 은 아니다. 그리고 우리 서버가 모든 이미지 조회 경로에 들어온다 — 바이트를
> 나르지 않으니 프록시와는 차원이 다르지만, 트래픽이 0 은 아니다.

---

## 5. 검증 결과

### 5-1. 실제로 돌린 것

| # | 무엇 | 명령 | 결과 |
|---|---|---|---|
| 1 | BE 유닛 전체 | `pnpm --filter be exec jest` | ✅ **87 suites / 1971 tests** |
| 2 | 조립 함수 · 리다이렉트 컨트롤러 | `jest src/common/ipfs src/modules/nft/nft-images` | ✅ 16/16 |
| 3 | 타입체크 | `pnpm typecheck` | ✅ be · fe · contracts · shared |
| 4 | 린트 | `pnpm lint` | ✅ (prettier 2건은 `--fix`, 순수 포맷만 바뀐 것 확인) |
| 5 | 모듈 경계 | `pnpm depcruise` | ✅ 위반 0 / 438 modules |
| 6 | **실기동 — 봉투 우회** | 서버 기동 후 `curl -i` | ✅ 아래 실출력 |
| 7 | 화면에 게이트웨이 흔적 | `grep -rn "ipfsGateway" fe/src be/src` | ✅ 없음 |

**6번이 이번 설계의 핵심 위험이었다.** 유닛은 컨트롤러 메서드만 보므로 전역 인터셉터와의
상호작용을 확인하지 못한다. `IPFS_GATEWAY_BASE_URL=https://verify-854.example.mypinata.cloud`
로 띄워 **토큰 없이** 호출한 실출력:

```text
HTTP/1.1 302 Found
Cache-Control: public, max-age=300
Location: https://verify-854.example.mypinata.cloud/ipfs/bafkreigectgq4icn5f2pon2ty7ri25ry46zwsg5ywgrlvnvslo375v6oo4
```

- **302 가 나온다** — 봉투에 먹히지 않았다
- **Location 이 env 값을 따른다** — 완료 기준 2
- **캐시 헤더가 붙는다** — 완료 기준대로 5분
- **토큰 없이 200 대가 나온다** — `@Public()` 이 먹는다

잘못된 CID 는 봉투에 담긴 오류로 떨어진다(오류는 JSON 이므로 봉투가 맞다):

```json
{"success":false,"error":{"code":"VALIDATION_FAILED","message":"이미지 주소가 올바르지 않습니다.","requestId":"…"}}
```

경로 조작(`../../health`)은 404 다 — Express 가 라우팅 전에 정규화한다.

### 5-2. 돌리지 못한 것 — 🔴 반드시 읽을 것

**브라우저에서 눈으로 하는 확인을 하지 못했다.** FE 에 **테스트 프레임워크가 없어서**
(`fe/package.json` 에 vitest·jest 없음, 테스트 파일 0개) 자동화할 수단도 없었다.

| 무엇 | 어떻게 확인하나 |
|---|---|
| `/card` 카드 이미지·헤더 아바타가 뜨는가 | `pnpm fe:dev` → 로그인 → `/card`. DevTools Network 에서 **302 → 게이트웨이 200** 두 줄이 보이면 정상 |
| CORS 가 리다이렉트를 막지 않는가 | 위와 같음. `<img>` 는 CORS 대상이 아니라 문제없을 것으로 보지만 **실제로 확인하지 않았다** |

두 번째가 이번 변경에서 가장 불확실한 지점이다. 실기동에서 `Access-Control-Allow-Origin:
http://localhost:5173` 헤더가 붙는 것은 확인했다.

---

## 6. 범위 밖이라 건드리지 않은 것

- **카드·프로필 응답 본문** — 필드 하나 안 늘렸다
- **`MintNftResponseDto.cid`** — EIP-712 서명 대상. URL 로 바꾸면 **온체인 검증이 깨진다**
- **DB 컬럼** — 여전히 CID 만 저장
- **`PinataPort`** — 열람은 이 포트가 하지 않는다
- **`network=private` 전환** — [ADR-0014](../../adr/0014-nft-image-pin-on-mint.md) 를 뒤집는 별도 논의

### 보고만 하고 고치지 않은 것

- [`docs/pinata_integration.md` §6](../../pinata_integration.md) 이 *"FE 가 `ipfs://<cid>` 를
  이 형태로 바꾼다"* 며 게이트웨이 변환을 화면 몫으로 적어 뒀다. **이제 사실과 다르다.**
  별도 문서 티켓이 필요하다
- `be/test/auth-guard.e2e-spec.ts` 의 *"공개 엔드포인트 다섯"* 주석이 실제 6개와 어긋나 있다
  (이 티켓 이전부터). 최종 변경분에 이 파일이 없어 그대로 뒀다

---

## 7. 남은 위험

1. 🔴 **운영 env 파일에 키를 넣지 않으면 이 티켓의 이득이 0 이다.** 저장소 밖(서버의
   `APP_ENV_FILE`)이라 이 MR 로 닿지 않는다. 안 넣어도 기본값으로 **정상 동작하기 때문에
   빠뜨려도 아무 증상이 없다** — 정작 갈아끼워야 하는 순간에야 알게 된다. **인프라 담당자에게
   전달이 필요하다.**
2. **브라우저 확인이 미실행이다** (§5-2). 특히 `<img>` 가 302 를 따라가는 실제 동작
3. **이미지마다 요청이 2번**이다. `max-age=300` 으로 줄이지만 0 은 아니고, 우리 서버가 모든
   이미지 조회 경로에 들어온다 (바이트는 나르지 않는다)
4. **`@Res()` 가 응답 계약의 예외다.** 이 라우트 하나에 한정한다고 주석에 적었지만, 강제하는
   장치는 없다. JSON 응답 자리에 퍼지면 봉투 계약이 무너진다
5. **e2e 를 추가하지 않았다.** 리다이렉트 동작은 실기동 `curl` 로 확인했고 유닛 10건이
   컨트롤러를 덮지만, **인터셉터와의 상호작용을 자동으로 지켜 주는 검사는 없다.** `@Redirect()`
   로 "개선" 하는 변경이 들어오면 조용히 깨진다
