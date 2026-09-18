# S15P21A503-753 — NFT 이미지 생성 API 계약 확정 (결과)

- **티켓**: [S15P21A503-753](https://ssafy.atlassian.net/browse/S15P21A503-753)
- **브랜치**: `docs/S15P21A503-753-nft-image-gen-api-contract`
- **계획 문서**: [plan/ai/S15P21A503-753-nft-image-gen-api-contract.md](../../plan/ai/S15P21A503-753-nft-image-gen-api-contract.md)
- **결과**: `docs/ai_api_contract.md`에 "7. NFT 이미지 생성 API 계약(GPU 서버 ↔ BE)"
  섹션을 추가했다. 폴링 기반 2-엔드포인트(`POST /nft/generate` 시작 · `GET
  /nft/generate/{job_id}` 조회) 구조로 확정. **문서·결정만, 구현은 S15P21A503-754.**

## 구조 — 무엇이 바뀌었는지

```
docs/ai_api_contract.md
  └─ 7. NFT 이미지 생성 API 계약 (GPU 서버 ↔ BE)   (신규 섹션)
       ├─ 7-1 왜 폴링인가
       ├─ 7-2 POST /nft/generate
       ├─ 7-3 GET /nft/generate/{job_id}
       ├─ 7-4 폴링 주기·소요 시간 상한 (잠정)
       └─ 7-5 이 계약이 다루지 않는 것
```

## 그다음 코드 — 왜 이렇게 했는가

먼저 BE 쪽 기존 코드를 조사했다 - `nft-mints.controller.ts`에 상태 조회·결과
이미지 조회·민팅·서명 제출은 이미 다 있는데, **"사진 업로드 → 생성 시작"
엔드포인트가 통째로 없었다.** `nft_mints` 스키마의 `GENERATING`→`DECIDING` 전이도
정의만 있고 트리거하는 코드가 없었다 - 이 계약이 그 빈 자리를 메운다.

**폴링 방식**은 선택의 여지가 없었다 - ADR-0014 §맥락 ④가 "EC2는 80·443 인바운드가
막혀 있어 콜백을 쓸 수 없다"고 이미 못박아뒀다. 유일한 선택지는 BE가 GPU를
주기적으로 찔러보는 구조다.

**이미지를 `data:` URI로 주고받기로 한 것**은 새로 정한 게 아니라 기존 관례를
따른 것이다 - BE의 `GeneratedImageResponseDto`가 이미 같은 이유(전역
`ResponseInterceptor`가 `Buffer`를 못 통과시킴)로 이 형식을 쓰고 있어서, 새
형식을 만들면 두 가지 규칙이 생긴다.

**소요 시간 상한(180초)과 폴링 TTL 정책은 잠정값이다** - GPU 서버의 실제 생성
처리 시간을 이 저장소 안에서는 알 방법이 없다(GPU 서버는 별도 머신이고 git
동기화도 안 되어 있음, 이전 세션에서 이미 확인된 사실). 그래서 문서에 "잠정"이라고
명시하고, GPU 쪽 확인이 필요한 항목은 별도 handoff 문서로 정리해 전달한다.

## 검증 결과

- 문서 내용이 완료 기준 4가지(요청·응답 형식 / 결과 전달 방식 / 실패·타임아웃 표현 /
  소요 시간 상한)를 전부 다루는지 확인 - 충족.
- 기존 `ai_api_contract.md`의 표·코드블록 스타일과 일관되게 작성.
- 코드 변경이 없는 문서 전용 티켓이라 `pytest`/`ruff` 대상 아님(CLAUDE.md §5 -
  문서만 바뀐 티켓은 린트·타입체크 대상이 아니라고 결과 문서에 명시).

## 아직 안 끝난 것 / 남은 위험

- **소요 시간 상한(180초)이 실측값이 아니다.** GPU 서버에서 실제 생성 시간을
  확인해서 조정해야 한다 - handoff 문서로 요청함(바탕화면).
- **job TTL(오래된 job_id 정리) 정책이 GPU 쪽에서 아직 안 정해졌다** - 마찬가지로
  handoff에 포함.
- 구현(S15P21A503-754)은 이 계약을 기반으로 GPU 서버 쪽에 실제로 만들어야 한다 -
  이 저장소 밖(GPU 서버, git 미동기화)이라 별도 진행.
