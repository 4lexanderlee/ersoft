from __future__ import annotations

from collections.abc import AsyncGenerator

from sqlalchemy.ext.asyncio import (
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)
from sqlalchemy.orm import DeclarativeBase

from app.core.config import settings


class Base(DeclarativeBase):
    """Base declarativa SQLAlchemy 2.0 para las entidades de ERSOFT v1.1.0."""


# Engine optimizado para Supabase Supavisor Transaction Pooler (puerto 6543):
# - pool_recycle=300 recicla conexiones inactivas sin incurrir en el RTT extra de pool_pre_ping (SELECT 1).
# - statement_cache_size=0 y prepared_statement_cache_size=0 desactivan prepared statements
#   persistentes que fallan al multiplexar conexiones transaccionales en Supavisor.
engine: AsyncEngine = create_async_engine(
    settings.async_database_url,
    pool_recycle=300,
    pool_size=5,
    max_overflow=10,
    connect_args={
        "statement_cache_size": 0,
        "prepared_statement_cache_size": 0,
    },
)

AsyncSessionLocal = async_sessionmaker(
    bind=engine,
    class_=AsyncSession,
    expire_on_commit=False,
    autoflush=False,
)


async def get_db() -> AsyncGenerator[AsyncSession, None]:
    """Dependencia FastAPI que entrega una sesión asíncrona con rollback automático ante error."""
    async with AsyncSessionLocal() as session:
        try:
            yield session
        except Exception:
            await session.rollback()
            raise
