"""Review capabilities enabled only by the local PostgreSQL qualification workspace."""

from fastapi import APIRouter, Depends
from sqlmodel import Session

from timetrace.db.models import DayReview, RatingDefinition, RatingEntry, TaskReview
from timetrace.db.session import get_session, lock_planning_writer
from timetrace.interfaces.api.routers.ratings import get_rating_entries
from timetrace.interfaces.api.routers.revision import get_day_history_overview, get_day_summary, save_day_review
from timetrace.interfaces.api.routers.tasks import get_task_review
from timetrace.interfaces.api.schemas import (
    RatingDefinitionCreate,
    RatingDefinitionUpdate,
    RatingEntryCreate,
    TaskReviewCreate,
)
from timetrace.services import HostedRatingService, TaskService

router = APIRouter()
router.add_api_route("/revision/day-summary", get_day_summary, methods=["GET"])
router.add_api_route("/revision/day-history", get_day_history_overview, methods=["GET"])
router.add_api_route("/revision/day-review", save_day_review, methods=["POST"], response_model=DayReview)
router.add_api_route("/api/task-reviews/{task_id}", get_task_review, methods=["GET"])
router.add_api_route("/rating-entries", get_rating_entries, methods=["GET"])


@router.post("/api/task-reviews", response_model=TaskReview, status_code=201)
def save_task_review(req: TaskReviewCreate, db: Session = Depends(get_session)):
    if db.get_bind().dialect.name == "postgresql":
        # Task deletion checks this evidence under the same reservation.
        lock_planning_writer(db)
    return TaskService(db).create_or_update_task_review(req)


@router.post("/rating-definitions", response_model=RatingDefinition, status_code=201)
def create_scale(req: RatingDefinitionCreate, db: Session = Depends(get_session)):
    return HostedRatingService(db).create_definition(req)


@router.put("/rating-definitions/{def_id}", response_model=RatingDefinition)
def update_scale(def_id: str, req: RatingDefinitionUpdate, db: Session = Depends(get_session)):
    return HostedRatingService(db).update_definition(def_id, req)


@router.delete("/rating-definitions/{def_id}", status_code=204)
def delete_scale(def_id: str, db: Session = Depends(get_session)):
    HostedRatingService(db).delete_definition(def_id)


@router.post("/rating-entries", response_model=RatingEntry, status_code=201)
def save_rating(req: RatingEntryCreate, db: Session = Depends(get_session)):
    return HostedRatingService(db).create_entry(req)
