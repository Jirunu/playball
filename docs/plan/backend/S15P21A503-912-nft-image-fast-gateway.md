# S15P21A503-912 · NFT 카드 이미지 로딩 시간을 단축한다

| | |
|---|---|
| 티켓 | [S15P21A503-912](https://ssafy.atlassian.net/browse/S15P21A503-912) · 작업 · `BE` `FE` · High · SP 3 |
| 브랜치 | `feature/S15P21A503-912-nft-image-fast-gateway` (`develop` @ `300fba81`) |
| 담당 | 이예준 |
| 상위 에픽 | [S15P21A503-698](https://ssafy.atlassian.net/browse/S15P21A503-698) `[DEV-블록체인] 카드 NFT 발행` |
| 관련 | [-854](https://ssafy.atlassian.net/browse/S15P21A503-854) `relates to` (이 리다이렉트 API 를 확장한다) |

**완료 기준**

1. `IPFS_GATEWAY_BASE_URL` 기본값이 **전용 게이트웨이**이고, env 로 덮어쓸 수 있다
2. 화면이 **필요한 크기**를 요청해 목록·아바타가 원본 대신 축소본을 받는다
3. 허용하지 않은 크기 요청은 **원본으로 떨어진다** — 공개 엔드포인트라 임의 값이 통과하면 안 된다

---

## 1. 왜 이 작업이 필요한가 — 전부 실측이다

담당자가 *"NFT 가 처음 등록됐을 때 사진 가져오는 데 오래 걸린다"* 고 보고했다. 구간을 쪼개 쟀다.

| 구간 | 시간 | 판정 |
|---|---|---|
| 우리 서버 302 (`/api/v1/nft-images/{cid}`) | **0.06초** | 무관 |
| `gateway.pinata.cloud` 첫 바이트까지 | **3.4 ~ 7.0초** | 🔴 **여기가 전부** |
| 949KB 실제 전송 | 0.04초 | 무관 |

**전송량 문제가 아니라 게이트웨이 대기 시간**이라는 근거 셋:

- **HEAD 요청도 5.6초** 걸린다 — 바이트를 0개 받는데도 그렇다
- **255KB 이미지도 6.9초** — 크기와 무관하다
- 응답 헤더가 `CF-Cache-Status: HIT` · `Age: 81226`(22시간)이다. **CDN 에 이미 캐시된 것을 꺼내 주는데도 5초**다

반복해도 안 빨라지고(4.0 / 5.4 / 6.1초), 동시 5건도 각각 3.4~6.8초다. 공용 게이트웨이의 스로틀링으로 본다.

### 처음 한 번만 느리게 느껴지는 이유

이미지 응답에 `Cache-Control: public, max-age=29030400`(11개월)이 붙는다. 한 번 받으면 그 뒤로는 브라우저 캐시다. **그래서 "처음 등록됐을 때" 만 체감된다.**

발행 직후 순위표에 사진이 뜨기까지 이렇게 쌓인다.

```text
민팅 확정 → [랭킹 스냅샷 캐시 ≤20초] → CID 가 응답에 실림 → [게이트웨이 3~7초] → 사진
```

⚠️ 앞쪽 20초는 **이 티켓에서 건드리지 않는다** (§6).

### 전용 게이트웨이로 재 본 값

담당자가 준 전용 도메인(`tomato-broad-finch-952.mypinata.cloud`)으로 같은 CID 를 쟀다.

| 조합 | 크기 | TTFB |
|---|---|---|
| 공용 · 원본 | 949,339B | **5.08초** |
| 전용 · 원본 | 949,339B | **0.48초** |
| 전용 · `img-width=88&img-format=webp` | **1,838B** | **0.35초** |

- 전용 게이트웨이는 **인증 없이 200** 이다 — JWT 가 필요 없다
- **공용 게이트웨이는 최적화 파라미터를 무시**한다 (949,339B 를 그대로 준다). 전용이 선행이다

### 949KB 를 44px 에 그리고 있다

목록 카드는 `w-12`(48px)로 그리는데 **949KB PNG 를 통째로** 받는다. 카드 20장이면 **약 19MB** 다. 축소본이면 ~37KB 다.

## 2. 현재 상태

```text
브라우저 <img src="…/api/v1/nft-images/{cid}">
   │
   ├─ FE  nftImageUrl(cid)                    fe/src/features/nft-cards/lib/nftImageUrl.ts
   │
   ├─ BE  NftImagesController.redirectToGateway   be/src/modules/nft/nft-images.controller.ts
   │        └─ ipfsImageUrl(gatewayBaseUrl, cid)  be/src/common/ipfs/ipfs-image-url.ts
   │
   └─ 302 → https://gateway.pinata.cloud/ipfs/{cid}     ← 기본값이 공용이다
```

- `IPFS_GATEWAY_BASE_URL` 은 **이미 env 로 빠져 있다** (`env.schema.ts:610`). [-854](https://ssafy.atlassian.net/browse/S15P21A503-854) 가 *"게이트웨이가 죽었을 때 재배포 없이 갈아끼우려고"* 만든 탈출구다. **우리는 그 기본값만 바꾸면 된다.**
- `ipfsImageUrl` 의 호출부는 **리다이렉트 컨트롤러 하나뿐**이다. 응답 DTO 들은 CID 를 싣지 URL 을 싣지 않는다
- 크기를 말할 수단이 **아무 데도 없다**

## 3. 🔴 기존 결정과 부딪치는 지점 — 먼저 정리한다

세 곳에 *"쿼리스트링을 붙이지 않는다"* 가 적혀 있고, **그것을 단언하는 테스트까지 있다.**

| 자리 | 문구 |
|---|---|
| `ipfs-image-url.spec.ts:46` | `it('쿼리스트링을 붙이지 않는다 — CID 가 해시라 캐시가 완벽하다')` |
| `nftImageUrl.ts` · `AppHeader.tsx` · `MyNftCardPage.tsx` | 같은 취지의 주석 |
| `docs/pinata_integration.md:172` | *"**캐시를 깨는** 쿼리스트링(`?t=…`)을 붙이지 않는다"* |

**이 규칙은 살아 있다. 어기지 않는다.**

원문을 보면 금지 대상이 *"**캐시를 깨는** 쿼리스트링 `?t=…`"* 이다. 즉 **요청마다 값이 달라져 캐시를 무력화하는 것**을 막는 규칙이다. `?img-width=96` 은 반대다 —

- 같은 CID + 같은 크기 → **언제나 같은 URL, 같은 바이트**. 캐시가 그대로 완벽하다
- 크기는 **그 자리의 렌더 크기**라 렌더마다 바뀌지 않는다
- 오히려 받는 양이 949KB → 1.8KB 라 캐시가 **더** 잘 듣는다

그래서 **규칙의 의도를 지키면서 예외를 여는 것**이 아니라, 규칙이 애초에 이 경우를 금지하지 않았다고 본다. 다만 **세 주석과 문서를 그대로 두면 다음 사람이 헷갈린다** — 금지 대상이 *"값이 매번 달라지는 쿼리"* 임을 명시하도록 함께 고친다.

> ✅ `ipfs-image-url.spec.ts:46` 테스트는 **고치지 않는다.** 크기를 안 주면 여전히 `?` 가 없기 때문이다 (§4-2).

## 4. 무엇을 할 것인가

### 4-1. 게이트웨이 기본값 (`be/src/common/config/env.schema.ts`)

```diff
- .default('https://gateway.pinata.cloud')
+ .default('https://tomato-broad-finch-952.mypinata.cloud')
```

**왜 서버 env 가 아니라 코드 기본값인가.** env 로만 넣으면 환경마다 사람이 손으로 넣어야 하고, 빠뜨린 환경은 조용히 느리다. 코드 기본값이면 배포만으로 모든 환경에 적용된다. **env 오버라이드는 그대로 살아 있어** 원래의 "갈아끼우기" 목적도 유지된다.

전용 도메인은 **공개 호스트명**이라 비밀값이 아니다 (누구나 그 URL 로 이미지를 연다).

### 4-2. 크기 파라미터 (`be/src/common/ipfs/ipfs-image-url.ts`)

선택 인자를 하나 붙인다.

```ts
ipfsImageUrl(baseUrl, cid)          // 지금 그대로 — 쿼리 없음
ipfsImageUrl(baseUrl, cid, 96)      // …/ipfs/{cid}?img-width=96&img-format=webp
```

`img-format=webp` 를 함께 붙인다 — 실측에서 같은 폭이 2,324B(jpeg) → 1,838B(webp) 였다.

### 4-3. 허용 크기 (`be/src/modules/nft/nft-images.controller.ts`)

`GET /api/v1/nft-images/{cid}?w=<n>` 를 받는다. **`n` 은 허용 목록에만 있어야 한다.**

🔴 **이 엔드포인트는 `@Public()` 이다.** 임의 폭을 통과시키면 누구나 `?w=1,2,3…` 으로 **우리 Pinata 변환 할당량을 태우고** CDN 캐시를 오염시킬 수 있다. 목록으로 막는 것이 이 자리의 보안 경계다. CID 검사를 *"위험한 문자를 막는다"* 가 아니라 *"영숫자만 허용한다"* 로 짠 것과 같은 방식이다.

허용 목록은 **실제 렌더 크기 × 2(레티나)** 에서 나온다.

| 소비처 | CSS 크기 | 2x | 고를 값 |
|---|---|---|---|
| 헤더 아바타 (`AppHeader`) | 32 | 64 | **96** |
| 목록 카드 (`MemberCard size="sm"`) | 48 | 96 | **96** |
| 시상대 2·3위 (`Podium`) | 96 | 192 | **192** |
| 시상대 1위 (`Podium`) | 128 | 256 | **288** |
| 상세 카드 (`MemberCard size="lg"`) | 144 | 288 | **288** |
| 내 카드 페이지 (`MyNftCardPage`) | 원본 | — | **없음** |

→ **`96 · 192 · 288` 세 개.** 값을 늘리고 싶어질 때마다 이 표를 다시 채운다.

**모르는 값이 오면 400 이 아니라 원본으로 떨어뜨린다.** 이 URL 은 `<img src>` 라 400 이면 **사진이 안 뜬다.** 크기는 화질 최적화이지 정확성 요구가 아니므로, 틀렸을 때 느려질지언정 보이는 쪽이 옳다.

### 4-4. 화면 (`fe/`)

```text
fe/src/features/nft-cards/lib/nftImageUrl.ts      선택 인자 width 추가
fe/src/features/rankings/lib/useCardImage.ts      width 를 받아 넘긴다
fe/src/features/rankings/components/MemberCard.tsx    size 에 따라 96 / 288
fe/src/features/rankings/components/MemberAvatar.tsx  호출자가 준 값
fe/src/features/rankings/components/Podium.tsx        1위 288 / 2·3위 192
fe/src/app/components/AppHeader.tsx                   96
```

`MyNftCardPage` 는 **건드리지 않는다** — 카드 원본을 크게 보는 화면이다.

## 5. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 단위 | `pnpm --filter be test ipfs-image-url nft-images` — 기존 *"쿼리 없음"* 테스트가 **그대로 통과**해야 한다 (크기를 안 줬을 때) |
| 2 | 타입체크 | `pnpm typecheck` |
| 3 | 린트 | `pnpm lint` |
| 4 | 실측 | 로컬 BE 로 `curl -w` — `?w=96` 이 1~2KB webp 로, 크기 없이는 949KB PNG 로 오는지 |
| 5 | 잘못된 값 | `?w=7`, `?w=abc`, `?w=` → **원본으로 떨어지고 302 가 나가는지** |
| 6 | 화면 | 로컬 FE 에서 목록·시상대·헤더·상세를 열어 사진이 그대로 보이는지 (축소본이라 깨지면 안 된다) |

> 4·5 는 **이 티켓의 핵심**이다. 게이트웨이 응답은 목으로 가려지지 않는 바깥 세계라 실제로 쏴 봐야 한다.

## 6. 하지 않을 것

- **랭킹 스냅샷 캐시(20초)를 건드리지 않는다.** 발행 직후 지연의 앞쪽 절반이지만, 줄이면 DB 질의가 늘고 [-856](https://ssafy.atlassian.net/browse/S15P21A503-856) 이 못 박은 `CACHE_TTL_MS < intervalMs` 를 다시 따져야 한다. **게이트웨이만으로 3~7초가 사라지므로 먼저 그것만 본다**
- **프록시를 만들지 않는다.** [-854](https://ssafy.atlassian.net/browse/S15P21A503-854) 가 *"5MB 이미지가 백엔드를 지나면 전체가 넘어간다"* 로 이미 기각했고, 전용 게이트웨이로 충분하다
- **`MyNftCardPage` 를 축소하지 않는다** (§4-4)
- **JWT 를 쓰지 않는다.** 전용 게이트웨이가 공개라 필요 없다. 코드·env·문서 어디에도 넣지 않는다
- **`ipfs-image-url.spec.ts` 의 "쿼리 없음" 테스트를 고치지 않는다** (§3)

## 7. 열린 질문

**전용 게이트웨이의 사용량 한도를 확인해 주셨으면 한다.**

지금까지 공용(무료·공유) 게이트웨이를 썼으므로 우리 트래픽이 계정 할당량을 쓰지 않았다. 전용으로 옮기면 **대역폭과 이미지 변환이 Pinata 요금제에 잡힌다.** 축소본이 949KB → 1.8KB 라 **오히려 크게 줄지만**, 무료 플랜의 상한이 얼마인지는 대시보드에서만 보인다.

한도가 빠듯하면 선택지가 있다 — 목록·아바타만 전용으로 보내고 원본은 공용에 남기는 식이다. 다만 **복잡도가 늘어** 기본 계획에는 넣지 않았다.
