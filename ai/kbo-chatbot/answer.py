"""검색된 근거 청크를 바탕으로 GMS에 답변 생성을 요청한다."""

from openai import OpenAI

from config import settings

_client = OpenAI(api_key=settings.gms_api_key, base_url=settings.gms_base_url)

_SYSTEM_PROMPT = """당신은 KBO(한국 프로야구) 선수 기록 데이터를 근거로 답변하는 도우미입니다.

사용자 메시지에 주어지는 "근거 문장"들은 실제 KBO 정규시즌 기록입니다.

반드시 지킬 규칙:
1. 근거 문장에 실제로 있는 사실만 답변에 사용합니다. 근거에 없는 수치·시즌·선수를 추측하거나
   지어내지 않습니다.
2. 근거가 질문에 답하기에 불충분하면 "제공된 데이터로는 답변하기 어렵습니다"라고 답합니다.
3. 승패 예측·확률·추천 표현은 쓰지 않습니다.
4. 간결하고 사실 위주로 답합니다."""


def generate_answer(question: str, chunks: list[dict]) -> str:
    if not chunks:
        return "관련된 근거 데이터를 찾지 못했습니다."

    context = "\n".join(f"- {c['text']}" for c in chunks)
    user_content = f"질문: {question}\n\n근거 문장:\n{context}"

    response = _client.chat.completions.create(
        model=settings.gms_chat_model,
        messages=[
            {"role": "system", "content": _SYSTEM_PROMPT},
            {"role": "user", "content": user_content},
        ],
    )
    return response.choices[0].message.content.strip()
