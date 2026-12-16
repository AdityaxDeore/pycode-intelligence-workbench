"""add provenance to analysis_results

Revision ID: baf001584dee
Revises: d8912ef54321
Create Date: 2026-12-13 16:44:50.249413

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'baf001584dee'
down_revision: Union[str, Sequence[str], None] = 'd8912ef54321'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Add nullable provenance JSON column to analysis_results."""
    op.add_column(
        'analysis_results',
        sa.Column('provenance', sa.JSON(), nullable=True)
    )


def downgrade() -> None:
    """Drop provenance column from analysis_results."""
    op.drop_column('analysis_results', 'provenance')
