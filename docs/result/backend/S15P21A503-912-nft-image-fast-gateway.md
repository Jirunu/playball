# S15P21A503-912 결과 · NFT 카드 이미지 로딩 시간을 단축했다

| | |
|---|---|
| 티켓 | [S15P21A503-912](https://ssafy.atlassian.net/browse/S15P21A503-912) · 작업 · `BE` `FE` · High · SP 3 |
| 브랜치 | `feature/S15P21A503-912-nft-image-fast-gateway` (`develop` @ `300fba81`) |
| 계획서 | [`docs/plan/backend/S15P21A503-912-nft-image-fast-gateway.md`](../../plan/backend/S15P21A503-912-nft-image-fast-gateway.md) |
| 결과 | 목록 카드 한 장이 **949KB · 5.08초 → 2KB · 0.37초** |

---

## 0. 먼저 알아야 할 것

| 말 | 뜻 |
|---|---|
| **CID** | IPFS 에 올린 파일의 **내용 해시**. 내용이 같으면 주소가 같고, 내용이 바뀌면 주소가 바뀐다 |
| **게이트웨이** | IPFS 파일을 평범한 HTTPS 로 꺼내 주는 중계 서버. **공용**(공유·무료)과 **전용**(계정 전용)이 있다 |
| **TTFB** | 요청을 보내고 **첫 바이트가 올 때까지**. 전송 시간과 별개인 "대기" 구간이다 |
| **리다이렉트 엔드포인트** | `GET /api/v1/nft-images/{cid}`. 우리 서버가 게이트웨이 주소로 **302** 만 낸다 ([-854](https://ssafy.atlassian.net/browse/S15P21A503-854)) |

## 1. 무엇이 문제였나 — 구간을 쪼개 쟀다

담당자가 *"NFT 가 처음 등록됐을 때 사진 가져오는 데 오래 걸린다"* 고 보고했다.

| 구간 | 시간 | 판정 |
|---|---|---|
| 우리 서버 302 | **0.06초** | 무관 |
| 공용 게이트웨이 TTFB | **3.4 ~ 7.0초** | 🔴 **여기가 전부** |
| 949KB 실제 전송 | 0.04초 | 무관 |

**전송량이 아니라 대기 시간**이라는 근거 셋을 잡았다.

1. **HEAD 요청도 5.6초** — 바이트를 0개 받는데도 그렇다
2. **255KB 이미지도 6.9초** — 크기와 무관하다
3. 응답이 `CF-Cache-Status: HIT` · `Age: 81226`(22시간)이었다 — **CDN 에 이미 있는 것을 꺼내 주면서도** 5초다

반복해도(4.0 / 5.4 / 6.1초), 동시 5건을 던져도(3.4~6.8초) 같았다. **공용 게이트웨이의 스로틀링**으로 결론지었다.

여기에 두 번째 낭비가 겹쳐 있었다 — **목록 카드는 48px 로 그리는데 949KB 원본을 통째로** 받고 있었다. 20행이면 18.1MB 다.

## 2. 구조 — 무엇을 어디서 고쳤나

```text
브라우저 <img src="…/api/v1/nft-images/{cid}?w=96">
   │
   ├─ FE  nftImageUrl(cid, width)            ← ② 선택 인자 추가
   │        CARD_IMAGE_WIDTH {sm,md,lg}      ← ② 폭 상수 (BE 허용 목록과 짝)
   │
   ├─ BE  NftImagesController                ← ③ ?w 를 허용 목록으로 거른다
   │        └─ ipfsImageUrl(base, cid, width)   ← ② 선택 인자 추가
   │
   └─ 302 → https://<전용>.mypinata.cloud/ipfs/{cid}?img-width=96&img-format=webp
                      ↑ ① 기본값 교체
```

```text
be/
├── src/common/config/env.schema.ts          ① 게이트웨이 기본값
├── src/common/ipfs/ipfs-image-url.ts        ② 선택 인자 width
├── src/common/ipfs/ipfs-image-url.spec.ts   + 3건
├── src/modules/nft/nft-images.controller.ts ③ ALLOWED_WIDTHS · ?w · Swagger
└── src/modules/nft/nft-images.controller.spec.ts  + 9건
fe/
├── src/features/nft-cards/lib/nftImageUrl.ts     ② 선택 인자 · CARD_IMAGE_WIDTH
├── src/features/nft-cards/index.ts               배럴 export
├── src/features/nft-cards/components/MyNftCardPage.tsx  주석만
├── src/features/rankings/lib/useCardImage.ts     폭을 받아 넘긴다
├── src/features/rankings/components/MemberCard.tsx   sm/lg
├── src/features/rankings/components/MemberAvatar.tsx imageWidth prop
├── src/features/rankings/components/Podium.tsx       1위 lg / 2·3위 md
└── src/app/components/AppHeader.tsx                  sm
docs/pinata_integration.md                    쿼리 규칙 · 전용 게이트웨이 절
```

## 3. 코드 — 무엇을 왜 그렇게 썼나

### 3-1. ① 게이트웨이 기본값 (`env.schema.ts`)

```diff
- .default('https://gateway.pinata.cloud')
+ .default('https://tomato-broad-finch-952.mypinata.cloud')
```

**서버 env 가 아니라 코드 기본값으로 바꾼 이유.** env 로만 넣으면 환경마다 사람이 손으로 넣어야 하고, **빠뜨린 환경은 조용히 느리다.** 코드 기본값이면 배포만으로 모든 환경에 적용된다.

**env 오버라이드는 그대로 살아 있다.** 이 키를 만든 [-854](https://ssafy.atlassian.net/browse/S15P21A503-854) 의 목적 — *"게이트웨이가 죽었을 때 재배포 없이 갈아끼운다"* — 은 유지되고, 기본값만 빠른 쪽으로 옮겼다.

⚠️ 이 값은 **공개 호스트명이지 비밀값이 아니다.** 브라우저가 그대로 물고 가는 주소다.

### 3-2. ② 선택 인자 `width`

`ipfsImageUrl` · `nftImageUrl` 둘 다 **폭을 안 주면 주소가 한 글자도 안 바뀐다.**

```ts
nftImageUrl(cid)       // …/nft-images/{cid}          (원본, 쿼리 없음)
nftImageUrl(cid, 96)   // …/nft-images/{cid}?w=96
```

이렇게 짠 이유는 **원본을 받는 자리(내 카드 페이지)와 이미 브라우저에 쌓인 캐시가 그대로 살아 있게** 하려는 것이다.

### 3-3. 🔴 기존 결정과 부딪친 지점 — "쿼리스트링 금지"

코드 세 곳과 `docs/pinata_integration.md`, 그리고 **테스트 하나**가 *"쿼리스트링을 붙이지 않는다"* 고 못 박아 두고 있었다.

원문을 읽으니 금지 대상이 *"**캐시를 깨는** 쿼리스트링(`?t=…`)"* 이었다. 즉 **값이 매번 달라져 캐시를 무력화하는 것**을 막는 규칙이다.

`?w=96` 은 정반대다.

| | `?t=…` (금지) | `?w=96` (이번 것) |
|---|---|---|
| 값이 | 매번 달라진다 | **고정**이다 (그리는 자리의 크기) |
| 캐시가 | 매번 깨진다 | **그대로 완벽하다** |
| 받는 양이 | 그대로 | 949KB → 2KB |

그래서 **규칙에 예외를 연 것이 아니라, 규칙이 애초에 이 경우를 금지하지 않았다**고 판단했다.

- ✅ **`ipfs-image-url.spec.ts` 의 "쿼리 없음" 테스트를 고치지 않았다.** 폭을 안 주면 여전히 `?` 가 없어 그대로 통과한다
- 대신 주석·문서가 금지 대상이 *"값이 매번 달라지는 쿼리"* 임을 분명히 말하도록 고쳤다
- 🔴 **폭을 재시도용으로 흔들면 그 순간 그것이 곧 `?t=…` 다.** 그 경고를 세 곳에 남겼다

### 3-4. ③ 허용 목록 (`nft-images.controller.ts`)

```ts
const ALLOWED_WIDTHS = [96, 192, 288];
```

🔴 **이것이 이 자리의 보안 경계다.** 이 라우트는 `@Public()` 이다. 임의 폭을 통과시키면 누구나 `?w=1,2,3…` 으로 **Pinata 이미지 변환 할당량을 태우고** 게이트웨이 캐시를 수천 개로 쪼갤 수 있다. 같은 파일의 `CID_PATTERN` 이 *"위험한 값을 막는다"* 가 아니라 *"허용하는 것만 통과시킨다"* 로 짜인 것과 같은 방식이다.

값은 **실제 렌더 크기 × 2(레티나)** 에서 나왔다.

| 소비처 | CSS | 2x | 고른 값 |
|---|---|---|---|
| 헤더 아바타 | 32 | 64 | `sm` 96 |
| 랭킹 목록 카드 | 48 | 96 | `sm` 96 |
| 시상대 2·3위 | 96 | 192 | `md` 192 |
| 시상대 1위 | 128 | 256 | `lg` 288 |
| 랭킹 상세 카드 | 144 | 288 | `lg` 288 |
| 내 카드 페이지 | 원본 | — | **안 붙인다** |

**🔴 모르는 폭은 400 이 아니라 원본으로 떨어뜨린다.**

이 주소는 `<img src>` 에 그대로 들어간다. 400 을 내면 **사진이 아예 안 뜬다.** 폭은 화질·대역폭 최적화이지 정확성 요구가 아니므로, 틀렸을 때 **느려질지언정 보이는 쪽**이 옳다. CID 와 다루는 방식이 갈리는 지점이다 — **CID 가 틀리면 보여 줄 것이 없지만, 폭이 틀리면 보여 줄 것이 있다.**

### 3-5. 폭 상수를 `nft-cards` 에 둔 이유

처음에는 `rankings/lib/useCardImage.ts` 에 뒀다가 **`nft-cards/lib/nftImageUrl.ts` 로 옮겼다.**

헤더 아바타(`app/components/AppHeader.tsx`)도 이 값이 필요한데, 그러려면 **앱 껍데기가 랭킹 기능을 import** 해야 한다. 두 소비처가 이미 `@/features/nft-cards` 배럴을 쓰고 있고, **상수와 `nftImageUrl` 이 둘 다 같은 백엔드 계약(`ALLOWED_WIDTHS`)에 묶여 있어** 한자리에 있는 편이 옳다.

### 3-6. `MemberAvatar` 는 폭을 **받는다**

```tsx
imageWidth={isFirst ? CARD_IMAGE_WIDTH.lg : CARD_IMAGE_WIDTH.md}
```

이 컴포넌트는 **자기 크기를 모른다** — 시상대만 해도 1위 128px, 2·3위 96px 이다. 크기·글자 스타일을 `className`·`style` 로 호출부에서 받던 것과 같은 규칙을 따랐다.

## 4. 검증 결과

### 4-1. 명령

| # | 명령 | 결과 |
|---|---|---|
| 1 | `pnpm --filter be test ipfs-image-url nft-images` | ✅ **28/28 통과** |
| 2 | `pnpm typecheck` | ✅ 통과 |
| 3 | `pnpm lint` | ✅ 통과 |

**타입이 배선을 보장한다.** `useCardImage(cid, width)` 의 `width` 를 **필수**로 뒀기 때문에, 폭을 빠뜨린 호출부가 하나라도 있으면 타입체크가 깨진다.

### 4-2. 실측 — 로컬 BE 를 띄워 302 를 끝까지 따라갔다

| 요청 | 크기 | TTFB | 타입 |
|---|---|---|---|
| (원본) | 949,339B | 0.48초 | `image/png` |
| `?w=96` | **2,026B** | **0.37초** | `image/webp` |
| `?w=192` | 5,646B | 0.36초 | `image/webp` |
| `?w=288` | 9,890B | 0.43초 | `image/webp` |

**작업 전 같은 이미지는 949,339B · 5.08초였다.**

목록 20장 기준 **18.1MB → 40KB (99.79% 감소)**.

### 4-3. 허용 목록이 실제로 거르는지

| 요청 | `Location` |
|---|---|
| `?w=96` · `?w=192` · `?w=288` | 축소 쿼리가 붙는다 ✅ |
| (없음) | 원본 ✅ |
| `?w=7` · `?w=abc` · `?w=` · `?w=96.5` · `?w=-96` · `?w=99999` | **전부 원본으로 떨어진다** ✅ (400 이 아니다) |

> ⚠️ `?w=96` 첫 요청만 3.13초였다. **게이트웨이가 그 폭을 처음 변환하는 비용**이고, 2회차부터 0.37초다. 즉 **각 CID·폭 조합의 최초 1회만** 느리다.

## 5. 남은 위험 · 안 끝난 것

### ⚠️ 전용 게이트웨이 사용량 한도를 확인해야 한다

지금까지는 공용(공유·무료) 게이트웨이라 우리 트래픽이 계정 할당량을 쓰지 않았다. 전용으로 옮기면 **대역폭과 이미지 변환이 Pinata 요금제에 잡힌다.**

축소본 덕에 **받는 양은 99.79% 줄지만**, 무료 플랜의 상한은 대시보드에서만 보인다. **계획서 §7 의 열린 질문이고 아직 답을 못 받았다.** 한도가 빠듯하면 목록·아바타만 전용으로 보내는 대안이 있다.

### ⚠️ 폭을 늘릴 때는 표를 다시 채운다

`ALLOWED_WIDTHS` 와 `CARD_IMAGE_WIDTH` 는 **두 파일에 있는 같은 값**이라 한쪽만 고치면 어긋난다. 어긋나도 **예외가 나지 않고 원본이 조용히 온다** — 느려질 뿐이라 눈치채기 어렵다. 양쪽 주석에 이 경고를 남겼다.

화면에 없는 크기를 미리 열어 두지 않는다. 그만큼 캐시가 쪼개지고 변환 할당량이 샌다.

### 실행하지 못한 검증

- **브라우저 화면 확인을 못 했다.** 로컬 DB 에 발행 완료된 카드가 없어 목록·시상대에 사진이 뜨는 상태를 만들 수 없었다. 대신 **URL 조립(단위) · 리다이렉트(실측) · 배선(타입)** 셋으로 나눠 덮었다. **DEV 배포 뒤 실제 화면에서 한 번 봐야 한다.**
- **발행 직후 지연의 앞쪽 절반(랭킹 스냅샷 캐시 20초)은 그대로다.** 계획서 §6 대로 손대지 않았다 — 줄이면 DB 질의가 늘고 [-856](https://ssafy.atlassian.net/browse/S15P21A503-856) 이 못 박은 `CACHE_TTL_MS < intervalMs` 를 다시 따져야 한다. 게이트웨이만으로 3~7초가 사라졌으니 먼저 그 효과를 보고 판단한다.
