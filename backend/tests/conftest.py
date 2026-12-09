import pytest
from fastapi.testclient import TestClient

from app import security
from app.config import Settings
from app.main import create_app

TOKEN = "test-setup-token-123"
PW = "correct horse battery staple"
H = {"X-MFP-CSRF": "1"}


@pytest.fixture
def settings(tmp_path):
    return Settings(data_dir=tmp_path, static_dir=tmp_path / "static", cookie_secure=False, session_days=30,
                    setup_token=TOKEN, trust_proxy_header=None, allowed_origins=(), timezone="Europe/Berlin")


@pytest.fixture
def client(settings):
    security.login_limiter.reset()
    return TestClient(create_app(settings), base_url="http://testserver")


@pytest.fixture
def authed(client):
    r = client.post("/api/auth/setup", json={"setup_token": TOKEN, "username": "athlet", "password": PW}, headers=H)
    assert r.status_code == 200, r.text
    return client
