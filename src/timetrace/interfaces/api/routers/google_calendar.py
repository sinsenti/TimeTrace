from datetime import datetime
from typing import Literal
from urllib.parse import parse_qs

from fastapi import APIRouter, Depends, Request
from fastapi.responses import RedirectResponse
from pydantic import BaseModel, ConfigDict, Field
from sqlmodel import Session

from timetrace.config import settings
from timetrace.core.exceptions import TimeTraceError, ValidationError
from timetrace.db.session import get_session
from timetrace.interfaces.api.schemas import LinkedWorkReviewPreview, RecordAndPublishCreate, ScheduledSessionUpdate
from timetrace.services.google_calendar_provider import GoogleCalendarProvider
from timetrace.services.google_calendar_service import GoogleCalendarService

router = APIRouter(prefix="/google-calendar", tags=["google-calendar"])


class ConnectionComplete(BaseModel):
    model_config = ConfigDict(extra="forbid")
    state: str = Field(min_length=1, max_length=1024)
    code: str = Field(min_length=1, max_length=4096)


def make_service(app, db):
    provider = getattr(app.state, "google_calendar_provider", None)
    if provider is None:
        provider = GoogleCalendarProvider(
            client_id=settings.google_calendar_client_id,
            client_secret=settings.google_calendar_client_secret,
            redirect_uri=f"http://127.0.0.1:{settings.port}/google-calendar/oauth/callback",
        )
    return GoogleCalendarService(db, provider, getattr(app.state, "google_calendar_clock", None))


def service(request: Request, db: Session = Depends(get_session)):
    google = make_service(request.app, db)
    yield google
    # Snapshot presentation transitions at the operation, not at the next inbox read.
    from timetrace.services.google_calendar_action_service import GoogleCalendarActionService

    runtime = request.app.state.google_calendar_runtime
    if runtime.lock.acquire(blocking=False):
        try:
            GoogleCalendarActionService(google).refresh()
        finally:
            runtime.lock.release()


@router.get("/status")
def status(google: GoogleCalendarService = Depends(service)):
    return google.status()


@router.get("/actions")
def actions(request: Request, google: GoogleCalendarService = Depends(service)):
    from timetrace.services.google_calendar_action_service import GoogleCalendarActionService

    with request.app.state.google_calendar_runtime.lock:
        return GoogleCalendarActionService(google).groups()


class ActionDismissal(BaseModel):
    model_config = ConfigDict(extra="forbid")
    expected_revision: str


@router.post("/actions/{identity}/dismiss")
def dismiss_action(
    identity: str, payload: ActionDismissal, request: Request, google: GoogleCalendarService = Depends(service)
):
    from timetrace.services.google_calendar_action_service import GoogleCalendarActionService

    with request.app.state.google_calendar_runtime.lock:
        return GoogleCalendarActionService(google).dismiss(identity, payload.expected_revision)


@router.post("/connection")
def begin_connection(google: GoogleCalendarService = Depends(service)):
    return google.begin_connection()


@router.post("/connection/complete")
def complete_connection(
    payload: ConnectionComplete, request: Request, google: GoogleCalendarService = Depends(service)
):
    with request.app.state.google_calendar_runtime.lock:
        return google.complete_connection(payload.state, payload.code)


class CalendarSelection(BaseModel):
    model_config = ConfigDict(extra="forbid")
    source_ids: list[str] = Field(max_length=1000)


@router.get("/calendars")
def calendars(request: Request, google: GoogleCalendarService = Depends(service)):
    with request.app.state.google_calendar_runtime.lock:
        return google.discover()


@router.put("/selection")
def selection(payload: CalendarSelection, google: GoogleCalendarService = Depends(service)):
    return google.select_sources(payload.source_ids)


@router.post("/sync")
def sync(request: Request, google: GoogleCalendarService = Depends(service)):
    return request.app.state.google_calendar_runtime.sync(google)


@router.post("/sources/{source_id}/retry")
def retry(source_id: str, request: Request, google: GoogleCalendarService = Depends(service)):
    with request.app.state.google_calendar_runtime.lock:
        return google.retry(source_id)


@router.post("/pause")
def pause(request: Request, google: GoogleCalendarService = Depends(service)):
    with request.app.state.google_calendar_runtime.lock:
        return google.set_paused(True)


