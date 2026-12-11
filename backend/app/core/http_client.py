from __future__ import annotations

import httpx

_shared_http_client: httpx.AsyncClient | None = None


def _build_client() -> httpx.AsyncClient:
    return httpx.AsyncClient(
        timeout=httpx.Timeout(connect=5.0, read=15.0, write=15.0, pool=5.0),
        limits=httpx.Limits(
            max_connections=50,
            max_keepalive_connections=20,
            keepalive_expiry=60.0,
        ),
    )


def init_shared_http_client() -> httpx.AsyncClient:
    """Inicializa (o reutiliza si ya está abierto) el AsyncClient compartido con pool TLS."""
    global _shared_http_client
    if _shared_http_client is None or _shared_http_client.is_closed:
        _shared_http_client = _build_client()
    return _shared_http_client


def get_shared_http_client() -> httpx.AsyncClient:
    """Retorna el cliente HTTP compartido, inicializándolo perezosamente si fuera necesario."""
    return init_shared_http_client()


async def close_shared_http_client() -> None:
    """Cierra ordenadamente el pool de conexiones HTTP compartido al apagar FastAPI."""
    global _shared_http_client
    if _shared_http_client is not None and not _shared_http_client.is_closed:
        await _shared_http_client.aclose()
    _shared_http_client = None
