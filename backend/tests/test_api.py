import os
import tempfile

os.environ.update(
    DATABASE_URL="sqlite:///" + os.path.join(tempfile.mkdtemp(), "test.db").replace("\\", "/"),
    SECRET_KEY="a-key-that-only-the-tests-use-0123456789",
    ADMIN_EMAIL="Boss@example.com",
    ADMIN_PASSWORD="boss-password",
    OPENAI_API_KEY="",
)

import httpx  # noqa: E402
import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.core import ai  # noqa: E402
from app.core.config import Settings, settings  # noqa: E402
from app.main import app  # noqa: E402

api = TestClient(app)
V = "/api/v1"
JOB = {"source_language": "python", "target_language": "go", "source_code": "print(1)"}
count = iter(range(1000))


def join(name="Asha"):
    email = f"person{next(count)}@example.com"
    res = api.post(f"{V}/auth/signup", json={"full_name": name, "email": email, "password": "long-enough"})
    assert res.status_code == 201, res.text
    return {"Authorization": f"Bearer {res.json()['access_token']}"}, res.json()["user"]


def boss():
    res = api.post(f"{V}/auth/login", json={"identifier": "boss@example.com", "password": "boss-password"})
    return {"Authorization": f"Bearer {res.json()['access_token']}"}


@pytest.fixture
def openai(monkeypatch):
    """Stands in for OpenAI. Set answer to change what it sends back."""
    state = {"answer": httpx.Response(200, json={"choices": [{"message": {"content": '{"code": "package main", "notes": ["One note."]}'}}], "usage": {"total_tokens": 9}}), "sent": []}
    real = httpx.AsyncClient

    def reply(request):
        state["sent"].append(request)
        return state["answer"]

    monkeypatch.setattr(ai.httpx, "AsyncClient", lambda **kw: real(transport=httpx.MockTransport(reply), **kw))
    monkeypatch.setattr(settings, "OPENAI_API_KEY", "test")
    return state


def test_sign_up_and_sign_in():
    headers, user = join()
    assert user["role"] == "USER" and user["remaining_free_credits"] == 5 and "hashed_password" not in user
    assert api.get(f"{V}/users/me", headers=headers).json()["id"] == user["id"]
    assert api.post(f"{V}/auth/login", json={"identifier": user["email"].upper(), "password": "long-enough"}).status_code == 200
    again = api.post(f"{V}/auth/signup", json={"full_name": "Asha", "email": user["email"], "password": "long-enough"})
    assert again.status_code == 400 and "already exists" in again.json()["detail"]
    join()  # Two people may share a name.


def test_weak_details_are_refused():
    for change in ({"password": "short"}, {"email": "nope"}, {"full_name": " "}, {"password": "x" * 73}):
        assert api.post(f"{V}/auth/signup", json={"full_name": "Asha", "email": "a@example.com", "password": "long-enough", **change}).status_code == 422


def test_wildcards_do_not_match_accounts():
    join()
    for name in ("%", "person_@example.com", "%@example.com"):
        assert api.post(f"{V}/auth/login", json={"identifier": name, "password": "long-enough"}).status_code == 401


def test_password_guessing_is_stopped():
    _, user = join()
    codes = [api.post(f"{V}/auth/login", json={"identifier": user["email"], "password": "wrong"}).status_code for _ in range(9)]
    assert codes == [401] * 8 + [429]


def test_everything_private_needs_a_login():
    for method, path in (("GET", "/users/me"), ("GET", "/history"), ("POST", "/conversions/convert"), ("GET", "/admin/metrics"), ("GET", "/admin/users"), ("PATCH", "/admin/users/1"), ("DELETE", "/admin/users/1")):
        assert api.request(method, V + path, json={}).status_code == 401, path
        assert api.request(method, V + path, json={}, headers={"Authorization": "Bearer made.up.token"}).status_code == 401, path


def test_nobody_can_upgrade_themselves():
    headers, user = join()
    assert api.post(f"{V}/billing/checkout", headers=headers, json={"plan": "PRO_MONTHLY"}).status_code == 404
    for method, path in (("GET", "/admin/metrics"), ("GET", "/admin/users"), ("PATCH", f"/admin/users/{user['id']}"), ("DELETE", f"/admin/users/{user['id']}")):
        assert api.request(method, V + path, headers=headers, json={"role": "ADMIN"}).status_code == 403, path