@router.post("/resume")
def resume(request: Request, google: GoogleCalendarService = Depends(service)):
    with request.app.state.google_calendar_runtime.lock:
        google.set_paused(False)
        request.app.state.google_calendar_runtime.sync(google, startup=True)
        return google.status()


@router.post("/disconnect")
def disconnect(request: Request, google: GoogleCalendarService = Depends(service)):
    with request.app.state.google_calendar_runtime.lock:
        return google.disconnect()


class DisplayWindow(BaseModel):
    model_config = ConfigDict(extra="forbid")
    days_back: int = Field(ge=0, le=399)
    days_ahead: int = Field(ge=1, le=400)


@router.put("/window")
def display_window(payload: DisplayWindow, request: Request, google: GoogleCalendarService = Depends(service)):
    with request.app.state.google_calendar_runtime.lock:
        return google.configure_window(payload.days_back, payload.days_ahead)


@router.get("/events")
def events(
    start: datetime | None = None, end: datetime | None = None, google: GoogleCalendarService = Depends(service)
):
    return google.events(start, end)


@router.get("/oauth/callback")
def oauth_callback(request: Request, google: GoogleCalendarService = Depends(service)):
    browser = "text/html" in request.headers.get("accept", "")
    try:
        query = parse_qs(request.state.google_oauth_query.decode("utf-8", errors="replace"))
        if len(query.get("state", [])) != 1 or len(query.get("code", [])) != 1 or "error" in query:
            raise ValidationError("Google consent was not completed. Start connection again.", code="google_consent")
        state, code = query["state"][0], query["code"][0]
        if len(state) > 1024 or len(code) > 4096:
            raise ValidationError("Invalid Google consent response.", code="google_consent")
        with request.app.state.google_calendar_runtime.lock:
            result = google.complete_connection(state, code)
    except TimeTraceError:
        if not browser:
            raise
        return RedirectResponse("/settings-preview?google=failed#google-calendar", status_code=303)
    if browser:
        return RedirectResponse("/settings-preview?google=complete#google-calendar", status_code=303)
    return result


class DestinationPreview(BaseModel):
    model_config = ConfigDict(extra="forbid")
    source_id: str


class DestinationConfirmation(BaseModel):
    model_config = ConfigDict(extra="forbid")
    preview_token: str
    publish_plan_ids: list[str] = Field(default_factory=list, max_length=500)
    publish_series_ids: list[str] = Field(default_factory=list, max_length=500)
    consent: bool


@router.post("/roles/{role}/preview")
def destination_preview(
    role: str, payload: DestinationPreview, request: Request, google: GoogleCalendarService = Depends(service)
):
    with request.app.state.google_calendar_runtime.lock:
        return google.publication().preview(role, payload.source_id)


@router.put("/roles/{role}")
def destination_confirm(
    role: str, payload: DestinationConfirmation, request: Request, google: GoogleCalendarService = Depends(service)
):
    with request.app.state.google_calendar_runtime.lock:
        return google.publication().confirm(
            role, payload.preview_token, payload.publish_plan_ids, payload.consent, payload.publish_series_ids
        )


@router.post("/roles/{role}/consent")
def write_consent(
    role: str, payload: DestinationPreview, request: Request, google: GoogleCalendarService = Depends(service)
):
    with request.app.state.google_calendar_runtime.lock:
        return google.begin_connection(role=role, source_id=payload.source_id)


@router.get("/publications")
def publications(google: GoogleCalendarService = Depends(service)):
    return {"publications": google.publication().publications()}


@router.delete("/roles/{role}")
def disable_destination(role: str, request: Request, google: GoogleCalendarService = Depends(service)):
    with request.app.state.google_calendar_runtime.lock:
        return google.publication().disable(role)


@router.get("/roles")
def role_status(google: GoogleCalendarService = Depends(service)):
    return google.publication().role_status()


@router.get("/recurring-plans")
def recurring_plans(
    start: datetime | None = None,
    end: datetime | None = None,
    google: GoogleCalendarService = Depends(service),
):
    from timetrace.services.google_plan_recurrence_service import GooglePlanRecurrenceService

    return GooglePlanRecurrenceService(google.publication()).occurrences(start, end)


