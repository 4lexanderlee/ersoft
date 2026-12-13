"""Dobles de prueba compartidos (sin tocar la BD real de Supabase)."""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Any
from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4


class FakeResult:
    def __init__(self, value: Any) -> None:
        self._value = value

    def scalar_one_or_none(self) -> Any:
        return self._value

    def scalar_one(self) -> Any:
        return self._value

    def first(self) -> Any:
        return self._value

    def scalars(self) -> "FakeResult":
        return self

    def mappings(self) -> "FakeResult":
        return self

    def all(self) -> list[Any]:
        if isinstance(self._value, list):
            return self._value
        return [] if self._value is None else [self._value]


def make_fake_db(queue: list[Any]) -> tuple[AsyncMock, list[Any], list[dict[str, Any]]]:
    """
    Devuelve (db, objetos_agregados, inserts_auditoria).
    Cada `db.execute` (excepto INSERT en auditoria_log) consume el siguiente valor de `queue`.
    `flush` completa id / timestamps de los objetos agregados con db.add.
    """
    db = AsyncMock()
    added: list[Any] = []
    audits: list[dict[str, Any]] = []
    pending = list(queue)

    async def _execute(stmt: Any, params: Any = None) -> FakeResult:
        if "INSERT INTO public.auditoria_log" in str(stmt):
            audits.append(params or {})
            return FakeResult(None)
        if not pending:
            return FakeResult(None)
        return FakeResult(pending.pop(0))

    async def _flush(*_a: Any, **_k: Any) -> None:
        now = datetime.now(timezone.utc)
        for obj in added:
            for attr in ("id",):
                if hasattr(obj, attr) and getattr(obj, attr) is None:
                    setattr(obj, attr, uuid4())
            for attr in ("created_at", "updated_at", "fecha", "fecha_envio"):
                if hasattr(obj, attr) and getattr(obj, attr) is None:
                    setattr(obj, attr, now)

    async def _refresh(_obj: Any) -> None:
        return None

    db.execute.side_effect = _execute
    db.flush.side_effect = _flush
    db.refresh.side_effect = _refresh
    db.add = MagicMock(side_effect=lambda obj: added.append(obj))
    return db, added, audits
