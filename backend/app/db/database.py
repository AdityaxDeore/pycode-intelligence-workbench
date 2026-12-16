from sqlalchemy import create_engine, event
from sqlalchemy.orm import declarative_base, sessionmaker
from app.core.config import settings

# Engine configuration
connect_args = {}
if settings.DATABASE_URL.startswith("sqlite"):
    connect_args = {"check_same_thread": False}

engine = create_engine(
    settings.DATABASE_URL,
    connect_args=connect_args,
    pool_pre_ping=True,
    echo=False
)


def _enable_sqlite_foreign_keys(dbapi_connection, connection_record):
    """Turn on SQLite foreign-key enforcement for a new DBAPI connection.

    SQLite ignores declared FOREIGN KEY constraints (and their ON DELETE
    actions) unless ``PRAGMA foreign_keys=ON`` is issued on every
    connection. The pragma is per-connection and a no-op inside an open
    transaction, so it runs from the pool's ``connect`` event, before any
    application transaction can use the connection.
    """
    cursor = dbapi_connection.cursor()
    try:
        cursor.execute("PRAGMA foreign_keys=ON")
    finally:
        cursor.close()


if engine.dialect.name == "sqlite":
    event.listen(engine, "connect", _enable_sqlite_foreign_keys)

SessionLocal = sessionmaker(
    autocommit=False,
    autoflush=False,
    bind=engine,
    expire_on_commit=False
)

Base = declarative_base()


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
