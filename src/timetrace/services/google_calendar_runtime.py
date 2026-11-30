"""One local-daemon reader run, shared by manual refresh and lifecycle polling."""

import asyncio
import threading
from uuid import uuid7

from sqlmodel import Session

from timetrace.core.exceptions import ConflictError, GoogleCalendarError


class GoogleCalendarRuntime:
    def __init__(self):
        self.lock = threading.RLock()
        # Other Google operations share lock, but only a real sync can be coalesced.
        self.sync_lock = threading.Lock()
        self.run_id = None
        self.stopping = asyncio.Event()

    def sync(self, google, **options):
        if google.status()["paused"]:
            return {"paused": True, "calendars": [], "in_flight": False, "run_id": None}
        if not self.sync_lock.acquire(blocking=False):
            return {"in_flight": True, "run_id": self.run_id}
        try:
            self.run_id = str(uuid7())
            with self.lock:
                result = google.sync(**options)
                from timetrace.services.google_calendar_action_service import GoogleCalendarActionService

                GoogleCalendarActionService(google).refresh()
                return {**result, "in_flight": False, "run_id": self.run_id}
        finally:
            self.sync_lock.release()

    async def run(self, app, engine):
        from timetrace.interfaces.api.routers.google_calendar import make_service

        startup = True
        while not self.stopping.is_set():

            def poll(startup=startup):
                with Session(engine) as db:
                    google = make_service(app, db)
                    try:
                        self.sync(google, automatic=True, startup=startup)
                    except ConflictError, GoogleCalendarError:
                        # Safe diagnostics are persisted by the service; never log provider text.
                        pass

            await asyncio.to_thread(poll)
            startup = False
            try:
                await asyncio.wait_for(
                    self.stopping.wait(), timeout=getattr(app.state, "google_calendar_poll_interval", 15)
                )
            except TimeoutError:
                pass
