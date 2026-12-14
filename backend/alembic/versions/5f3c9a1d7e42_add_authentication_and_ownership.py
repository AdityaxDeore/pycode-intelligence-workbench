"""add authentication identity and submission ownership

Adds the stable ``(issuer, subject)`` identity columns on ``users`` and the
owning ``user_id`` on ``code_submissions``.

The migration is non-destructive:

* Existing rows are preserved; the new columns are nullable and stay NULL.
* Historical submissions and projects without a verified owner therefore remain
  unowned and are excluded from every regular user query (they are not deleted
  and not reassigned to any user).
* ``batch_alter_table`` keeps the same operations valid on SQLite (table
  rebuild) and PostgreSQL (in-place ALTER TABLE).

Revision ID: 5f3c9a1d7e42
Revises: baf001584dee
Create Date: 2026-12-12 00:00:00.000000

This revision follows the already-merged provenance migration
(``baf001584dee``) so the history stays linear and exactly one Alembic head
exists: ``d8912ef54321 -> baf001584dee -> 5f3c9a1d7e42``.

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '5f3c9a1d7e42'
down_revision: Union[str, Sequence[str], None] = 'baf001584dee'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Add identity and ownership columns without touching existing rows."""
    with op.batch_alter_table('users') as batch_op:
        batch_op.add_column(sa.Column('issuer', sa.String(length=255), nullable=True))
        batch_op.add_column(sa.Column('subject', sa.String(length=255), nullable=True))
        batch_op.create_unique_constraint(
            'uq_users_issuer_subject', ['issuer', 'subject']
        )

    with op.batch_alter_table('code_submissions') as batch_op:
        batch_op.add_column(sa.Column('user_id', sa.String(length=36), nullable=True))
        batch_op.create_foreign_key(
            'fk_code_submissions_user_id_users',
            'users',
            ['user_id'],
            ['id'],
            ondelete='SET NULL',
        )
        batch_op.create_index('ix_code_submissions_user_id', ['user_id'])


def downgrade() -> None:
    """Remove ownership columns. Historical rows are not deleted."""
    with op.batch_alter_table('code_submissions') as batch_op:
        batch_op.drop_index('ix_code_submissions_user_id')
        batch_op.drop_constraint('fk_code_submissions_user_id_users', type_='foreignkey')
        batch_op.drop_column('user_id')

    with op.batch_alter_table('users') as batch_op:
        batch_op.drop_constraint('uq_users_issuer_subject', type_='unique')
        batch_op.drop_column('subject')
        batch_op.drop_column('issuer')
