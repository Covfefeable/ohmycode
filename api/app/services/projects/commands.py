from uuid import UUID

from ...extensions import db
from ...models import Project
from ..devices import DeviceContext
from ..errors import ServiceError


def list_projects(user_id: UUID, device: DeviceContext) -> list[Project]:
    return list(
        db.session.scalars(
            db.select(Project)
            .where(
                Project.user_id == user_id,
                Project.device_id == device.id,
                Project.kind == "workspace",
            )
            .order_by(Project.created_at)
        )
    )


def ensure_project(
    user_id: UUID,
    device: DeviceContext,
    project_path: str,
    name: str,
    *,
    kind: str = "workspace",
    reuse_existing: bool = False,
) -> Project:
    existing = db.session.scalar(
        db.select(Project).where(
            Project.user_id == user_id,
            Project.device_id == device.id,
            Project.path == project_path,
        )
    )
    if existing:
        if kind == "workspace" and existing.kind in {"multi_agent", "swarm"}:
            existing.kind = "workspace"
            existing.name = name
            return existing
        if reuse_existing:
            return existing
        raise ServiceError("project_exists", 409)
    project = Project(
        user_id=user_id,
        device_id=device.id,
        device_name=device.name,
        name=name,
        path=project_path,
        kind=kind,
    )
    db.session.add(project)
    db.session.flush()
    return project


def create_project(user_id: UUID, device: DeviceContext, payload: dict) -> Project:
    project_path = str(payload.get("path") or "").strip()[:1024]
    name = str(payload.get("name") or "").strip()[:255]
    if not project_path or not name:
        raise ServiceError("validation_error", 422)
    project = ensure_project(user_id, device, project_path, name, kind="workspace")
    db.session.commit()
    return project


def delete_project(project: Project) -> None:
    db.session.delete(project)
    db.session.commit()
