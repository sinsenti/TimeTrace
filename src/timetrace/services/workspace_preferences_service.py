"""PostgreSQL-owned workspace Preferences with revision-checked explicit saves."""

from sqlalchemy import text
from sqlmodel import Session

from timetrace.core.exceptions import ConflictError
from timetrace.core.workspace_preferences import WorkspacePreferences, WorkspacePreferencesRead


class WorkspacePreferencesService:
    def __init__(self, db: Session):
        self.db = db

    def read(self) -> WorkspacePreferencesRead:
        row = self.db.execute(
            text("SELECT revision, preferences FROM workspace_preferences WHERE singleton = true")
        ).one()
        return WorkspacePreferencesRead(
            revision=row.revision, preferences=WorkspacePreferences.model_validate(row.preferences)
        )

    def save(self, request: WorkspacePreferencesRead) -> WorkspacePreferencesRead:
        revision = self.db.execute(
            text("""UPDATE workspace_preferences SET preferences = CAST(:preferences AS jsonb), revision = revision + 1
                    WHERE singleton = true AND revision = :revision RETURNING revision"""),
            {"preferences": request.preferences.model_dump_json(), "revision": request.revision},
        ).scalar_one_or_none()
        if revision is None:
            self.db.rollback()
            raise ConflictError(
                "Preferences changed elsewhere. Reload saved values before saving again.", code="preferences_stale"
            )
        self.db.commit()
        return WorkspacePreferencesRead(revision=revision, preferences=request.preferences)
