"""Integration checks against a disposable PostgreSQL database supplied by CI."""

import os
from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

import pytest
from sqlalchemy import create_engine
from tutor.config import Settings
from tutor.store import Store


@pytest.fixture
def postgres_store(tmp_path):
    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        pytest.skip("Set TEST_DATABASE_URL to test PostgreSQL")
    schema = "test_" + uuid4().hex
    admin = create_engine(url)
    with admin.begin() as con:
        con.exec_driver_sql(f'CREATE SCHEMA "{schema}"')
    # A unique schema isolates this run from other tests without dropping user tables.
    separator = "&" if "?" in url else "?"
    scoped_url = url + separator + "options=-csearch_path%3D" + schema
    store = Store(Settings(data_dir=tmp_path, database_url=scoped_url, turns_per_hour=3))
    try:
        yield store
    finally:
        store.engine.dispose()
        with admin.begin() as con:
            con.exec_driver_sql(f'DROP SCHEMA "{schema}" CASCADE')
        admin.dispose()


def test_postgres_storage_and_concurrent_budget(postgres_store):
    store = postgres_store
    sid = store.create_session({"language": "fr"})["id"]
    store.save_turn(sid, "postgres-request", "Bonjour", {"reply": "Salut"}, {"model_ms": 5})
    assert store.session(sid)["turns"][0]["answer"]["reply"] == "Salut"
    word = {"language": "fr", "term": "bonjour", "meaning": "hello", "example": "Bonjour !"}
    cid = store.save_card(word)
    store.review(cid, "good", 0)
    assert store.list_cards()[0]["reviews"] == 1
    with pytest.raises(ValueError):
        store.review(cid, "good", 0)
    with ThreadPoolExecutor(max_workers=6) as pool:
        assert sum(pool.map(lambda _: store.reserve(), range(12))) == 3
    assert store.delete_session(sid)
    assert store.session(sid) is None
