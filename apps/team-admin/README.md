# Team administration console

English | [中文](README.zh.md)

In **Users**, expand a member to see the Runner version and last activity for each device. Choose **Search** or press Enter in the name search field to apply the filters and fetch the latest device list, even if the filters have not changed. This requires device inventory access. If the request fails, the previous device list remains visible.

The version is the last one reported when the device connected or refreshed its credentials. Searching does not contact the desktop directly.

With the WeWork model API plugin enabled, administrators with model catalog management access can create a key under **Resources → API keys**. Choose the models, daily token budget, request and concurrency limits, expiration, and optional IP ranges. Save the secret when it appears. Rotation invalidates the old value immediately. Revocation is permanent.

Use the displayed base URL with a Bearer key for `GET /v1/models` and `POST /v1/chat/completions`. Send the model's stable reference in `model`. Administrators with organization usage access can filter **API monitoring** by application and time range. The report shows authenticated chat requests, token usage, latency, and errors. It excludes message content.
