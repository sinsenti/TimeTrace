"""Task/day-only rating writes for the opt-in PostgreSQL qualification workspace."""

from sqlalchemy import delete
from sqlmodel import select

from timetrace.core.exceptions import ConflictError, EntityNotFoundError, ValidationError
from timetrace.db.models import RatingDefinition, RatingEntry, Task
from timetrace.db.session import lock_planning_writer
from timetrace.interfaces.api.schemas import RatingDefinitionCreate, RatingDefinitionUpdate, RatingEntryCreate
from timetrace.services.rating_service import RatingService


class HostedRatingService(RatingService):
    @staticmethod
    def _require_context(target_type: str) -> None:
        if target_type not in {"task", "day"}:
            raise ValidationError("Only task and day ratings are available in this hosted workspace.")

    def _owned_definition(self, def_id: str) -> RatingDefinition:
        definition = self.db.exec(
            select(RatingDefinition).where(RatingDefinition.id == def_id).with_for_update()
        ).first()
        if definition is None:
            raise EntityNotFoundError("RatingDefinition", def_id)
        unsupported_entry = self.db.exec(
            select(RatingEntry.id)
            .where(RatingEntry.rating_definition_id == def_id, RatingEntry.target_type.not_in(("task", "day")))
            .limit(1)
        ).first()
        if definition.target_type not in {"task", "day"} or unsupported_entry is not None:
            raise ConflictError(
                "This scale has an unsupported context or historical entries. "
                "It is read only in this hosted workspace.",
                code="hosted_rating_context_unsupported",
            )
        return definition

    def create_definition(self, req: RatingDefinitionCreate) -> RatingDefinition:
        self._require_context(req.target_type)
        return super().create_definition(req)

    def update_definition(self, def_id: str, req: RatingDefinitionUpdate) -> RatingDefinition:
        self._owned_definition(def_id)
        if "target_type" in req.model_fields_set:
            self._require_context(req.target_type)
        return super().update_definition(def_id, req)

    def delete_definition(self, def_id: str) -> None:
        definition = self._owned_definition(def_id)
        # The polymorphic entries have no ORM relationship to order deletes. PostgreSQL
        # enforces the FK immediately, so remove entries before their definition.
        self.db.exec(delete(RatingEntry).where(RatingEntry.rating_definition_id == def_id))
        self.db.delete(definition)
        self.db.commit()

    def create_entry(self, req: RatingEntryCreate) -> RatingEntry:
        self._require_context(req.target_type)
        if req.target_type == "task" and self.db.get_bind().dialect.name == "postgresql":
            # Reserve graph state before the scale row: task deletion must not race
            # the existence check for polymorphic evidence (which has no task FK).
            lock_planning_writer(self.db)
        definition = self.db.exec(
            select(RatingDefinition).where(RatingDefinition.id == req.rating_definition_id).with_for_update()
        ).first()
        if definition is None:
            raise EntityNotFoundError("RatingDefinition", req.rating_definition_id)
        if definition.target_type != req.target_type:
            raise ConflictError(
                "This rating's scale context has changed; reload the saved review.", code="rating_context_changed"
            )
        if req.target_type == "task" and self.db.get(Task, req.target_id) is None:
            raise EntityNotFoundError("Task", req.target_id)
        if req.target_type == "day":
            self._parse_date(req.target_id, "target_id")
        return super().create_entry(req)
