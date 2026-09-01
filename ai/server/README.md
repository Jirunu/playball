# kbo-ai-server

AI 파트 독립 FastAPI 서버. `/summary`, `/qna`, `/pregame`을 담당하며
블록체인/프론트/백엔드 파트와는 API 계약으로만 연동한다. `/recap`은 `ai/kbo-scraper`
(`schedule_server.py`), RAG 검색은 `ai/kbo-chatbot`(HTTP로 호출)이 각각 맡는다 — 설계
원칙은 `../CLAUDE.md` 참고.

## 실행

```bash
cd ai/server
uv sync
uv run uvicorn kbo_ai_server.main:app --reload
```

환경변수는 `ai/.env` 하나를 공유한다 (앱마다 로컬 `.env`를 따로 두지 않음). 아직 없으면
`ai/.env.example`을 `ai/.env`로 복사해서 값을 채운다.

`http://localhost:8000/health` 로 기동 확인.

## 테스트

```bash
uv run pytest
```

## 구조

```text
src/kbo_ai_server/
├── main.py         # FastAPI 앱 엔트리포인트
├── config.py       # 환경변수 설정 (pydantic-settings)
├── routers/        # health, summary, qna, pregame
├── services/       # 서비스 로직 (summary_service, qna_service, rag_client,
│                   #   session_store, naver_news_service)
├── guardrails/      # prediction_filter(승패예측 금지), input_filter(욕설/길이)
└── models/         # 요청/응답 스키마
tests/
```
