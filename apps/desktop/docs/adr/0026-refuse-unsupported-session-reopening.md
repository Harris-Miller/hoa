# Refuse unsupported Session reopening

An Agent may advertise neither `loadSession` nor `sessionCapabilities.resume`. Activate must not send an unsupported `session/load` and leave the Session inactive with an RPC failure.

Refuse Activate with a user-facing message before changing the Session or its transcript. Resume remains preferred when advertised and a local transcript exists; otherwise Activate requires load. A resume-only Agent without local history is also refused: resume does not replay the missing history, so using it would present an incomplete transcript.

This preserves the stored transcript and avoids silently creating a different Session. Read-only browsing and creating a fresh Session with old history were considered, but both require a separate product flow.
