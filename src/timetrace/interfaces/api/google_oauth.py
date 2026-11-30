"""Keep installed-app callback codes out of daemon access logs and referrers."""


class GoogleOAuthPrivacy:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or not scope["path"].startswith("/google-calendar/"):
            return await self.app(scope, receive, send)
        if scope["path"] == "/google-calendar/oauth/callback":
            # Mutate the original ASGI scope: Uvicorn formats its access log at response-start
            # from this same scope. Only the callback handler gets the private query.
            scope.setdefault("state", {})["google_oauth_query"] = scope.get("query_string", b"")
            scope["query_string"] = b""

        async def private_send(message):
            if message["type"] == "http.response.start":
                message.setdefault("headers", []).extend(
                    [
                        (b"cache-control", b"no-store"),
                        (b"referrer-policy", b"no-referrer"),
                    ]
                )
            await send(message)

        await self.app(scope, receive, private_send)
