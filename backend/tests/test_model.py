import json

import httpx
import pytest
from tutor.config import Settings
from tutor.model import ModelError, TutorModel, ground_vocabulary
from tutor.schemas import SessionInput, TutorReply


def install_transport(monkeypatch, payloads):
    real_client = httpx.AsyncClient
    requests = []

    def respond(request):
        requests.append(json.loads(request.content))
        return httpx.Response(200, json={"message": {"content": json.dumps(payloads.pop(0))}})

    transport = httpx.MockTransport(respond)
    monkeypatch.setattr(httpx, "AsyncClient", lambda **kw: real_client(transport=transport, **kw))
    return requests


@pytest.mark.asyncio
async def test_filters_invented_and_cosmetic_corrections(monkeypatch):
    requests = install_transport(
        monkeypatch,
        [
            {
                "reply": "Bonjour !",
                "translation": "Hello!",
                "corrections": [
                    {"original": "missing quote", "corrected": "something", "explanation": "wrong"},
                    {"original": "s’il", "corrected": "s'il", "explanation": "cosmetic"},
                    {
                        "original": "une café",
                        "corrected": "un café",
                        "explanation": "masculine noun",
                    },
                ],
            },
            {"approved": ["C1"]},
        ],
    )
    session = {"config": SessionInput().model_dump(), "turns": []}
    answer, metrics = await TutorModel(Settings()).reply(session, "une café s’il vous plaît", [])
    assert [c.corrected for c in answer.corrections] == ["un café"]
    assert metrics["rejected_corrections"] == 2
    assert requests[0]["stream"] is False
    assert requests[0]["messages"][0]["role"] == "system"


@pytest.mark.asyncio
async def test_invalid_output_retries_once(monkeypatch):
    requests = install_transport(monkeypatch, [{"reply": ""}, {"reply": ""}])
    with pytest.raises(ModelError, match="invalid answer"):
        await TutorModel(Settings()).reply(
            {"config": SessionInput().model_dump(), "turns": []}, "Bonjour", []
        )
    assert len(requests) == 2


@pytest.mark.asyncio
@pytest.mark.parametrize("approved", [[], [True], "0", None])
async def test_uncertain_review_omits_correction(monkeypatch, approved):
    install_transport(
        monkeypatch,
        [
            {
                "reply": "What do you cook?",
                "translation": "Que cuisinez-vous ?",
                "corrections": [
                    {
                        "original": "I like cooking",
                        "corrected": "I love cooking",
                        "explanation": "stronger",
                    }
                ],
            },
            {"approved": approved},
        ],
    )
    answer, metrics = await TutorModel(Settings()).reply(
        {"config": SessionInput().model_dump(), "turns": []}, "I like cooking", []
    )
    assert not answer.corrections
    assert metrics["rejected_corrections"] == 1


def test_vocabulary_examples_come_from_reply():
    answer = TutorReply(
        reply="Tu veux visiter le Louvre ?",
        vocabulary=[
            {"term": "visiter", "meaning": "to visit", "example": "An invented bad example"},
            {"term": "musée", "meaning": "museum", "example": "Unrelated example"},
        ],
    )
    ground_vocabulary(answer)
    assert len(answer.vocabulary) == 1
    assert answer.vocabulary[0].example == answer.reply
