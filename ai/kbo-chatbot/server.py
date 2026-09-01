"""챗봇 확인용 테스트 웹 서버. 실행: python server.py (http://localhost:8010)"""

import sys

if sys.stdout.encoding and sys.stdout.encoding.lower() != "utf-8":
    sys.stdout.reconfigure(encoding="utf-8")

from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from answer import generate_answer
from guardrails import EVASIVE_RESPONSE, contains_banned_prediction_language
from retriever import retrieve, where_for_question

app = FastAPI()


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


app.mount("/", StaticFiles(directory="static", html=True), name="static")


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=8010)
