import json
import time
from contextlib import contextmanager
from uuid import uuid4

from sqlalchemy import (
    Column,
    Float,
    Integer,
    MetaData,
    String,
    Table,
    Text,
    UniqueConstraint,
    create_engine,
    delete,
    func,
    insert,
    select,
    update,
)

from tutor.config import Settings

meta = MetaData()
sessions = Table(
    "sessions",
    meta,
    Column("id", String, primary_key=True),
    Column("created", Float),
    Column("updated", Float),
    Column("config", Text),
)
turns = Table(
    "turns",
    meta,
    Column("id", String, primary_key=True),
    Column("session_id", String, index=True),
    Column("request_id", String),
    Column("created", Float),
    Column("text", Text),
    Column("answer", Text),
    Column("metrics", Text),
    UniqueConstraint("session_id", "request_id"),
)
cards = Table(
    "cards",
    meta,
    Column("id", String, primary_key=True),
    Column("language", String),
    Column("term", String),
    Column("meaning", Text),
    Column("example", Text),
    Column("due", Float),
    Column("interval", Float),
    Column("ease", Float),
    Column("reviews", Integer),
    UniqueConstraint("language", "term"),
)
budget = Table("budget", meta, Column("id", String, primary_key=True), Column("created", Float))


def schedule(interval: float, ease: float, reviews: int, rating: str):
    """A small SM-2-inspired schedule; intervals are days, not a mastery score."""
    if rating == "again":
        return 10 / 1440, max(1.3, ease - 0.2)
    if rating == "hard":
        return max(1, interval * 1.2), max(1.3, ease - 0.15)
    if rating == "easy":
        return max(4, interval * (ease + 0.15)), min(3, ease + 0.15)
    return (1 if reviews == 0 else max(3, interval * ease)), ease


class Store:
    def __init__(self, settings: Settings):
        settings.data_dir.mkdir(parents=True, exist_ok=True)
        self.settings = settings
        url = settings.database_url or f"sqlite:///{settings.data_dir / 'practice.sqlite3'}"
        self.engine = create_engine(url, pool_pre_ping=True)
        meta.create_all(self.engine)
        self.prune()

    @contextmanager
    def transaction(self):
        with self.engine.begin() as con:
            yield con

    def prune(self):
        cutoff = time.time() - self.settings.retention_days * 86400
        with self.transaction() as con:
            stale = select(sessions.c.id).where(sessions.c.updated < cutoff)
            con.execute(delete(turns).where(turns.c.session_id.in_(stale)))
            con.execute(delete(sessions).where(sessions.c.updated < cutoff))
            con.execute(delete(budget).where(budget.c.created < time.time() - 3600))

    def create_session(self, config: dict):
        self.prune()
        row = dict(
            id=str(uuid4()), created=time.time(), updated=time.time(), config=json.dumps(config)
        )
        with self.transaction() as con:
            if con.scalar(select(func.count()).select_from(sessions)) >= 100:
                raise ValueError("Keep up to 100 sessions. Delete an older session first.")
            con.execute(insert(sessions).values(**row))
        return {**row, "config": config}

    def list_sessions(self):
        self.prune()
        with self.transaction() as con:
            rows = con.execute(select(sessions).order_by(sessions.c.updated.desc())).mappings()
            return [{**r, "config": json.loads(r["config"])} for r in rows]

    def session(self, sid: str):
        self.prune()
        with self.transaction() as con:
            row = con.execute(select(sessions).where(sessions.c.id == sid)).mappings().first()
            if not row:
                return None
            data = {**row, "config": json.loads(row["config"])}
            history = con.execute(
                select(turns).where(turns.c.session_id == sid).order_by(turns.c.created)
            ).mappings()
            data["turns"] = [
                {**r, "answer": json.loads(r["answer"]), "metrics": json.loads(r["metrics"])}
                for r in history
            ]
            return data

    def save_turn(self, sid, request_id, text, answer, metrics):
        row = dict(
            id=str(uuid4()),
            session_id=sid,
            request_id=request_id,
            created=time.time(),
            text=text,
            answer=json.dumps(answer),
            metrics=json.dumps(metrics),
        )
        with self.transaction() as con:
            con.execute(insert(turns).values(**row))
            config = json.loads(con.scalar(select(sessions.c.config).where(sessions.c.id == sid)))
            if answer.get("language"):
                config["language"] = answer["language"]
                config["speech_rate"] = answer.get("speech_rate", 0.9)
            con.execute(
                update(sessions)
                .where(sessions.c.id == sid)
                .values(updated=time.time(), config=json.dumps(config))
            )
        return {**row, "answer": answer, "metrics": metrics}

    def reserve(self):
        with self.transaction() as con:
            if self.engine.dialect.name == "postgresql":
                con.exec_driver_sql("LOCK TABLE budget IN SHARE ROW EXCLUSIVE MODE")
            else:
                con.exec_driver_sql("BEGIN IMMEDIATE")
            con.execute(delete(budget).where(budget.c.created < time.time() - 3600))
            count = con.scalar(select(func.count()).select_from(budget))
            if count >= self.settings.turns_per_hour:
                return False
            con.execute(insert(budget).values(id=str(uuid4()), created=time.time()))
        return True

    def delete_session(self, sid):
        with self.transaction() as con:
            con.execute(delete(turns).where(turns.c.session_id == sid))
            return con.execute(delete(sessions).where(sessions.c.id == sid)).rowcount > 0

    def list_cards(self, language=None):
        query = select(cards).order_by(cards.c.due)
        if language:
            query = query.where(cards.c.language == language)
        with self.transaction() as con:
            return [dict(r) for r in con.execute(query).mappings()]

    def save_card(self, data):
        with self.transaction() as con:
            existing = con.execute(
                select(cards.c.id).where(
                    cards.c.language == data["language"], cards.c.term == data["term"]
                )
            ).scalar()
            if existing:
                return existing
            if con.scalar(select(func.count()).select_from(cards)) >= 500:
                raise ValueError("Keep up to 500 words. Remove an old word first.")
            cid = str(uuid4())
            con.execute(
                insert(cards).values(
                    **data, id=cid, due=time.time(), interval=0, ease=2.5, reviews=0
                )
            )
            return cid

    def review(self, cid, rating, expected_reviews):
        with self.transaction() as con:
            row = con.execute(select(cards).where(cards.c.id == cid)).mappings().first()
            if not row:
                raise KeyError(cid)
            interval, ease = schedule(row["interval"], row["ease"], row["reviews"], rating)
            result = con.execute(
                update(cards)
                .where(cards.c.id == cid, cards.c.reviews == expected_reviews)
                .values(
                    interval=interval,
                    ease=ease,
                    due=time.time() + interval * 86400,
                    reviews=row["reviews"] + 1,
                )
            )
            if not result.rowcount:
                raise ValueError("This review was already saved. Refresh the list.")

    def delete_card(self, cid):
        with self.transaction() as con:
            return con.execute(delete(cards).where(cards.c.id == cid)).rowcount > 0
