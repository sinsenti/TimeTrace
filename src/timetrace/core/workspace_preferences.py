"""The deliberately small hosted Preferences contract, independent of daemon settings."""

from typing import Annotated, Literal
from zoneinfo import ZoneInfoNotFoundError

from pydantic import BaseModel, ConfigDict, Field, StrictBool, field_validator

from timetrace.core.timezones import reporting_timezone


class WorkspacePreferences(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    appearance: Literal["light", "dark"]
    lightTheme: Literal["refined", "stone", "porcelain"]
    theme: Literal["midnight", "nord", "dracula", "cyberpunk", "monokai"]
    defaultView: Literal["auto", "timeGridDay", "timeGridThreeDay", "timeGridWeek", "dayGridMonth"]
    firstDayOfWeek: Literal[0, 1]
    slotDuration: Literal["auto", 15, 30, 45, 60]
    calendarDensity: Literal[56, 72, 88]
    autoScrollNow: StrictBool
    reportingTimezone: str

    @field_validator("firstDayOfWeek", "slotDuration", "calendarDensity", mode="before")
    @classmethod
    def exact_numeric_choices(cls, value):
        if type(value) not in (int, str):
            raise ValueError("Expected a supported numeric choice.")
        return value

    @field_validator("reportingTimezone")
    @classmethod
    def valid_timezone(cls, value: str) -> str:
        try:
            reporting_timezone(value)
        except ValueError, ZoneInfoNotFoundError:
            raise ValueError("Expected an IANA timezone.") from None
        return value


class WorkspacePreferencesRead(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    revision: Annotated[int, Field(ge=1)]
    preferences: WorkspacePreferences


class WorkspaceCapabilities(BaseModel):
    preferences: Literal[True] = True
    google: Literal[False] = False
    assistant: Literal[False] = False
    sql: Literal[False] = False
    daemon: Literal[False] = False