class OccurrenceCapture(BaseModel):
    model_config = ConfigDict(extra="forbid")
    native_occurrence_id: str | None = None
    expected_projection_revision: str | None = None


class OccurrenceCaptureConfirmation(OccurrenceCapture):
    consent_token: str
    consent: bool


@router.post("/recurring-plans/{identity}/capture-preview")
def occurrence_capture_preview(
    identity: str,
    payload: OccurrenceCapture,
    request: Request,
    google: GoogleCalendarService = Depends(service),
):
    from timetrace.services.google_plan_recurrence_service import GooglePlanRecurrenceService

    with request.app.state.google_calendar_runtime.lock:
        return GooglePlanRecurrenceService(google.publication()).capture_preview(identity, **payload.model_dump())


@router.post("/recurring-plans/{identity}/capture")
def occurrence_capture(
    identity: str,
    payload: OccurrenceCaptureConfirmation,
    request: Request,
    google: GoogleCalendarService = Depends(service),
):
    from timetrace.services.google_plan_recurrence_service import GooglePlanRecurrenceService

    with request.app.state.google_calendar_runtime.lock:
        return GooglePlanRecurrenceService(google.publication()).capture(identity, **payload.model_dump())


class OccurrenceEdit(BaseModel):
    model_config = ConfigDict(extra="forbid")
    edit: ScheduledSessionUpdate
    scope: Literal["only_this", "following", "all"] = "only_this"
    propagation: Literal["both", "local_only"] = "both"


class OccurrenceEditConfirmation(OccurrenceEdit):
    consent_token: str
    consent: bool


@router.post("/recurring-plans/{identity}/edit-preview")
def occurrence_edit_preview(
    identity: str,
    payload: OccurrenceEdit,
    request: Request,
    google: GoogleCalendarService = Depends(service),
):
    from timetrace.services.google_plan_recurrence_service import GooglePlanRecurrenceService

    with request.app.state.google_calendar_runtime.lock:
        return GooglePlanRecurrenceService(google.publication()).edit_preview(
            identity,
            payload.edit,
            payload.scope,
            payload.propagation,
        )


@router.post("/recurring-plans/{identity}/edit")
def occurrence_edit(
    identity: str,
    payload: OccurrenceEditConfirmation,
    request: Request,
    google: GoogleCalendarService = Depends(service),
):
    from timetrace.services.google_plan_recurrence_service import GooglePlanRecurrenceService

    with request.app.state.google_calendar_runtime.lock:
        return GooglePlanRecurrenceService(google.publication()).edit(
            identity,
            payload.edit,
            payload.scope,
            payload.propagation,
            payload.consent_token,
            payload.consent,
        )


class NativeOccurrenceChanges(BaseModel):
    model_config = ConfigDict(extra="forbid")
    start_time: datetime
    end_time: datetime
    expected_projection_revision: str = Field(pattern=r"^[a-f0-9]{64}$")
    title: str | None = None
    notes: str | None = None


class NativeOccurrenceEdit(BaseModel):
    model_config = ConfigDict(extra="forbid")
    edit: NativeOccurrenceChanges
    scope: Literal["only_this", "following", "all"] = "only_this"
    propagation: Literal["both", "local_only"] = "both"


class NativeOccurrenceEditConfirmation(NativeOccurrenceEdit):
    consent_token: str
    consent: bool


@router.post("/native-occurrences/{identity}/edit-preview")
def native_occurrence_edit_preview(
    identity: str,
    payload: NativeOccurrenceEdit,
    request: Request,
    google: GoogleCalendarService = Depends(service),
):
    from timetrace.services.google_plan_native_occurrence_service import GooglePlanNativeOccurrenceService

    with request.app.state.google_calendar_runtime.lock:
        return GooglePlanNativeOccurrenceService(google.publication()).preview(
            identity, **payload.model_dump(exclude={"edit"}), edit=payload.edit
        )


@router.post("/native-occurrences/{identity}/edit")
def native_occurrence_edit(
    identity: str,
    payload: NativeOccurrenceEditConfirmation,
    request: Request,
    google: GoogleCalendarService = Depends(service),
):
    from timetrace.services.google_plan_native_occurrence_service import GooglePlanNativeOccurrenceService

    with request.app.state.google_calendar_runtime.lock:
        return GooglePlanNativeOccurrenceService(google.publication()).confirm(
            identity, **payload.model_dump(exclude={"edit"}), edit=payload.edit
        )


