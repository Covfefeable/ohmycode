from __future__ import annotations

import uuid
from datetime import datetime
from typing import TYPE_CHECKING

from sqlalchemy import (
    JSON,
    Boolean,
    DateTime,
    ForeignKey,
    Integer,
    String,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from ..extensions import db

if TYPE_CHECKING:
    from .conversation import Conversation
    from .model_configuration import ModelConfiguration
    from .project import Project


class SwarmTask(db.Model):
    __tablename__ = "swarm_tasks"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    project_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("projects.id", ondelete="CASCADE"), index=True
    )
    title: Mapped[str] = mapped_column(String(200), default="New swarm")
    goal: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(32), default="clarifying", index=True)
    coordinator_model_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("model_configurations.id", ondelete="SET NULL"), nullable=True
    )
    reasoning_effort: Mapped[str] = mapped_column(String(100), default="")
    decision_mode: Mapped[str] = mapped_column(String(32), default="user")
    enabled_skill_ids: Mapped[list[str]] = mapped_column(JSON, default=list)
    enabled_mcp_ids: Mapped[list[str]] = mapped_column(JSON, default=list)
    max_concurrency: Mapped[int] = mapped_column(Integer, default=4)
    plan_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    pending_questions: Mapped[list[dict] | None] = mapped_column(JSON, nullable=True)
    pending_decision: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    event_seq: Mapped[int] = mapped_column(Integer, default=0)
    base_tree: Mapped[str] = mapped_column(String(64), default="")
    summary: Mapped[str | None] = mapped_column(Text, nullable=True)
    error_code: Mapped[str | None] = mapped_column(String(500), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    project: Mapped[Project] = relationship()
    coordinator_model: Mapped[ModelConfiguration | None] = relationship()
    agents: Mapped[list[SwarmAgent]] = relationship(
        back_populates="task",
        cascade="all, delete-orphan",
        order_by="SwarmAgent.created_at",
    )
    events: Mapped[list[SwarmEvent]] = relationship(
        back_populates="task",
        cascade="all, delete-orphan",
        order_by="SwarmEvent.sequence",
    )


class SwarmAgent(db.Model):
    __tablename__ = "swarm_agents"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    task_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("swarm_tasks.id", ondelete="CASCADE"), index=True
    )
    parent_agent_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("swarm_agents.id", ondelete="SET NULL"), nullable=True, index=True
    )
    conversation_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("conversations.id", ondelete="SET NULL"), nullable=True, index=True
    )
    role: Mapped[str] = mapped_column(String(120))
    prompt: Mapped[str] = mapped_column(Text, default="")
    is_coordinator: Mapped[bool] = mapped_column(Boolean, default=False)
    needs_browser: Mapped[bool] = mapped_column(Boolean, default=False)
    model_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("model_configurations.id", ondelete="SET NULL"), nullable=True
    )
    status: Mapped[str] = mapped_column(String(32), default="idle", index=True)
    sandbox_path: Mapped[str] = mapped_column(String(500), default="")
    base_tree: Mapped[str] = mapped_column(String(64), default="")
    after_tree: Mapped[str] = mapped_column(String(64), default="")
    changed_files: Mapped[list[dict]] = mapped_column(JSON, default=list)
    merged: Mapped[bool] = mapped_column(Boolean, default=False)
    summary: Mapped[str | None] = mapped_column(Text, nullable=True)
    error_code: Mapped[str | None] = mapped_column(String(500), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    task: Mapped[SwarmTask] = relationship(back_populates="agents")
    conversation: Mapped[Conversation | None] = relationship()
    model: Mapped[ModelConfiguration | None] = relationship()


class SwarmEvent(db.Model):
    __tablename__ = "swarm_events"
    __table_args__ = (
        UniqueConstraint("task_id", "sequence", name="uq_swarm_events_task_sequence"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    task_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("swarm_tasks.id", ondelete="CASCADE"), index=True
    )
    agent_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("swarm_agents.id", ondelete="SET NULL"), nullable=True, index=True
    )
    sequence: Mapped[int] = mapped_column(Integer, index=True)
    event_type: Mapped[str] = mapped_column(String(64), index=True)
    payload: Mapped[dict] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    task: Mapped[SwarmTask] = relationship(back_populates="events")