def test_password_change_needs_the_old_one():
    headers, _ = join()
    assert api.put(f"{V}/users/password", headers=headers, json={"current_password": "wrong", "new_password": "another-one"}).status_code == 400
    assert api.put(f"{V}/users/password", headers=headers, json={"current_password": "long-enough", "new_password": "short"}).status_code == 422
    assert api.put(f"{V}/users/password", headers=headers, json={"current_password": "long-enough", "new_password": "another-one"}).status_code == 204


def test_without_a_key_it_says_so_and_costs_nothing():
    headers, _ = join()
    res = api.post(f"{V}/conversions/convert", headers=headers, json=JOB)
    assert res.status_code == 503 and "not switched on" in res.json()["detail"]
    assert api.get(f"{V}/users/me", headers=headers).json()["free_credits_used"] == 0
    assert api.get(f"{V}/history", headers=headers).json() == []


def test_convert_saves_and_counts(openai):
    headers, _ = join()
    res = api.post(f"{V}/conversions/convert", headers=headers, json=JOB)
    assert res.status_code == 200 and res.json()["target_code"] == "package main" and res.json()["notes"] == ["One note."]
    assert b"print(1)" in openai["sent"][0].content
    assert api.get(f"{V}/users/me", headers=headers).json()["remaining_free_credits"] == 4
    assert len(api.get(f"{V}/history", headers=headers).json()) == 1


@pytest.mark.parametrize("answer", [httpx.Response(500), httpx.Response(200, json={"choices": []}), httpx.Response(200, json={"choices": [{"message": {"content": "sorry"}}]}), httpx.Response(200, json={"choices": [{"message": {"content": '{"code": ""}'}}]})])
def test_a_failed_answer_is_not_hidden_or_charged(openai, answer):
    openai["answer"] = answer
    headers, _ = join()
    assert api.post(f"{V}/conversions/convert", headers=headers, json=JOB).status_code == 502
    assert api.get(f"{V}/users/me", headers=headers).json()["free_credits_used"] == 0


def test_limits(openai, monkeypatch):
    headers, user = join()
    codes = [api.post(f"{V}/conversions/convert", headers=headers, json=JOB).status_code for _ in range(6)]
    assert codes == [200] * 5 + [402]
    assert api.patch(f"{V}/admin/users/{user['id']}", headers=boss(), json={"role": "PRO"}).json()["user"]["remaining_free_credits"] is None
    assert api.post(f"{V}/conversions/convert", headers=headers, json=JOB).status_code == 200
    monkeypatch.setattr(settings, "AI_DAILY_LIMIT", 1)
    assert api.post(f"{V}/conversions/convert", headers=headers, json=JOB).status_code == 429


def test_bad_requests_never_reach_the_ai(openai):
    headers, _ = join()
    for change in ({"target_language": "klingon"}, {"target_language": "python"}, {"source_code": "  "}, {"source_code": "x" * 20_001}):
        assert api.post(f"{V}/conversions/convert", headers=headers, json={**JOB, **change}).status_code == 422
    assert openai["sent"] == []


def test_history_belongs_to_one_person(openai):
    (mine, _), (other, _) = join(), join()
    item = api.post(f"{V}/conversions/convert", headers=mine, json=JOB).json()["id"]
    assert api.get(f"{V}/history", headers=other).json() == []
    assert api.delete(f"{V}/history/{item}", headers=other).status_code == 404
    assert api.delete(f"{V}/history/{item}", headers=mine).status_code == 204


def test_admin(openai):
    admin, (headers, user) = boss(), join("Meera %")
    api.post(f"{V}/conversions/convert", headers=headers, json=JOB)
    figures = api.get(f"{V}/admin/metrics", headers=admin).json()
    assert figures["conversions"]["today"] >= 1 and {"source": "python", "target": "go"}.items() <= figures["pairs"][0].items()
    assert [u["id"] for u in api.get(f"{V}/admin/users?search=%25", headers=admin).json()["users"]] == [user["id"]]
    me = api.get(f"{V}/users/me", headers=admin).json()["id"]
    assert api.patch(f"{V}/admin/users/{me}", headers=admin, json={"role": "USER"}).status_code == 400
    api.patch(f"{V}/admin/users/{user['id']}", headers=admin, json={"is_active": False})
    assert api.get(f"{V}/users/me", headers=headers).status_code == 403
    assert api.delete(f"{V}/admin/users/{user['id']}", headers=admin).status_code == 204
    assert api.get(f"{V}/users/me", headers=headers).status_code == 401


def test_settings():
    assert Settings(DATABASE_URL="postgres://u:p@h/db").DATABASE_URL == "postgresql+psycopg2://u:p@h/db"
    assert api.get("/health").json() == {"status": "ok"}