class OccurrenceGoogleConfirmation(BaseModel):
    model_config = ConfigDict(extra="forbid")
    scope: Literal["only_this", "following", "all"] = "only_this"
    consent_token: str
    consent: bool


@router.post("/native-occurrences/{identity}/use-google-preview")
@router.post("/recurring-plans/{identity}/use-google-preview")
def occurrence_google_preview(
    identity: str,
    request: Request,
    scope: Literal["only_this", "following", "all"] = "only_this",
    google: GoogleCalendarService = Depends(service),
):
    from timetrace.services.google_plan_recurrence_service import GooglePlanRecurrenceService

    with request.app.state.google_calendar_runtime.lock:
        return GooglePlanRecurrenceService(google.publication()).google_version_preview(identity, scope)


@router.post("/native-occurrences/{identity}/use-google")
@router.post("/recurring-plans/{identity}/use-google")
def occurrence_use_google(
    identity: str,
    payload: OccurrenceGoogleConfirmation,
    request: Request,
    google: GoogleCalendarService = Depends(service),
):
    from timetrace.services.google_plan_recurrence_service import GooglePlanRecurrenceService

    with request.app.state.google_calendar_runtime.lock:
        return GooglePlanRecurrenceService(google.publication()).use_google(identity, **payload.model_dump())


class MasterChanges(BaseModel):
    model_config = ConfigDict(extra="forbid")
    title: str | None = Field(default=None, max_length=1000)
    notes: str | None = None
    start_time: datetime | None = None
    end_time: datetime | None = None


class MasterEdit(BaseModel):
    model_config = ConfigDict(extra="forbid")
    changes: MasterChanges
    scope: Literal["only_this", "following", "all"] = "all"
    propagation: Literal["both", "local_only"] = "both"


class MasterEditConfirmation(MasterEdit):
    consent_token: str
    consent: bool


@router.post("/series/{identity}/edit-preview")
def master_edit_preview(
    identity: str, payload: MasterEdit, request: Request, google: GoogleCalendarService = Depends(service)
):
    from timetrace.services.google_plan_master_service import GooglePlanMasterService

    with request.app.state.google_calendar_runtime.lock:
        return GooglePlanMasterService(google.publication()).preview(
            identity, payload.changes.model_dump(exclude_unset=True), payload.scope, payload.propagation
        )


@router.post("/series/{identity}/edit")
def master_edit(
    identity: str, payload: MasterEditConfirmation, request: Request, google: GoogleCalendarService = Depends(service)
):
    from timetrace.services.google_plan_master_service import GooglePlanMasterService

    with request.app.state.google_calendar_runtime.lock:
        return GooglePlanMasterService(google.publication()).confirm(
            identity,
            payload.changes.model_dump(exclude_unset=True),
            payload.scope,
            payload.propagation,
            payload.consent_token,
            payload.consent,
        )


class PlanReviewResolution(BaseModel):
    model_config = ConfigDict(extra="forbid")
    consent_token: str
    choice: str
    consent: bool


@router.get("/plan-reviews")
def plan_reviews(google: GoogleCalendarService = Depends(service)):
    from timetrace.services.google_plan_sync_service import GooglePlanSyncService

    return GooglePlanSyncService(google.publication()).reviews()


@router.post("/plan-reviews/{identity}")
def resolve_plan_review(
    identity: str, payload: PlanReviewResolution, request: Request, google: GoogleCalendarService = Depends(service)
):
    from timetrace.services.google_plan_sync_service import GooglePlanSyncService

    with request.app.state.google_calendar_runtime.lock:
        return GooglePlanSyncService(google.publication()).resolve(
            identity, payload.consent_token, payload.choice, payload.consent
        )


class PlanEditConfirmation(BaseModel):
    model_config = ConfigDict(extra="forbid")
    edit: ScheduledSessionUpdate
    consent_token: str
    consent: bool


@router.post("/plans/{plan_id}/edit-preview")
def plan_edit_preview(
    plan_id: str, payload: ScheduledSessionUpdate, request: Request, google: GoogleCalendarService = Depends(service)
):
    from timetrace.services.google_plan_sync_service import GooglePlanSyncService

    with request.app.state.google_calendar_runtime.lock:
        return GooglePlanSyncService(google.publication()).edit_preview(plan_id, payload)


