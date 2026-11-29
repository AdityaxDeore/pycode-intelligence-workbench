"""add comparison_snapshot to analysis_results

Revision ID: d8912ef54321
Revises: c79742664bb5
Create Date: 2026-11-29 21:20:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'd8912ef54321'
down_revision: Union[str, Sequence[str], None] = 'c79742664bb5'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Add comparison_snapshot nullable JSON column to analysis_results."""
    op.add_column(
        'analysis_results',
        sa.Column('comparison_snapshot', sa.JSON(), nullable=True)
    )


def downgrade() -> None:
    """Drop comparison_snapshot column from analysis_results."""
    op.drop_column('analysis_results', 'comparison_snapshot')
