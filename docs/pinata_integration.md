# Pinata(IPFS) 연동 — NFT 이미지 핀

> **상태: 구현 완료.** 클라이언트는 [`be/src/clients/pinata/`](../be/src/clients/pinata/) 에 있고,
> NFT 발행 라우트 5개가 `be/src/modules/nft/nft-mints.controller.ts` 에 있다.
> 원래는 BE 워커가 무엇을 호출하게 되는지를 **먼저 고정**해 두려고 쓴 문서이고,
> 지금은 **구현이 따르는 계약**으로 읽는다.
> 작성: [S15P21A503-691](https://ssafy.atlassian.net/browse/S15P21A503-691) (2026-09-16)
> · 구현: [-716](https://ssafy.atlassian.net/browse/S15P21A503-716)(클라이언트) ·
> [-758](https://ssafy.atlassian.net/browse/S15P21A503-758) ·
> [-759](https://ssafy.atlassian.net/browse/S15P21A503-759) ·
> [-760](https://ssafy.atlassian.net/browse/S15P21A503-760)
> · 결정 근거 [`adr/0014-nft-image-pin-on-mint.md`](./adr/0014-nft-image-pin-on-mint.md)
> · 확인 기준 Pinata v3

---

## 0. 이 문서가 있는 이유

**BE 워커가 호출하는 Pinata API 는 셋뿐이다.**

| 하는 일 | 호출 |
|---|---|
| 업로드 | `POST https://uploads.pinata.cloud/v3/files` |
| 삭제 | `DELETE https://api.pinata.cloud/v3/files/public/{id}` |
| 열람 | `GET https://<게이트웨이>/ipfs/{cid}` |

Pinata 문서는 SDK · 그룹 · 서명 · 비공개 파일까지 넓고, 그중 우리가 쓰는 범위가 어디까지인지
공식 문서만 봐서는 드러나지 않는다. **쓰는 셋과 그 셋에서 틀리기 쉬운 자리**만 적는다.

### 이 문서의 수명

구현되면 호출 코드가 정본이 된다. 그때 이 문서는 요청·응답 표를 걷어내고 **"왜 이렇게
정했나"** 와 **한도**만 남긴다. 두 곳이 같은 필드 목록을 들고 있으면 반드시 어긋난다.

---

## 1. 왜 IPFS 인가

컨트랙트는 파일을 담지 못한다. ERC-721 이 정하는 것은 `tokenURI(uint256) returns (string)`
하나이고, 파일을 온체인에 넣는 것은 가능하지도 않다 — 새 32바이트 슬롯 하나가 `SSTORE`
20,000 가스라 100KB 이미지는 약 64,000,000 가스이고 **Polygon 블록 가스 한도(약 30,000,000)
보다 크다.** 이미지 하나가 블록 하나에 안 들어간다.

그래서 이미지는 IPFS 에 두고 **CID 만** 체인에 넣는다.

**메타데이터 JSON 은 올리지 않는다.** 컨트랙트가 이미지 CID 만 저장하고 `tokenURI()` 가
`data:application/json;base64,…` 를 조립해 돌려준다. `view` 함수라 가스가 들지 않는다.
그래서 **NFT 하나당 Pinata 파일도 하나**다. 근거와 기각한 대안은 ADR-0014 에 있다.

---

## 2. 키

대시보드 **API Keys** 에서 발급한다. 스코프 둘이면 된다.

| 스코프 | 용도 |
|---|---|
| `pinning.pinFileToIPFS` | 업로드 |
| `pinning.unpin` | 경합 정리용 삭제 |

발급하면 **JWT** 가 나온다. 실제로 쓰는 값은 이것 하나다 — API key · secret 은 쓰지 않는다.

> 🔴 **`PINATA_JWT` 는 비밀값이다.** `CHAIN_RPC_URL` 과 같은 취급을 받는다
> ([`../infra/PROD-SETUP.md`](../infra/PROD-SETUP.md) §1-5). `/etc/pred-block/prod.env` 에만
> 넣고 저장소에 적지 않는다. `echo`·`cat` 으로 꺼내지 않는다 — 셸 히스토리에 남는다.

**Gateway** 탭의 전용 도메인(`<이름>.mypinata.cloud`)도 확인해 둔다. 4 절에서 쓴다.

---

## 3. 업로드

```bash
curl -X POST https://uploads.pinata.cloud/v3/files \
  -H "Authorization: Bearer $PINATA_JWT" \
  -F "file=@generated.png" \
  -F "network=public"
```

> 🔴 **`network=public` 을 빠뜨리지 않는다.** 기본값이 `private` 이라, 빠뜨리면 업로드는
> 성공하는데 게이트웨이로 읽히지 않는다. 화면에서야 드러난다.

```ts
const form = new FormData()
form.append('file', new File([imageBytes], `${id}.png`, { type: 'image/png' }))
form.append('network', 'public')

const res = await fetch('https://uploads.pinata.cloud/v3/files', {
  method: 'POST',
  headers: { Authorization: `Bearer ${jwt}` },
  body: form,
})
const { data } = await res.json()
```

### 응답에서 챙길 두 값

| 필드 | 예 | 용도 |
|---|---|---|
| `cid` | `bafybeihgxdzljxb26q6nf3r3eif…` | 컨트랙트에 저장. `ipfs://<cid>` |
| `id` | `349f1bb2-5d59-4cab-9966-…` | **삭제할 때 필요.** CID 로는 못 지운다 |

> 🔴 **`id` 를 저장하지 않으면 정리를 못 한다.** 행에 `pinataFileId` 컬럼이 필요하다.
> 삭제 엔드포인트가 CID 가 아니라 이 id 를 받는다.

**재시도는 안전하다.** 같은 바이트는 항상 같은 CID 라 중복 업로드가 새 내용을 만들지 않는다.

---

## 4. 삭제

```bash
curl -X DELETE https://api.pinata.cloud/v3/files/public/<id> \
  -H "Authorization: Bearer $PINATA_JWT"

# 성공 시 {"data": null}
```

**경합 정리 전용이다.** 같은 사용자가 민팅을 두 번 눌러 두 워커가 동시에 올렸을 때,
`imageCid` 기록에 실패한 쪽이 방금 올린 것을 되돌린다 (5 절).

> ⚠️ **`unpin` 은 회수가 아니다.** 우리 핀을 떼는 것이지 네트워크에서 지우는 것이 아니다.
> 이미 전파됐다면 CID 를 아는 누구나 계속 가져갈 수 있다. **직후 정리에만 쓴다.**

---

## 5. 호출 순서

되돌릴 수 없는 단계(체인 전송) 앞에 되돌릴 수 있는 관문을 둔다.
**③ 을 통과한 행에서만 전송이 나간다.**

```
① 진행 중 행 확인      이 사용자에게 MINTING 상태 행이 있으면 중단
      ↓                편의 장치이지 보증은 아니다
② Pinata 업로드        cid · id 수신
      ↓
③ imageCid 기록        ← 관문. 부분 유니크 인덱스가 1인 1민팅을 강제
      ↓
④ 실패하면 unpin       유니크 위반이면 ②의 id 로 지우고 종료
      ↓
⑤ 체인 전송            서명본을 먼저 저장하고 브로드캐스트
```

```sql
CREATE UNIQUE INDEX nft_mints_user_pinned_unique
    ON nft_mints ("userId") WHERE "imageCid" IS NOT NULL;
```

**Prisma 스키마로는 표현할 수 없다.** 잔액 무결성 제약([`adr/0010-balance-check-constraints.md`](./adr/0010-balance-check-constraints.md))
과 같이 마이그레이션에 직접 쓰고 스키마에는 주석으로 남긴다.

⑤ 는 충전 민팅(`be/src/modules/point-transactions/charge-mint.worker.ts`)과 같은 방식이다 —
서명본을 저장해 두고 실패 시 **같은 바이트를 재전송**한다. 새로 서명하지 않는다.

---

## 6. 열람

```
https://<전용게이트웨이>.mypinata.cloud/ipfs/<cid>
```

FE 가 `ipfs://<cid>` 를 이 형태로 바꿔 `<img src>` 에 넣는다.

> 🔴 **컨트랙트에는 게이트웨이 주소를 넣지 않는다.** 업체에 영구히 묶인다.
> 체인에 들어가는 것은 `ipfs://<cid>` 뿐이고, 게이트웨이 변환은 FE 가 한다.

**브라우저 캐시가 대역폭을 좌우한다.** CID 가 내용의 해시라 같은 URL 이 다른 내용을 줄 수
없어 캐시하기에 완벽하다. 두 가지만 지킨다.

- `<img src>` 로 직접 쓴다. `fetch` 로 받아 blob 으로 만들면 캐시 이점이 줄어든다
- 캐시를 깨는 쿼리스트링(`?t=…`)을 붙이지 않는다

> ⚠️ **축소본 쿼리는 여기 해당하지 않는다** (S15P21A503-912). 막는 것은 *"값이 매번 달라져
> 캐시를 무력화하는 쿼리"* 다. `?w=96` 은 **그리는 자리의 크기**라 값이 고정이고, 같은 CID +
> 같은 폭이면 언제나 같은 바이트다 — 캐시가 그대로 완벽하고, 받는 양이 949KB → 1.8KB 라
> **오히려 더 잘 듣는다.**
>
> 🔴 대신 **폭을 재시도용으로 흔들지 않는다.** 그 순간 그것이 곧 `?t=…` 다.

### 게이트웨이는 전용을 쓴다 (S15P21A503-912)

공용 `gateway.pinata.cloud` 는 **첫 바이트까지 3.4~7.0초**가 걸렸다. 전송량 문제가 아니다 —
HEAD 요청도 5.6초였고, CDN 이 `CF-Cache-Status: HIT` 를 주면서도 그랬다. 전용 게이트웨이
(`<이름>.mypinata.cloud`)로 바꾸니 **0.48초**다.

전용이라야 위의 `?img-width=` 축소가 동작하는 것도 크다 — **공용은 파라미터를 무시하고
원본을 그대로 준다.** 값은 `IPFS_GATEWAY_BASE_URL` 이고 기본값이 전용으로 맞춰져 있다.

---

## 7. 한도

무료 플랜이다. **셋의 성격이 다르다.**

| 항목 | 값 | 성격 |
|---|---|---|
| 저장 | 1 GB | 누적. 지우지 않으면 안 줄어든다 |
| 파일 수 | **500 개** | 누적. NFT 하나당 파일 하나이므로 **NFT 500 개가 상한** |
| 대역폭 | 10 GB / 월 | 월간 소모. 매월 0 으로 리셋 |

대역폭은 전송량이다. 2MB 이미지 기준 **월 5,000 회 조회**에 해당한다. 업로드가 포함되는지는
Pinata 문서가 정의하지 않았지만, 100 개 × 2MB = 200MB 라 어느 쪽이든 읽기가 대부분을 차지한다.

> ⚠️ **초과 시 동작이 문서에 없다.** 하드 스톱인지 과금인지 확인되지 않았다.
> 시연 중 이미지가 안 뜨는 것이 가장 곤란하므로 **대시보드에서 소모를 주기적으로 본다.**

---

## 8. 이 문서가 다루지 않는 것

- **NFT 컨트랙트** — ERC-721 구현, OpenZeppelin 도입 여부, 중복 민팅 온체인 가드
- **생성 파이프라인** — 업로드 → GPU 생성 → 결정(30분) → 민팅의 상태 전이와 큐 설계
- **인덱서** — NFT 컨트랙트가 세 번째 감시 주소가 되면 틱당 `eth_getLogs` 가 2 회에서 3 회로
  늘어 RPC 소모가 약 40% 증가한다 (`be/src/indexer/indexer.service.ts:173`)
- **핀 소실 대비** — 확정 시 `imageData` 를 비우므로 재핀할 원본이 남지 않는다.
  **핀이 끊기면 이미지를 되살릴 수 없다** (ADR-0014 가 감수하기로 한 제약)

---

## 9. 참고

- 결정과 기각한 대안 — [`adr/0014-nft-image-pin-on-mint.md`](./adr/0014-nft-image-pin-on-mint.md)
- 비밀값 주입 절차 — [`../infra/PROD-SETUP.md`](../infra/PROD-SETUP.md) §1-5
- Pinata 공식 문서 — `docs.pinata.cloud`