@router.post("/plans/{plan_id}/edit")
def plan_edit(
    plan_id: str, payload: PlanEditConfirmation, request: Request, google: GoogleCalendarService = Depends(service)
):
    from timetrace.services.google_plan_sync_service import GooglePlanSyncService

    with request.app.state.google_calendar_runtime.lock:
        return GooglePlanSyncService(google.publication()).edit(
            plan_id, payload.edit, payload.consent_token, payload.consent
        )


class WorkPublicationPreview(BaseModel):
    model_config = ConfigDict(extra="forbid")
    title: str | None = Field(default=None, min_length=1, max_length=1000)


class WorkPublicationConfirmation(BaseModel):
    model_config = ConfigDict(extra="forbid")
    preview_token: str
    consent: bool


@router.post("/recorded-work/{work_id}/preview")
def work_publication_preview(
    work_id: str,
    payload: WorkPublicationPreview,
    request: Request,
    google: GoogleCalendarService = Depends(service),
):
    with request.app.state.google_calendar_runtime.lock:
        return google.publication().preview_work(work_id, payload.title)


@router.post("/recorded-work/{work_id}/publish")
def work_publication_confirm(
    work_id: str,
    payload: WorkPublicationConfirmation,
    request: Request,
    google: GoogleCalendarService = Depends(service),
):
    with request.app.state.google_calendar_runtime.lock:
        return google.publication().confirm_work(work_id, payload.preview_token, payload.consent)


@router.post("/publications/{publication_id}/cancel")
def cancel_work_publication(publication_id: str, request: Request, google: GoogleCalendarService = Depends(service)):
    with request.app.state.google_calendar_runtime.lock:
        return google.publication().cancel_work(publication_id)


class SkipPastPlan(BaseModel):
    model_config = ConfigDict(extra="forbid")
    expected_revision: int = Field(ge=1)


@router.post("/plans/{plan_id}/skip")
def skip_past_plan(plan_id: str, payload: SkipPastPlan, google: GoogleCalendarService = Depends(service)):
    return google.publication().skip_past_plan(plan_id, payload.expected_revision)


@router.post("/record-and-publish", status_code=201)
def record_and_publish(
    payload: RecordAndPublishCreate,
    request: Request,
    google: GoogleCalendarService = Depends(service),
):
    with request.app.state.google_calendar_runtime.lock:
        return google.publication().record_and_publish(payload)


class WorkReviewStart(BaseModel):
    model_config = ConfigDict(extra="forbid")
    start_time: datetime


class WorkOverlapDecision(BaseModel):
    model_config = ConfigDict(extra="forbid")
    action: Literal["new", "distinct_activity", "reuse"] = "new"
    reuse_work_id: str | None = None
    link_choice: Literal["keep_native_copy", "use_proposal_copy"] | None = None


class WorkProposalDecision(WorkOverlapDecision):
    preview_token: str = Field(pattern=r"^[a-f0-9]{64}$")


@router.put("/work-review/start")
def work_review_start(payload: WorkReviewStart, request: Request, google: GoogleCalendarService = Depends(service)):
    with request.app.state.google_calendar_runtime.lock:
        return google.work_review().set_start(payload.start_time)


@router.get("/work-proposals")
def work_proposals(google: GoogleCalendarService = Depends(service)):
    return google.work_review().batches()


@router.post("/work-proposals/{proposal_id}/preview")
def work_proposal_preview(
    proposal_id: str,
    request: Request,
    payload: WorkOverlapDecision | None = None,
    google: GoogleCalendarService = Depends(service),
):
    with request.app.state.google_calendar_runtime.lock:
        return google.work_review().preview(proposal_id, (payload or WorkOverlapDecision()).model_dump())


@router.post("/work-proposals/{proposal_id}/approve")
def work_proposal_approve(
    proposal_id: str, payload: WorkProposalDecision, request: Request, google: GoogleCalendarService = Depends(service)
):
    with request.app.state.google_calendar_runtime.lock:
        return google.work_review().decide(
            proposal_id,
            payload.preview_token,
            approve=True,
            decision=payload.model_dump(exclude={"preview_token"}),
        )


