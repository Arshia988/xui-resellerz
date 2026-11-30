"""Schema helpers shared by migration modules."""
from __future__ import annotations

from sqlalchemy import Column, MetaData, Table, inspect


# ---------------- helpers shared by migration modules ----------------
def has_column(conn, table: str, column: str) -> bool:
    insp = inspect(conn)
    return table in insp.get_table_names() and column in {c["name"] for c in insp.get_columns(table)}


def has_table(conn, table: str) -> bool:
    return table in inspect(conn).get_table_names()


def add_column(conn, table: str, ddl_name: str, ddl: str) -> None:
    if not has_column(conn, table, ddl_name):
        conn.exec_driver_sql(f'ALTER TABLE {table} ADD COLUMN {ddl_name} {ddl}')


def bool_default(conn, value: bool) -> str:
    if conn.dialect.name == "sqlite":
        return "1" if value else "0"
    return "true" if value else "false"


def drop_columns(conn, table: str, columns: list[str]) -> None:
    columns = [c for c in columns if has_column(conn, table, c)]
    if not columns:
        return
    try:
        for c in columns:
            conn.exec_driver_sql(f"ALTER TABLE {table} DROP COLUMN {c}")
        return
    except Exception:  # noqa: BLE001 - old SQLite (< 3.35) has no DROP COLUMN -> rebuild the table
        if conn.dialect.name != "sqlite":
            raise
    _rebuild_without(conn, table, columns)


def _rebuild_without(conn, table: str, columns: list[str]) -> None:
    from sqlalchemy import Index, UniqueConstraint

    insp = inspect(conn)
    meta = MetaData()
    old = Table(table, meta, autoload_with=conn)
    keep = [c for c in old.c if c.name not in columns]
    tmp_name = f"{table}__rebuild"
    new_meta = MetaData()
    cols = [Column(c.name, c.type, primary_key=c.primary_key, nullable=c.nullable, server_default=c.server_default)
            for c in keep]
    uniques = [UniqueConstraint(*u["column_names"]) for u in insp.get_unique_constraints(table)
               if not set(u["column_names"]) & set(columns)]
    tmp = Table(tmp_name, new_meta, *cols, *uniques)
    tmp.create(conn)
    names = ", ".join(c.name for c in keep)
    conn.exec_driver_sql(f"INSERT INTO {tmp_name} ({names}) SELECT {names} FROM {table}")
    indexes = [i for i in insp.get_indexes(table) if not set(i["column_names"]) & set(columns)]
    conn.exec_driver_sql(f"DROP TABLE {table}")
    conn.exec_driver_sql(f"ALTER TABLE {tmp_name} RENAME TO {table}")
    final = Table(table, MetaData(), autoload_with=conn)
    for i in indexes:
        Index(i["name"], *[final.c[n] for n in i["column_names"]], unique=bool(i.get("unique"))).create(conn)
