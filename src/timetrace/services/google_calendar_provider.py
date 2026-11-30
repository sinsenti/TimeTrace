"""Replaceable Google REST boundary. Never include provider diagnostics in exceptions."""

from urllib.parse import quote, urlencode

import httpx

from timetrace.core.exceptions import GoogleCalendarError, ValidationError

READ_SCOPE = "https://www.googleapis.com/auth/calendar.readonly"
WRITE_SCOPE = "https://www.googleapis.com/auth/calendar.events.owned"
SCOPES = (READ_SCOPE, "openid", "email")


class GoogleCalendarProvider:
    def __init__(self, *, client_id: str, client_secret: str, redirect_uri: str, http=None):
        self.client_id = client_id
        self.client_secret = client_secret
        self.redirect_uri = redirect_uri
        self.http = http

    def authorization_url(self, state: str, challenge: str, *, writable=False) -> str:
        if not self.client_id or not self.client_secret:
            raise ValidationError("Configure an installed-app Google OAuth client before connecting.")
        return "https://accounts.google.com/o/oauth2/v2/auth?" + urlencode(
            {
                "client_id": self.client_id,
                "redirect_uri": self.redirect_uri,
                "response_type": "code",
                "scope": " ".join((*SCOPES, WRITE_SCOPE) if writable else SCOPES),
                "state": state,
                "code_challenge": challenge,
                "code_challenge_method": "S256",
                "access_type": "offline",
                "prompt": "consent",
                "include_granted_scopes": "false",
            }
        )

    def _request(self, method, url, **kwargs):
        try:
            if self.http is not None:
                response = self.http.request(method, url, **kwargs)
            else:
                with httpx.Client(timeout=20) as client:
                    response = client.request(method, url, **kwargs)
            if response.status_code == 404:
                raise GoogleCalendarError("Google event not found.", code="google_not_found")
            if response.status_code == 409:
                raise GoogleCalendarError("Google event identity already exists.", code="google_event_exists")
            if response.status_code == 204:
                return {}
            if response.status_code == 412:
                raise GoogleCalendarError("Google version changed. Refresh and review.", code="google_version_stale")
            if response.status_code == 410:
                raise GoogleCalendarError("Google progress expired. Refresh required.", code="google_cursor_expired")
            if response.status_code == 429:
                raise GoogleCalendarError("Google rate limit. Retry later.", code="google_rate_limit")
            if response.status_code in (401, 403):
                raise GoogleCalendarError(
                    "Google access unavailable. Reconnect or check calendar access.", code="google_access"
                )
            response.raise_for_status()
            value = response.json()
            if not isinstance(value, dict):
                raise ValueError
            return value
        except httpx.HTTPError, ValueError:
            raise GoogleCalendarError(
                "Google request failed. Retry the operation.", code="google_unavailable"
            ) from None

    def exchange(self, code: str, verifier: str) -> dict:
        return self._request(
            "POST",
            "https://oauth2.googleapis.com/token",
            data={
                "client_id": self.client_id,
                "client_secret": self.client_secret,
                "redirect_uri": self.redirect_uri,
                "code": code,
                "code_verifier": verifier,
                "grant_type": "authorization_code",
            },
        )

    def account(self, access_token: str) -> dict:
        return self._request(
            "GET",
            "https://openidconnect.googleapis.com/v1/userinfo",
            headers={"Authorization": f"Bearer {access_token}"},
        )

    def _pages(self, url, access_token, params=None):
        params = dict(params or {})
        items = []
        seen = set()
        while True:
            page = self._request("GET", url, headers={"Authorization": f"Bearer {access_token}"}, params=params)
            if not isinstance(page.get("items", []), list):
                raise GoogleCalendarError("Incomplete Google response. Retry.", code="google_response")
            items.extend(page.get("items", []))
            token = page.get("nextPageToken")
            if not token:
                return items
            if token in seen or len(seen) >= 1000:
                raise GoogleCalendarError("Google page limit exceeded. Retry.", code="google_response")
            seen.add(token)
            params["pageToken"] = token

    def calendars(self, access_token: str) -> list[dict]:
        return self._pages(
            "https://www.googleapis.com/calendar/v3/users/me/calendarList", access_token, {"maxResults": 250}
        )

    def plan_series_events(self, access_token, calendar_id):
        """Complete, unexpanded Plans preflight; no display bounds or Work cursor semantics."""
        items, _ = self.event_changes(access_token, calendar_id, None, None, work=True)
        identities = [item.get("id") if isinstance(item, dict) else None for item in items]
        if any(not isinstance(identity, str) or not identity for identity in identities) or len(set(identities)) != len(
            identities
        ):
            raise GoogleCalendarError("Invalid complete Plans page set.", code="google_response")
        return items

    def occurrence_instances(self, access_token, calendar_id, master_id, original_start):
        """Resolve Google's identity at an original anchor, even after an independent move."""
        return self._pages(
            f"https://www.googleapis.com/calendar/v3/calendars/{quote(calendar_id, safe='')}/events/"
            f"{quote(master_id, safe='')}/instances",
            access_token,
            {"originalStart": original_start, "showDeleted": "true", "maxResults": 2500},
        )

    def work_event_changes(self, access_token, calendar_id, sync_token=None):
        # Unbounded, unexpanded recurrence query: a later-created backdated event must not
        # be hidden by the ordinary display window. Recurring work needs later review.
        return self.event_changes(access_token, calendar_id, None, None, sync_token, work=True)

    def event_changes(self, access_token, calendar_id, start, end, sync_token=None, *, work=False):
        params = {"singleEvents": "false" if work else "true", "showDeleted": "true", "maxResults": 2500}
        if sync_token:
            # Google forbids timeMin/timeMax with syncToken; other query parameters stay fixed.
            params["syncToken"] = sync_token
        elif not work:
            params.update(
                timeMin=start.isoformat().replace("+00:00", "Z"), timeMax=end.isoformat().replace("+00:00", "Z")
            )
        items, seen = [], set()
        while True:
            page = self._request(
                "GET",
                f"https://www.googleapis.com/calendar/v3/calendars/{quote(calendar_id, safe='')}/events",
                headers={"Authorization": f"Bearer {access_token}"},
                params=params,
            )
            if not isinstance(page.get("items", []), list):
                raise GoogleCalendarError("Incomplete Google response. Retry.", code="google_response")
            items.extend(page.get("items", []))
            token = page.get("nextPageToken")
            if not token:
                sync = page.get("nextSyncToken")
                if not isinstance(sync, str) or not sync:
                    raise GoogleCalendarError("Invalid Google progress. Retry.", code="google_response")
                return items, sync
            if not isinstance(token, str) or token in seen or len(seen) >= 1000:
                raise GoogleCalendarError("Google page limit exceeded. Retry.", code="google_response")
            seen.add(token)
            params["pageToken"] = token

    def refresh(self, refresh_token: str) -> dict:
        return self._request(
            "POST",
            "https://oauth2.googleapis.com/token",
            data={
                "client_id": self.client_id,
                "client_secret": self.client_secret,
                "refresh_token": refresh_token,
                "grant_type": "refresh_token",
            },
        )

    def get_event(self, access_token, calendar_id, event_id):
        try:
            return self._request(
                "GET",
                f"https://www.googleapis.com/calendar/v3/calendars/{quote(calendar_id, safe='')}/events/"
                f"{quote(event_id, safe='')}",
                headers={"Authorization": f"Bearer {access_token}"},
            )
        except GoogleCalendarError as exc:
            if exc.code in ("google_not_found", "google_cursor_expired"):
                # 410 on a single event is Gone, not collection progress expiry.
                return None
            raise

    def insert_event(self, access_token, calendar_id, event):
        return self._request(
            "POST",
            f"https://www.googleapis.com/calendar/v3/calendars/{quote(calendar_id, safe='')}/events",
            headers={"Authorization": f"Bearer {access_token}"},
            params={"sendUpdates": "none"},
            json=event,
        )

    def patch_event(self, access_token, calendar_id, event_id, changes, etag):
        return self._request(
            "PATCH",
            f"https://www.googleapis.com/calendar/v3/calendars/{quote(calendar_id, safe='')}/events/"
            f"{quote(event_id, safe='')}",
            headers={"Authorization": f"Bearer {access_token}", "If-Match": etag},
            params={"sendUpdates": "none"},
            json=changes,
        )

    def delete_event(self, access_token, calendar_id, event_id, etag):
        return self._request(
            "DELETE",
            f"https://www.googleapis.com/calendar/v3/calendars/{quote(calendar_id, safe='')}/events/"
            f"{quote(event_id, safe='')}",
            headers={"Authorization": f"Bearer {access_token}", "If-Match": etag},
            params={"sendUpdates": "none"},
        )
