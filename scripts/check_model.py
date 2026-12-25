import asyncio
import json
from pathlib import Path

from tutor.config import Settings
from tutor.model import TutorModel
from tutor.schemas import SessionInput


async def main():
    results = []
    for lang, text in [
        ("fr", "Bonjour, je voudrais un café et une sandwich, s’il vous plaît."),
        ("es", "Me gusta cocinar los fines de semana. ¿Y tú?"),
        ("vi", "Tôi muốn luyện nói về công việc của mình."),
    ]:
        answer, metrics = await TutorModel(Settings()).reply(
            {
                "config": SessionInput(
                    language=lang, level="A2", topic="Everyday conversation"
                ).model_dump(),
                "turns": [],
            },
            text,
            [],
        )
        row = {"language": lang, "input": text, "answer": answer.model_dump(), "metrics": metrics}
        results.append(row)
        print(json.dumps(row, ensure_ascii=False), flush=True)
    Path("docs/model-smoke-results.json").write_text(
        json.dumps(results, ensure_ascii=False, indent=2) + "\n"
    )


asyncio.run(main())
