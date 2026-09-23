# S15P21A503-858 · 랭킹에 사용자 NFT 카드를 FUT 선수 카드 틀로 띄운다

| | |
|---|---|
| 티켓 | [S15P21A503-858](https://ssafy.atlassian.net/browse/S15P21A503-858) · 작업 · `BE` `FE` · Medium · SP 5 |
| 브랜치 | `feature/S15P21A503-858-ranking-nft-avatar` (`develop` @ `d233c78b`, 2026-09-22) |
| 담당 | 이예준 |
| 상위 에픽 | [S15P21A503-794](https://ssafy.atlassian.net/browse/S15P21A503-794) `[DEV] 4.0 사용자가 랭킹을 확인한다.` |
| 관련 | [-854](https://ssafy.atlassian.net/browse/S15P21A503-854) (카드 이미지 리다이렉트 API, MR !700 으로 머지됨 — **이 작업의 전제**) · [-831](https://ssafy.atlassian.net/browse/S15P21A503-831) (헤더 아바타, 같은 `nftImageUrl` 을 쓴다) · [-795](https://ssafy.atlassian.net/browse/S15P21A503-795)·[-797](https://ssafy.atlassian.net/browse/S15P21A503-797) (랭킹 API·화면) · [ADR-0014](../../adr/0014-nft-image-pin-on-mint.md) |

**완료 기준**

1. 카드를 발행한 회원은 **순위 목록 · 회원 상세**에서 **FUT 선수 카드 틀** 안에 사진이 보이고,
   **시상대(1~3위)**는 동그란 아바타 안에 사진이 보인다
2. 발행하지 않은 회원은 같은 틀 안에 **닉네임 첫 글자**가 보인다
3. 순위 목록에서 **구단 로고가 닉네임 옆**에 있다 (아바타 원 자리를 카드에 내준다)
4. **카드 위에 글자를 올리지 않는다** — 지표·닉네임·로고는 전부 카드 밖에 이미 있다

> ⚠️ **1·4번은 착수 뒤에 바뀐 기준이다.** 처음에는 세 곳 모두 동그란 아바타였다. 담당자가
> 실물을 보고 *"동그라미는 별로다, FIFA 선수 카드 디자인을 원한다"* 고 해 §8 로 갈아탔다.

---

## 0. 착수 전에 확인받은 것

| 물음 | 답 |
|---|---|
| "구단 로고를 리스트 상자 중간으로" 가 어디인가 | **닉네임 옆** |
| NFT 가 없을 때 기본 이미지 | **지금대로 닉네임 첫 글자** (새 에셋을 넣지 않는다) |
| 어디까지 적용 | **순위 목록 · 시상대 · 회원 상세** (구단대결 탭 제외) |

## 1. 왜 이 작업이 필요한가

카드 NFT 는 이 서비스에서 사용자가 **자기 것이라고 느낄 수 있는 유일한 물건**인데, 지금은 발행 화면과
헤더 아바타에서만 보인다. 랭킹은 사람들이 서로를 보는 자리이고 가장 오래 머무는 화면인데 거기에
카드가 없으면, 발행할 이유가 *"내 프로필에만 보이는 것"* 에 머문다.

[-854](https://ssafy.atlassian.net/browse/S15P21A503-854) 가 `GET /api/v1/nft-images/{cid}` 를 열어 **CID 만 있으면 `<img src>` 에 바로 꽂을 수 있게** 됐다
(MR !700). 남은 것은 랭킹 응답이 그 CID 를 싣는 일뿐이다.

## 2. 현재 상태

### 2-1. 랭킹 응답에 NFT 정보가 하나도 없다

`RankingItemDto` 는 16개 칸을 싣는데 전부 성적·신원이고 카드 관련 칸이 없다. 집계 질의
(`fetchAggregates`)도 `bets ⋈ betting_events ⋈ users` 셋만 조인한다.

### 2-2. 🔴 세 화면의 아바타가 **이미 서로 다르다** — 조사해 보고 알았다

| 화면 | 아바타 원 안 | 구단 로고 위치 |
|---|---|---|
| **순위 목록** ([`PersonalRankingList.tsx`](../../../fe/src/features/rankings/components/PersonalRankingList.tsx) `Avatar`) | **구단 로고** (40px, 테두리 = 구단색) | 원 안 |
| **시상대** ([`Podium.tsx:494`](../../../fe/src/features/rankings/components/Podium.tsx)) | **닉네임 첫 글자** | **닉네임 옆** (`Podium.tsx:574`) |
| **회원 상세** ([`MemberDetailDialog.tsx:153`](../../../fe/src/features/rankings/components/MemberDetailDialog.tsx)) | **닉네임 첫 글자** (80px) | 구단명 옆 (`:179`) |

**"구단 로고가 기존에 위치했던 곳" 은 순위 목록 하나뿐**이고, 시상대·상세는 이미 원이 비어 있다
(첫 글자만 있다). 그래서 이 티켓의 결과는 **순위 목록이 시상대와 같은 배치가 되는 것**이다 —
새 규칙을 만드는 게 아니라 **어긋나 있던 하나를 맞추는 일**이다.

```text
[지금]  순위 목록                        [시상대 — 이미 이렇다]
  (구단로고) 닉네임                         (닉네임 첫 글자)
            두산 베어스                      닉네임 [구단로고]

[바꾼 뒤] 순위 목록
  (NFT 사진) 닉네임 [구단로고]
             두산 베어스
```

### 2-3. 카드 CID 가 사는 곳

`nft_mints.imageCid` (`VarChar(100)`, nullable). 스키마 주석이 *"관문. 채워지는 순간 이 사용자의
발행이 잠긴다"* 라고 적어 뒀다. 상태가 `MINTED` 인 행의 것만 쓴다 (§5-3).

⚠️ **`userId` 에 유니크 제약이 없다.** 인덱스는 `@@index([status, createdAt])` 하나뿐이라 한 사용자가
여러 행(실패·만료 + 발행 성공)을 가질 수 있다 (§5-4).

### 2-4. 화면이 CID 를 주소로 바꾸는 방법은 이미 있다

`fe/src/features/nft-cards/lib/nftImageUrl.ts` 의 `nftImageUrl(cid)` 가 `apiBaseUrl + /api/v1/nft-images/{cid}`
를 만든다. **이미 feature 밖으로 내보내져 있다** — 그 파일 주석이 *"헤더 아바타가 쓴다
(S15P21A503-831)"* 라고 적어 뒀다. 랭킹이 두 번째 사용처가 된다.

## 3. 무엇을 할 것인가 — 파일 단위

### 3-1. `be/src/modules/rankings/rankings.query.ts` — 집계 질의에 카드 CID 를 붙인다

`fetchAggregates` 의 SELECT 에 한 칸, FROM 에 조인 하나, GROUP BY 에 한 칸을 더한다.

```sql
LEFT JOIN (
  SELECT DISTINCT ON ("userId") "userId", "imageCid"
    FROM "nft_mints"
   WHERE "status" = ${MINTED_STATUS}
     AND "imageCid" IS NOT NULL
   ORDER BY "userId", "createdAt" DESC
) card ON card."userId" = b."userId"
```

`AggregateRow` 에 `cardImageCid: string | null` 을 더한다 — 그 인터페이스 주석이 *"컬럼 별칭과 짝이라
한쪽만 고치면 런타임에 `undefined` 가 흐른다"* 고 경고해 둔 자리다.

> **🔴 상관 서브쿼리(`SELECT … WHERE m."userId" = b."userId"`)를 쓰지 않는 이유는 §5-5 에 있다.**
> 한 줄이 더 짧지만 사용자 수만큼 `nft_mints` 를 훑는다.

`'MINTED'` 는 문자열로 적지 않고 `EXCLUDED_ROLE` 과 같은 방식으로 묶는다.

```text
const MINTED_STATUS: NftMintStatus = 'MINTED';
```

그 파일이 `USER_ROLES[1]` 대신 `const EXCLUDED_ROLE: UserRole = 'ADMIN'` 을 쓰면서 *"문자열을 적되
타입으로 묶어, 이름이 바뀌면 컴파일이 깨지게 한다"* 고 적어 뒀다 — 같은 규칙을 따른다.

### 3-2. `be/src/modules/rankings/ranking-board.ts`

`RankingAggregate` 에 `cardImageCid: string | null` 을 더한다. **신원 세 칸 옆**에 두고, 그 자리의
🔴 주석(*"여기 있는 것이 전부다. `walletAddress`·이메일·전화·잔액·`role` 은 공개 화면에 나가면
안 된다"*)에 **CID 는 왜 괜찮은지**를 한 줄 잇는다 — 온체인 `tokenURI()` 가 이미 공개하는 값이다.

`deriveEntry` 는 `...row` 로 퍼뜨리므로 손댈 것이 없다.

### 3-3. `be/src/modules/rankings/rankings.controller.ts`

`toItemDto` 에 `cardImageCid: entry.cardImageCid` 한 줄.

### 3-4. `be/src/modules/rankings/dto/rankings.response.dto.ts`

`RankingItemDto` 에 `cardImageCid!: string | null` 을 `@ApiPropertyOptional` 로 더한다. 설명에 적을 것:
**URL 이 아니라 CID 이고**, 화면은 `GET /api/v1/nft-images/{cid}` 로 만들어야 한다는 것.
`RankingMeDto` 는 `OmitType(RankingItemDto, ['rank'])` 이라 자동으로 따라온다.

### 3-5. `fe/src/features/rankings/model/types.ts` · `api/rankingsApi.ts`

`RankingRow` 에 `cardImageCid: string | null`, `parseRow` 에 `asNullableString(value.cardImageCid, '랭킹 항목')`.
**둘은 짝이다** — 타입만 늘리고 파서를 빼면 `undefined` 가 흐른다.

### 3-6. `fe/src/features/rankings/components/PersonalRankingList.tsx` — 두 가지를 바꾼다

1. `Avatar` 가 `cardImageCid` 를 받아, 있으면 `<img src={nftImageUrl(cid)}>`, 없으면 **닉네임 첫 글자**.
   구단색 테두리(`boxShadow`)는 **그대로 둔다** — 로고가 나가도 구단을 말하는 단서가 하나 남는다.
2. 구단 로고를 닉네임 옆으로 옮긴다. 시상대(`Podium.tsx:574`)와 **같은 모양**으로 맞춘다 —
   `alt`·`title` 에 구단 정식명, `h-4 w-4 shrink-0 object-contain`.

`getTeamLogo` import 는 남는다(자리만 옮긴다). `nftImageUrl` 은 `@/features/nft-cards` 에서 가져온다 —
이 feature 는 이미 `@/features/auth`·`@/features/betting-events` 를 같은 방식으로 쓴다.

### 3-7. `fe/src/features/rankings/components/Podium.tsx`

`:494` 의 원(첫 글자)만 사진으로 바꾼다. **메달 고리·후광·구단 밑단 선은 건드리지 않는다** —
그 자리 주석이 *"아무것도 더 두르지 않는다"* 로 왜 그런지를 길게 적어 뒀다.

### 3-8. `fe/src/features/rankings/components/MemberDetailDialog.tsx`

`:153` 의 80px 원(첫 글자)만 사진으로 바꾼다. 구단 로고(`:179`)는 그대로 둔다.

### 3-9. 아바타 그리는 코드를 한 곳으로 모은다

세 화면이 **같은 판단**(사진이 있으면 사진, 없으면 첫 글자, 실패하면 첫 글자로 되돌림 §5-1)을 한다.
셋에 복제하면 폴백 규칙이 세 벌이 되어 한쪽만 고치는 사고가 난다.

```text
fe/src/features/rankings/components/MemberAvatar.tsx   (새 파일)

  { cardImageCid: string | null
    nickname: string
    className?: string     // 크기·글자 크기·글자색을 호출부가 정한다
    style?: CSSProperties  // 구단색 테두리(boxShadow) · 시상대의 픽셀 크기
  }
```

**컴포넌트가 정하는 것은 셋뿐이다** — ① 사진이냐 첫 글자냐 ② `rounded-full overflow-hidden`
(없으면 사진이 원으로 안 잘린다) ③ 실패 폴백.

🔴 **크기·글자 스타일을 컴포넌트가 정하면 안 된다.** 세 호출부가 실제로 다르다.

| 호출부 | 크기 | 첫 글자 스타일 |
|---|---|---|
| 순위 목록 | `h-10 w-10` | `text-body-sm text-n-400` |
| 시상대 | `style={{height: 128\|96}}` (가변) | `text-metric-lg` \| `text-metric-md`, `text-navy` |
| 회원 상세 | `h-20 w-20` | `text-metric-lg text-navy` |

첫 글자는 span 의 글자 스타일을 그대로 물려받으므로, 컴포넌트가 `text-navy` 를 박으면 목록의
`text-n-400` 을 덮는다. 기본 클래스에 **색·크기를 넣지 않는다.**

> ⚠️ **한 번 쓰는 코드에 추상화를 만들지 않는다**(`CLAUDE.md` §2-2)에 걸리지 않는다 — 처음부터
> **세 곳**에서 쓴다. 다만 `size`·`tone` 같은 옵션을 미리 늘리지 않는다.

### 3-10. 테스트

| 파일 | 무엇 |
|---|---|
| `ranking-board.spec.ts` · `rankings.service.spec.ts` | `agg()` 픽스처에 `cardImageCid: null` 기본값 추가 (타입이 필수 칸이라 안 넣으면 컴파일이 깨진다) |
| `rankings.e2e-spec.ts` | 씨앗 하나(알파)에 `MINTED` + `imageCid` 인 `nft_mints` 행을 심고, **그 사람만** `cardImageCid` 가 실리는지 단언한다. 나머지는 `null` |

**e2e 가 이 티켓의 핵심 검증이다.** raw SQL 의 조인은 단위 테스트가 못 본다 — `fetchAggregates` 는
`rankings.service.spec.ts` 에서 목으로 대체된다.

e2e 에 필요한 것은 한 줄이다. `NftMint` 의 필수 칸은 `userId` · `status` 뿐이고 나머지는 nullable
이거나 기본값이 있다.

```text
await prisma.nftMint.create({
  data: { userId, status: 'MINTED', imageCid: '<CID 모양 문자열>' },
});
```

✅ **뒷정리를 따로 안 해도 된다.** `NftMint.user` 가 `onDelete: Cascade` 라(스키마 주석이 *"e2e 42개
파일이 `prisma.user.deleteMany` 로 사용자를 직접 지운다"* 며 그렇게 둔 이유를 적어 뒀다) 이 스펙의
기존 `user.deleteMany` 가 NFT 행까지 함께 지운다. 지우는 순서를 손볼 필요가 없다.

⚠️ CID 값은 **아무 문자열이나 된다.** 모양 검사는 `nft-images.controller.ts` 의 `CID_PATTERN` 이
하고, 랭킹 API 는 DB 값을 그대로 흘린다. 그래도 진짜 CID 모양으로 넣어 두면 누가 읽어도 무엇인지 안다.

## 4. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 단위 | `pnpm test` 의 `ranking-board.spec.ts` · `rankings.service.spec.ts` 통과 |
| 2 | e2e | `rankings.e2e-spec.ts` — 발행한 씨앗만 CID 가 실리고 나머지는 `null` |
| 3 | 실 API | 로컬 BE 에 `GET /api/v1/rankings` → 응답에 `cardImageCid` 칸이 있다 |
| 4 | 화면 | 로컬 FE 랭킹 탭. **헤드리스 Chrome(CDP)으로** 세 화면의 `<img>` 존재·`src` 를 읽어 확인한다 (-856 에서 쓴 것과 같은 방법) |
| 5 | 이미지 실패 | 게이트웨이를 못 쓰는 상황을 만들어(존재하지 않는 CID) **첫 글자로 되돌아오는지** 본다 (§5-1) |
| 6 | MR 직전 | `pnpm lint` · `pnpm typecheck` **각각 한 번** |

> ⚠️ **`pnpm depcruise` 는 이 티켓에서 의미가 없다.** 루트 스크립트가 `pnpm --filter be depcruise` 라
> **백엔드만** 본다(설정 파일도 `be/.dependency-cruiser.cjs` 하나뿐이다). 그리고 이 티켓이 BE 에
> 더하는 import 는 `@app/shared` 의 `NftMintStatus` 하나인데, 같은 파일이 이미 `UserRole` 을 거기서
> 가져온다 — 모듈 **경계를 넘지 않는다.** 처음 계획서는 이것을 검증 항목으로 적었는데, 통과해도
> 아무것도 확인해 주지 않는 초록불이라 뺐다. FE 의 feature 간 import 는 §5-9 에서 따로 다룬다.

## 5. 함정과 대응

**1. 🔴 이미지가 안 뜨면 깨진 아이콘이 남는다 — 폴백이 필요하다.**
IPFS 공용 게이트웨이는 우리 통제 밖이고 [-704](https://ssafy.atlassian.net/browse/S15P21A503-704) 가 `ipfs.io` 에서 **429 를 실측**했다. 100행짜리 순위표에서
이미지가 전부 깨지면 지금(첫 글자)보다 **나쁜 화면**이 된다.
→ `MemberAvatar` 가 `onError` 로 실패를 기억하고 **첫 글자로 되돌린다.** 이 처리가 §3-9 에서 컴포넌트를
하나로 모으는 가장 큰 이유다.

**2. 🔴 한 화면이 게이트웨이를 100번 두드린다.**
`더 보기` 를 누르면 행이 100개이고, 자동 갱신이 30초마다 돈다. 각 `<img>` 가 우리 서버에 302 를 묻고
게이트웨이에서 이미지를 받는다.
→ ① `loading="lazy"` 로 화면 밖 행은 안 받는다 ② 리다이렉트에 `max-age=300` 이 이미 붙어 있고
(`nft-images.controller.ts`) **CID 가 내용 해시라 캐시가 완벽하다** — 같은 URL 이 다른 내용을 줄 수 없다.
③ 자동 갱신은 DOM 을 갈아치우지 않으므로(같은 `src`) 재요청이 안 난다.
⚠️ 그래도 **첫 로드의 동시 요청 수는 줄지 않는다.** 유저테스트 규모(발행자 몇 명)에서는 문제가 아니지만,
발행자가 많아지면 다시 볼 자리다.

**3. `MINTED` 만 쓴다 — `DECIDING` 이미지는 쓰면 안 된다.**
`DECIDING` 단계의 이미지는 `generatedImage`(DB 바이트)이고 **IPFS 에 핀되지 않았다.** CID 자체가 없다.
게다가 30분 안에 결정하지 않으면 폐기된다 — 남의 화면에 뜰 이유가 없다.
→ 질의에서 `status = 'MINTED' AND "imageCid" IS NOT NULL` 둘 다 건다. 하나만 걸면 안 된다.

**4. `nft_mints` 에 `userId` 유니크 제약이 없다.**
스키마상 한 사용자가 `MINTED` 행을 둘 가질 수 있다(실제로는 `NFT_ALREADY_MINTED` 가 막지만 **DB 가
보장하지 않는다**). 유니크를 가정하고 조인하면 **집계 행이 복제되어 정산 건수가 두 배가 된다.**
→ `DISTINCT ON ("userId") … ORDER BY "userId", "createdAt" DESC` 로 **사용자당 한 줄을 보장**한다.
가장 최근 것을 고른다.

**5. 상관 서브쿼리를 쓰면 사용자 수만큼 스캔한다.**
`(SELECT … WHERE m."userId" = b."userId" …)` 는 짧지만 그룹마다 한 번씩 돈다. `nft_mints` 에 `userId`
인덱스가 **없어**(있는 것은 `[status, createdAt]`) 그때마다 스캔이다.
→ §3-1 의 `DISTINCT ON` 서브쿼리는 `nft_mints` 를 **한 번만** 훑고 해시 조인한다. 인덱스를 새로
만들지 않아도 되므로 **마이그레이션이 필요 없다** — 이 티켓이 스키마를 안 건드리는 이유다.

**6. CID 가 스냅샷에 갇힌다.**
집계 스냅샷은 캐시된다(`CACHE_TTL_MS`). 그 파일 주석이 *"닉네임·구단이 스냅샷에 갇힌다"* 고 적어 둔
것과 같은 성질이다 — **카드를 방금 발행해도 랭킹에는 캐시가 만료돼야 뜬다.**
→ 감수한다. 닉네임과 같은 급의 지연이고, 발행 직후에 자기 순위를 새로고침하는 경로가 흔하지 않다.
결과 문서에 적는다.

**7. 카드 이미지는 정사각형이 아니다 — `object-cover` 여야 한다.**
아바타 원은 정사각인데 카드는 세로가 긴 그림이다. `object-contain`(구단 로고가 쓰는 것)을 그대로
쓰면 **위아래에 빈 띠가 생겨 원 안에 작은 직사각형**이 뜬다.
→ 사진은 `object-cover`(가운데를 채우며 잘라냄), **구단 로고는 `object-contain` 유지**. 로고 쪽 주석이
*"`object-contain` 을 빼면 로고가 눌린다 … SSG 는 1.69:1 이라 41% 찌그러진다"* 라고 경고해 둔 것을
사진 규칙과 섞지 않는다.

**8. 순위 목록이 구단을 두 번 말하게 된다.**
닉네임 옆 로고 + 아랫줄 `두산 베어스`. 시상대는 자리가 없어 로고만 쓰지만 목록에는 둘 다 들어간다.
→ **아랫줄 이름을 지우지 않는다.** 로고만으로는 10개 구단을 다 알아보지 못하고, 요청은 *"로고를
옮겨라"* 지 *"이름을 빼라"* 가 아니다. 중복이라는 사실은 결과 문서에 적고 판단은 남겨 둔다.

**9. 경계 — 두 방향 모두 자동 검사가 없다.**

| 넘는 것 | 검사되나 |
|---|---|
| BE: 랭킹 질의가 `nft_mints` 표를 조인한다 | ❌ depcruise 는 **import 만** 본다. raw SQL 의 테이블 조인은 안 잡힌다 |
| FE: `features/rankings` 가 `features/nft-cards` 를 import 한다 | ❌ depcruise 가 **be 만** 본다 (§4 주석) |

둘 다 **선례가 근거다.** BE 쪽은 이미 `users`·`betting_events` 를 같은 raw SQL 로 읽고 있고, 그 파일
머리주석이 *"적중 판정이 두 표의 컬럼 비교라 Prisma 의 `where` 가 표현하지 못한다"* 며 그 선택의
근거를 적어 뒀다 — 같은 계층에 한 칸 더 붙이는 것이라 새 결정이 아니다. **읽는 칸이 `imageCid`
하나뿐**이라는 것을 주석에 남긴다.
FE 쪽은 `features/rankings` 가 이미 `@/features/auth`(`formatBalance`)와
`@/features/betting-events`(`teamInfo` 경유)를 같은 방식으로 쓴다. `nftImageUrl` 은 **feature 의
public index 로 이미 내보내져 있고** 헤더 아바타가 쓰고 있다 — 새 구멍을 뚫는 것이 아니다.

**10. `me` 도 자동으로 CID 를 받는다.**
`RankingMeDto` 가 `RankingItemDto` 를 상속한다. 다만 **`MyStandingCard` 에는 아바타가 없어** 쓰이지
않는다 — 확인했다. 지금은 남는 칸이지만 봉투 일관성을 위해 그대로 둔다.

**11. 🔴 시상대 자리는 사용자로 keying 되지 않는다 — "실패" 상태가 남의 것에 묻는다.**
`PodiumSeat` 은 `place={1|2|3}` 로만 구분되고 `key` 가 없다 (`key` 는 바깥 `div` 에 `view.swapKey` 로
하나 있을 뿐이다). **순위가 바뀌면 같은 컴포넌트 인스턴스가 다른 사람을 그린다.**
→ 실패를 `boolean` 으로 들고 있으면, 1위의 이미지가 실패한 뒤 순위가 바뀌었을 때 **새 1위도 첫 글자로
나온다.** `MemberAvatar` 는 boolean 이 아니라 **실패한 CID 자체**를 들고 `cardImageCid !== failedCid`
로 판단한다. 그러면 `useEffect` 로 초기화할 필요도 없다.
(순위 목록은 `<li key={row.userId}>` 라 이 문제가 없지만, 컴포넌트가 하나이므로 규칙도 하나여야 한다.)

**12. FE 를 BE 보다 먼저 배포하면 랭킹 화면이 통째로 죽는다.**
`asNullableString(undefined, …)` 는 `null` 이 아닌 값을 `asString` 에 넘기고 거기서 `reject` 한다 —
`cardImageCid` 칸이 없는 응답을 받으면 **한 행이 아니라 파싱 전체가 예외**가 되어 오류 화면이 뜬다.
→ 새로 생기는 칸이라 **BE 를 먼저 배포한다.** 저장소의 다른 칸이 전부 같은 성질이라 파서를 느슨하게
바꾸지 않는다(그러면 진짜 계약 위반을 못 잡는다). 배포 순서로 푼다.

## 6. 하지 않을 것

- **구단대결 탭(`TeamBattleBoard`)을 건드리지 않는다.** 행이 사람이 아니라 팀이라 NFT 를 놓을 자리가
  없다. 착수 전에 확인받았다.
- **`MyStandingCard` 에 아바타를 새로 만들지 않는다.** 요청 범위 밖이다.
- **기본 아바타 이미지 에셋을 넣지 않는다.** 첫 글자 폴백을 그대로 쓴다 (확인받음).
- **`nft_mints` 에 인덱스·유니크 제약을 추가하지 않는다.** §5-5 의 질의로 필요가 없어졌고,
  스키마 변경은 `pnpm migrate` → `pnpm generate` 를 부르는 별개의 위험이다.
- **`nftImageUrl` 을 공용 위치로 옮기지 않는다.** 그 파일 주석이 *"쓰는 곳이 아직 이 feature 와 헤더
  뿐이어서 옮기지 않는다"* 고 적어 뒀다. 세 번째 사용처가 생겼지만 **여전히 feature 밖 import 로 충분**
  하고, 옮기면 멀쩡한 import 가 따라 움직인다. 옮길지는 네 번째 사용처에서 다시 본다.
- **아바타 크기·톤 옵션을 미리 만들지 않는다.** (§3-9)
- **랭킹 하한·캐시 수명을 건드리지 않는다.** [-855](https://ssafy.atlassian.net/browse/S15P21A503-855)·[-856](https://ssafy.atlassian.net/browse/S15P21A503-856) 의 몫이고 브랜치가 다르다.

## 8. 🔴 착수 뒤 설계 변경 — 동그라미에서 FUT 선수 카드로

§3-6~3-9 는 **동그란 아바타**를 전제로 썼다. 구현·검증을 마치고 담당자가 실물을 보고
*"동그라미로 보여주는 게 별로다. 목록과 상세 모달은 FIFA 선수 카드 디자인을 원한다"* 고 해
그 부분을 다시 만들었다. 아래가 실제로 한 것이고, **§3-6·3-8·3-9 보다 이쪽이 우선**이다.

### 8-1. 세 화면이 두 갈래로 갈린다

| 화면 | 모양 | 왜 |
|---|---|---|
| 순위 목록 · 회원 상세 | **FUT 방패 카드** (`MemberCard`) | 카드 NFT 는 *"내 선수 카드"* 다. 원으로 자르면 프로필 사진 한 장으로 읽혀 **물건의 성격이 사라진다** |
| 시상대 1~3위 | **동그라미** (`MemberAvatar`) | 메달 고리·월계관·후광이 **이미 카드 노릇**을 한다. 그 안에 카드를 넣으면 테두리가 세 겹이 된다 |

### 8-2. 틀은 인라인 SVG 로 **우리가 그린다**

🔴 **NFT 이미지를 카드로 쓰지 않는다 — 인물 사진으로만 쓴다.** 생성 카드의 비율이 아직 정해져
있지 않다 (`docs/ai_api_contract.md` §7 이 *"계약만 확정, 구현 전"*). 실측 표본은 **1024×1024
정사각**이었고, 담당자가 처음 준 CID 는 **1280×622 가로 사진**이었다. 원본 비율에 기대어 틀을
짜면 GPU 쪽이 정해지는 순간 화면이 깨진다.

```text
fe/src/features/rankings/components/MemberCard.tsx   (새 파일)
  { cardImageCid, nickname, team, size: 'sm' | 'lg' }
  sm = 목록 48×72 · lg = 상세 128×192   (viewBox 100×150 = 2:3)
```

겹치는 순서 — 바닥 그라데이션 → 세로 중앙 띠 → **사진(`slice`)** → 아래 패널 페이드 →
금 실선 → 구단색 선 → 금 테두리(굵게) → 금 테두리(얇은 밝은 선).

### 8-3. 방패 경로 — **두 번 틀렸다**

| 시도 | 무엇이 됐나 | 원인 |
|---|---|---|
| 1 | 밸런타인 **하트** | 어깨를 `C` 로 둥글게 솟구고 홈을 y=18 까지 파냈다 |
| 2 | **베어 문 자국** | 홈을 직선 두 개(`L41 4 L50 12 L59 4`)로 좁고 뾰족하게 꺾었다 |
| 3 (채택) | 방패 | 홈을 대칭 `C` 두 개로 **폭 24 · 깊이 7**, 모서리 반경 7 |

참고한 FUT 카드에서 홈은 **폭이 깊이의 세 배 가까이**이고 어깨에서 홈으로 선이 꺾이지 않고
이어진다. **곡선으로 멋을 내려 할수록 방패에서 멀어졌다.**

### 8-4. 카드 위에 글자를 올리지 않는다

한때 FIFA 처럼 **지표 값·닉네임·구단 로고**를 얹었고, 그것을 위해 짧은 표기를 만드는
`lib/cardMetric.ts` 까지 썼다. 담당자가 보고 되돌렸다. 근거가 옳다 —

- 셋 다 **바로 옆에 이미 글자로 있다.** 목록은 같은 행의 지표 열과 회원 칸이, 모달은 제목과
  능력치 표가 말한다
- 글자를 읽히게 하려면 사진 위에 어둠을 깔아야 하는데, **그 순간 보여주려던 사진이 가려진다**

`cardMetric.ts` 와 그 배선(`MemberDetailDialog` 의 `metric` prop)은 **지웠다.** 쓰지 않는 코드를
남기지 않는다.

**미발행자의 첫 글자만 예외다** — 사진을 *덮는* 글자가 아니라 사진이 *없을 때 자리를 지키는*
글자다.

### 8-5. 폴백 규칙을 훅으로 뺐다

`MemberCard`(목록·상세)와 `MemberAvatar`(시상대)가 같은 판단을 하므로
`lib/useCardImage.ts` 하나가 맡는다 — §5-11 의 "실패한 CID 를 기억한다" 가 여기 있다.

### 8-6. 이 변경으로 생긴 함정

**a. SVG `id` 를 상수로 박으면 안 된다.**
`clipPath`·`linearGradient` 는 **문서 전역**에서 id 로 찾는다. 목록에 카드가 17장이면 같은 id 가
17개가 되고 브라우저는 맨 처음 것만 쓴다. `useId()` 로 인스턴스마다 다르게 만든다.

**b. 안쪽 테두리를 `scale()` 로 만들면 안 된다.**
같은 경로를 0.88 로 줄여 겹쳤더니, **중심 기준 축소는 균일한 안쪽 여백이 아니라서** 중심에서 먼
아래 꼭짓점일수록 많이 당겨져 테두리에서 떨어졌다. 경로 오프셋 연산이 SVG 에 없으므로 **같은
경로에 얇은 밝은 선 한 줄**로 단차를 만든다.

**c. 예각에서 `strokeLinejoin` 기본값(miter)이 혹을 만든다.**
방패 아래 꼭짓점에서 선이 두께의 몇 배로 튀어나온다. `round` 로 바꾼다.

**d. 금 실선·구단선을 어두운 면 위에 놓아야 한다.**
처음엔 페이드가 옅은 높이에 뒀더니 **선수 가슴 위에 금색 줄이 그어진** 꼴이었다. 페이드를
y=80 부터 62% 지점에서 완전 불투명으로 만들고, 두 줄을 그 아래(y=118·126)로 내렸다.

**e. 금색을 시상대 메달과 같은 값으로 묶는다.**
한 화면에 금이 두 군데(1위 고리·카드 테두리) 나오는데 색이 다르면 **다른 등급처럼 읽힌다.**
`Podium.tsx` 의 `MEDALS[1]` 과 같은 값을 쓰고, 고칠 때 함께 고치라고 주석에 적었다.

**f. 목록 행이 63px → 96px 로 커진다.**
17행이면 페이지가 560px 쯤 길어진다. 담당자가 카드 크기를 고르면서 확인한 대가다.

---

## 7. 열린 질문

**⚠️ 이 브랜치는 아직 머지되지 않은 [-855](https://ssafy.atlassian.net/browse/S15P21A503-855)·[-856](https://ssafy.atlassian.net/browse/S15P21A503-856) 과 파일이 겹친다.**

| 파일 | -855 | -856 | -858 |
|---|---|---|---|
| `dto/rankings.response.dto.ts` | 문구 | 문구 | **칸 추가** |
| `rankings.controller.ts` | 문구 | 문구 | **매핑 한 줄** |
| `ranking-board.ts` | 상수 | — | **타입 한 칸** |
| `PersonalRankingList.tsx` | — | — | 레이아웃 |
| `RankingsPage.tsx` | 문구 | 주석 | — |

셋 다 `develop` 에서 딴 독립 브랜치라 **머지 순서에 따라 충돌이 난다.** 겹치는 위치가 서로 달라
해소는 쉽지만, 순서를 정해 두는 편이 낫다 — **-856 → -858 → -855** 를 제안한다
(-855 는 유저테스트 후 revert 할 변경이라 마지막에 얹어야 되돌릴 때 나머지가 안 딸려 나간다).

이 판단이 필요 없다면(세 MR 을 한꺼번에 올릴 생각이면) 그대로 진행해도 된다.
