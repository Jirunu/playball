# S15P21A503-670 — /qna의 팀간 상대전적 답변이 근거 청크 안 다른 팀 기록과 뒤섞이는 문제 수정 (계획서)

| 항목 | 내용 |
|---|---|
| 티켓 | [S15P21A503-670](https://ssafy.atlassian.net/browse/S15P21A503-670) |
| 제목 | [AI] /qna의 팀간 상대전적 답변이 근거 청크 안 다른 팀 기록과 뒤섞여 잘못된 수치로 답하는 문제 수정 |
| 브랜치 | `bugfix/S15P21A503-670-qna-head-to-head-chunk-split` |
| 담당 | 박진우 |
| 상위 에픽 | 없음 (독립 Task, 배포 임박으로 신속 진행) |
| 완료 기준 | `chunking.py`가 팀당 상대팀 하나씩 별도 청크로 생성한다. 재임베딩(`indexer.py`) 후 "KIA랑 NC 상대전적 어때?"가 정확한 수치(2승 7패)로 답변된다. |

## 왜 이 작업이 필요한가

EC2 실측: "KIA랑 NC 상대전적 어때?"에 "KIA가 NC 상대로 11승 2패로
앞서고 있습니다"로 잘못 답변됐다.

실제 데이터(`kbo_2026_teamrank.json`) 확인 결과 KIA vs NC는 2승 7패(NC가
앞섬)가 맞다 - KIA 행: `"NC": "2-7-0"`, NC 행: `"KIA": "7-2-0"`으로 서로
정합적이다. "11승 2패"는 어디에도 없는 조합인데, KIA 행의 다른
항목(`"키움": "11-4-0"`)에서 "11"이 온 것으로 보인다.

원인: `chunking.py`의 `_team_head_to_head_text()`가 한 팀의 상대팀 9개
전적을 전부 한 문장에 몰아넣는다:

```python
def _team_head_to_head_text(r):
    matchups = ", ".join(f"{opponent} {record}" for opponent, record in r["vs"].items())
    return f"2026시즌 {r['team']} 팀간 상대전적(승-패-무 순): {matchups}. {r['team']} 시즌 전체 성적 {r['total']}."
```

생성되는 문장 예: "2026시즌 KIA 팀간 상대전적(승-패-무 순): 삼성 9-5-0,
KT 3-6-0, LG 4-7-0, 두산 7-8-0, NC 2-7-0, 롯데 9-4-1, 한화 9-6-0, SSG
9-3-1, 키움 11-4-0. KIA 시즌 전체 성적 63-50-2." - 이렇게 9개 팀의
비슷한 형태(팀명 + W-L-D) 숫자 목록이 한 문장에 조밀하게 이어지면,
LLM이 특정 상대팀 항목을 정확히 추출하지 못하고 인접한 다른 팀 기록과
섞어버리는 것으로 추정된다.

## 현재 상태

`ai/kbo-chatbot/chunking.py`의 `build_team_head_to_head_chunks()`가
팀당 청크 하나(9개 상대팀 정보 포함)를 생성한다.

## 무엇을 할 것인가

1. `_team_head_to_head_text()`를 상대팀 하나 단위로 바꾼다:
   ```python
   def _team_head_to_head_text(team: str, opponent: str, record: str) -> str:
       return f"2026시즌 {team} vs {opponent} 상대전적(승-패-무 순): {record}."
   ```
2. `build_team_head_to_head_chunks()`가 각 팀의 `vs` 딕셔너리를 순회하며
   상대팀당 청크 하나씩(총 팀 수 x 9) 생성하도록 바꾼다. `chunk_id`도
   상대팀을 포함해 고유하게 만든다(`teamh2h-2026-{team}-{opponent}`).
   `total`(시즌 전체 성적)은 이 티켓 범위 밖 - 필요하면 팀 순위
   청크(`team_rank`)에 이미 있는 `w`/`l`/`d`로 커버된다.
3. metadata에 `team`(질문한 팀 기준 하나)뿐 아니라 상대팀 정보도 텍스트
   안에 명시되므로 검색은 기존 임베딩 유사도로 충분하다 - 별도 `where`
   필터 추가는 하지 않는다(이번 범위 밖, 필요성이 확인되면 별도 검토).

## 검증

1. 로컬에서 `build_team_head_to_head_chunks()`를 호출해 KIA-NC 청크가
   "2026시즌 KIA vs NC 상대전적(승-패-무 순): 2-7-0."처럼 단독으로
   깔끔하게 생성되는지 확인.
2. **재임베딩 필요**: 이 변경은 청크 텍스트를 바꾸는 것이라
   `indexer.py`(diff는 텍스트 비교 기반이라 자동으로 변경분만 재색인함,
   S15P21A503-611 확인 내용 참고)를 pgvector에 접근 가능한 환경(GPU
   서버 또는 EC2)에서 재실행해야 실제로 반영된다 - **이건 내가 직접
   실행할 수 없으니 사용자가 진행**.
3. 재임베딩 후 EC2에서 "KIA랑 NC 상대전적 어때?"가 정확한 수치(2승
   7패, NC가 앞섬)로 답변되는지 최종 확인.

## 하지 않을 것

- `total`(시즌 전체 성적) 청크는 별도로 안 만든다 - `team_rank` 청크가
  이미 커버한다.
- 청크 검색에 상대팀 메타데이터 `where` 필터를 추가하지 않는다 - 상대팀
  하나당 청크 하나로 이미 충분히 좁혀져서 추가 필터가 급하지 않다.

## 열린 질문

- 재임베딩을 누가/언제 실행할지 - 사용자 확인 필요.