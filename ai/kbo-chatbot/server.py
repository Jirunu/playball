"""챗봇 확인용 테스트 웹 서버. 실행: python server.py (http://localhost:8010)"""

import sys

if sys.stdout.encoding and sys.stdout.encoding.lower() != "utf-8":
    sys.stdout.reconfigure(encoding="utf-8")

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

import vector_store
from answer import generate_answer
from embeddings import embed_batch
from guardrails import EVASIVE_RESPONSE, contains_banned_prediction_language
from retriever import retrieve, where_for_question

app = FastAPI()
# 로컬 HTML(file://)에서 직접 호출해 테스트할 수 있게 허용 - kbo-scraper의
# schedule_server.py와 동일한 설정.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


class ChatRequest(BaseModel):
    question: str


class Source(BaseModel):
    text: str
    distance: float


class ChatResponse(BaseModel):
    answer: str
    sources: list[Source]


class RetrieveRequest(BaseModel):
    question: str
    k: int = 3


class RetrievedChunk(BaseModel):
    text: str
    distance: float
    metadata: dict


class RetrieveResponse(BaseModel):
    chunks: list[RetrievedChunk]


@app.post("/api/chat", response_model=ChatResponse)
def chat(req: ChatRequest) -> ChatResponse:
    question = req.question.strip()
    if not question:
        return ChatResponse(answer="질문을 입력해주세요.", sources=[])

    if contains_banned_prediction_language(question):
        return ChatResponse(answer=EVASIVE_RESPONSE, sources=[])

    chunks = retrieve(question, where=where_for_question(question))
    answer = generate_answer(question, chunks)
    sources = [Source(text=c["text"], distance=c["distance"]) for c in chunks]
    return ChatResponse(answer=answer, sources=sources)


@app.post("/api/retrieve", response_model=RetrieveResponse)
def api_retrieve(req: RetrieveRequest) -> RetrieveResponse:
    """원본 청크(텍스트+거리+메타데이터)만 반환 - 답변 생성은 안 함.

    ai/server의 /qna가 RAG 검색만 이 서버에 맡기고, 가드레일·프롬프트·세션 맥락 등
    답변 생성 로직은 자기 쪽에서 처리하기 위해 쓰는 엔드포인트.
    """
    question = req.question.strip()
    if not question:
        return RetrieveResponse(chunks=[])

    chunks = retrieve(question, k=req.k, where=where_for_question(question))
    return RetrieveResponse(
        chunks=[
            RetrievedChunk(text=c["text"], distance=c["distance"], metadata=c["metadata"])
            for c in chunks
        ]
    )


class IndexChunkRequest(BaseModel):
    event_id: str
    text: str
    game_date: str  # "YYYY-MM-DD"


class IndexChunkResponse(BaseModel):
    ok: bool
    deleted_stale_ids: list[str]


class PregameChunkSummary(BaseModel):
    id: str
    game_date: str | None
    text: str


class ListPregameChunksResponse(BaseModel):
    chunks: list[PregameChunkSummary]


@app.get("/api/index", response_model=ListPregameChunksResponse)
def list_pregame_chunks() -> ListPregameChunksResponse:
    """저장된 사전요약 청크 목록(S15P21A503-695) - 로컬 테스트 도구에서 확인용."""
    return ListPregameChunksResponse(chunks=[PregameChunkSummary(**r) for r in vector_store.list_pregame_chunks()])


class PregameChunkText(BaseModel):
    text: str


@app.get("/api/index/{event_id}", response_model=PregameChunkText)
def get_pregame_chunk(event_id: str) -> PregameChunkText:
    """event_id 하나로 사전요약 청크를 단건 조회한다(S15P21A503-696) -
    ai/server의 qna_service가 질문마다 호출하는 캐시 조회 경로."""
    text = vector_store.get_pregame_chunk(event_id)
    if text is None:
        raise HTTPException(status_code=404, detail="해당 event_id의 사전요약 캐시가 없습니다.")
    return PregameChunkText(text=text)


@app.post("/api/index", response_model=IndexChunkResponse)
def index_chunk(req: IndexChunkRequest) -> IndexChunkResponse:
    """경기 하나의 사전요약을 청크로 저장한다(S15P21A503-695) - ai/server가
    /api/pregame 응답을 여기로 write-through 캐싱할 때 호출한다. 저장 직후
    오늘 아닌 사전요약 청크를 같이 정리한다(별도 배치 없음)."""
    vector = embed_batch([req.text])[0]
    vector_store.upsert_pregame_chunk(req.event_id, req.text, vector, req.game_date)
    deleted_ids = vector_store.cleanup_stale_pregame_chunks()
    return IndexChunkResponse(ok=True, deleted_stale_ids=deleted_ids)


app.mount("/", StaticFiles(directory="static", html=True), name="static")


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=8010)
