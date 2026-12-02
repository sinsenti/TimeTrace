"""Supported hosted Preferences only; never included in the daemon router aggregate."""

from fastapi import APIRouter, Depends
from sqlmodel import Session

from timetrace.core.workspace_preferences import WorkspaceCapabilities, WorkspacePreferencesRead
from timetrace.db.session import get_session
from timetrace.services import WorkspacePreferencesService

router = APIRouter(prefix="/api/workspace", tags=["Workspace Preferences"])


@router.get("/capabilities", response_model=WorkspaceCapabilities)
def workspace_capabilities():
    return WorkspaceCapabilities()


@router.get("/preferences", response_model=WorkspacePreferencesRead)
def read_preferences(db: Session = Depends(get_session)):
    return WorkspacePreferencesService(db).read()


@router.put("/preferences", response_model=WorkspacePreferencesRead)
def save_preferences(request: WorkspacePreferencesRead, db: Session = Depends(get_session)):
    return WorkspacePreferencesService(db).save(request)