@router.post("/work-proposals/{proposal_id}/decline")
def work_proposal_decline(
    proposal_id: str, payload: WorkProposalDecision, request: Request, google: GoogleCalendarService = Depends(service)
):
    with request.app.state.google_calendar_runtime.lock:
        return google.work_review().decide(
            proposal_id,
            payload.preview_token,
            approve=False,
            decision=payload.model_dump(exclude={"preview_token"}),
        )


class WorkBatchPreview(BaseModel):
    model_config = ConfigDict(extra="forbid")
    proposal_ids: list[str] = Field(min_length=1, max_length=100)


class WorkBatchItem(BaseModel):
    model_config = ConfigDict(extra="forbid")
    proposal_id: str
    preview_token: str = Field(pattern=r"^[a-f0-9]{64}$")


class WorkBatchApproval(BaseModel):
    model_config = ConfigDict(extra="forbid")
    items: list[WorkBatchItem] = Field(min_length=1, max_length=100)


@router.post("/work-proposals/preview")
def work_batch_preview(payload: WorkBatchPreview, request: Request, google: GoogleCalendarService = Depends(service)):
    with request.app.state.google_calendar_runtime.lock:
        return google.work_review().batch_preview(payload.proposal_ids)


@router.post("/work-proposals/approve")
def work_batch_approve(payload: WorkBatchApproval, request: Request, google: GoogleCalendarService = Depends(service)):
    with request.app.state.google_calendar_runtime.lock:
        return google.work_review().batch_approve([item.model_dump() for item in payload.items])


@router.post("/publications/{publication_id}/review-preview")
def linked_work_review_preview(
    publication_id: str,
    payload: LinkedWorkReviewPreview,
    request: Request,
    google: GoogleCalendarService = Depends(service),
):
    from timetrace.services.google_work_lifecycle_service import GoogleWorkLifecycleService

    with request.app.state.google_calendar_runtime.lock:
        return GoogleWorkLifecycleService(google).preview(publication_id, payload)


@router.post("/publications/{publication_id}/review")
def linked_work_review(
    publication_id: str,
    payload: WorkPublicationConfirmation,
    request: Request,
    google: GoogleCalendarService = Depends(service),
):
    from timetrace.services.google_work_lifecycle_service import GoogleWorkLifecycleService

    with request.app.state.google_calendar_runtime.lock:
        return GoogleWorkLifecycleService(google).confirm(publication_id, payload.preview_token, payload.consent)


class MasterReviewConfirmation(BaseModel):
    model_config = ConfigDict(extra="forbid")
    consent_token: str
    consent: bool


@router.post("/series/{identity}/review-preview")
def master_review_preview(identity: str, request: Request, google: GoogleCalendarService = Depends(service)):
    from timetrace.services.google_plan_master_service import GooglePlanMasterService

    with request.app.state.google_calendar_runtime.lock:
        return GooglePlanMasterService(google.publication()).review_preview(identity)


@router.post("/series/{identity}/review")
def master_review(
    identity: str, payload: MasterReviewConfirmation, request: Request, google: GoogleCalendarService = Depends(service)
):
    from timetrace.services.google_plan_master_service import GooglePlanMasterService

    with request.app.state.google_calendar_runtime.lock:
        return GooglePlanMasterService(google.publication()).accept_review(
            identity, payload.consent_token, payload.consent
        )


@router.post("/recurring-plans/{identity}/master-review-preview")
def provider_master_review_preview(identity: str, request: Request, google: GoogleCalendarService = Depends(service)):
    from timetrace.services.google_plan_provider_master_service import GooglePlanProviderMasterService

    with request.app.state.google_calendar_runtime.lock:
        return GooglePlanProviderMasterService(google.publication()).preview(identity)


@router.post("/recurring-plans/{identity}/master-review")
def provider_master_review(
    identity: str, payload: MasterReviewConfirmation, request: Request, google: GoogleCalendarService = Depends(service)
):
    from timetrace.services.google_plan_provider_master_service import GooglePlanProviderMasterService

    with request.app.state.google_calendar_runtime.lock:
        return GooglePlanProviderMasterService(google.publication()).accept(
            identity, payload.consent_token, payload.consent
        )
