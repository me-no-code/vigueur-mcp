---
title: PISTE
level: reference
tags: [sources, piste, quota, sandbox, production]
summary: Understand what PISTE is, how sandbox and production differ, why one application serves both sources, how each source's quota behaves, and how Vigueur retries and times out.
updated: 2026-12-31
---

# PISTE

PISTE is the French government's API gateway, at piste.gouv.fr. Légifrance and Judilibre are both published through it. Vigueur sends every request to PISTE and nowhere else, using your own free PISTE account. See [Create your PISTE account](../10-setup/01-piste-account.md) to get one.

## How access works

1. You create an **application** on PISTE. It has a **client ID** and a **client secret**.
2. You subscribe the application to the two APIs, **Légifrance** and **JUDILIBRE**: you accept their terms on the consent page, then apply the change to the application.
3. Vigueur exchanges the client ID and secret for a temporary access token (the standard "client credentials" exchange), and sends it with each request. The token lives in memory only. Vigueur renews it a minute before it expires, and once more if PISTE rejects it mid-use.

**One application serves both sources.** Both APIs sit behind the same PISTE application and the same token. If only one API is subscribed, the other answers "access refused" and [`vigueur_status`](../30-tools/vigueur_status.md) reports it as `not_enabled`.

## Sandbox and production

PISTE has two environments, each with its own addresses and its own applications.

| | Sandbox | Production |
|---|---|---|
| Application | PISTE creates one for you automatically (named SANDBOX) | Every application you create yourself |
| Vigueur's setting | `PISTE_ENV` `sandbox`. Claude Code plugin: **PISTE environment** `sandbox`. Claude Desktop bundle: **Production application** off | `PISTE_ENV` `production`. Claude Code plugin: **PISTE environment** `production`. Claude Desktop bundle: **Production application** on. Production is the default |

> **The environment must match the credentials**
> Sandbox credentials work only with the sandbox setting, production credentials only with production. A mismatch is reported as rejected credentials, the same as a wrong secret, and `vigueur_status` cannot tell the two apart. Vigueur's start-up line, in its logs, names the environment in use.

## Each API has its own quota

PISTE limits how many requests an application can make to each API. The limits count every request made with your application's credentials, whatever program sends it: Vigueur on two computers, or Vigueur and a script of yours, use up the same quotas.

Observed in December 2026:

- **Légifrance and Judilibre are counted apart.** Once Légifrance's limit for the day was reached, it refused every request and asked to wait until the end of the day, while Judilibre, called with the same application and the same token, kept answering.
- **A day ends at midnight UTC**: 01:00 in Paris in winter, 02:00 in summer. The wait PISTE gives runs until that time, so it can be several hours.
- **Judilibre's answers report its limits**: about a million requests a day, and about 20 a second. Légifrance's answers do not report its limits, and Vigueur does not know them.

What this means when you use Vigueur:

- A request over a limit is answered with HTTP 429. Vigueur calls this `quota_exceeded` and gives the wait when PISTE says it: in seconds under a minute (`PISTE quota reached. Retry in about 30 s.`), otherwise in minutes, or in hours and minutes followed by the time the wait ends in UTC (`Retry in about 7 h 49 min (at about 00:00 UTC).`). A wait of several hours means the day's limit for that source is reached. The other source may still answer.
- During about a hundred calls at roughly two requests a second (November 2026), no 429 was seen. A long series of reads, such as paging through many decisions, uses a quota faster.
- `vigueur_status` shows `quota_exceeded` and the wait for a source that is rate-limited.

## What Vigueur does when PISTE fails

| Situation | Vigueur's behaviour |
|---|---|
| HTTP 429 (quota) | Waits and retries once when PISTE asks to wait 10 seconds or less; when it gives no delay, after half a second. If it fails again, you get the quota answer. A longer delay, such as one that runs to the end of the day, is not waited for: a retry would be refused too, so you get the quota answer at once. |
| HTTP 5xx, network error or timeout | Retries once after half a second. If it fails again, you get `PISTE is unavailable or timed out`. |
| PISTE sign-in (getting a token) times out, cannot reach PISTE, or gets HTTP 5xx | Retries once after half a second. If it fails again, you get `PISTE is unavailable or timed out`. |
| PISTE sign-in fails otherwise | No retry. A refused sign-in (HTTP 400 or 401) is reported as rejected credentials; any other failure as `PISTE is unavailable or timed out`. |
| HTTP 401 (token rejected) | Discards the token, gets a new one and retries once. If rejected again, you get the rejected-credentials answer. |
| HTTP 403 | No retry. Reported as access refused: check that the API is subscribed. |
| HTTP 404 | No retry. Reported as not found. |
| Other client errors | No retry. Reported as a request rejected, with the source's own message when it gives one. |
| Answer that is not valid JSON, has an unexpected shape, or is over 64 MB (not read) | No retry. Reported as a response Vigueur does not understand. |

**Timeouts.** One request to PISTE waits up to 10 seconds. A request that reads a whole text, a code's table of contents or a change log waits up to 30 seconds, because these answers can be large. A whole tool call, retry included, gives up after 45 seconds and says the source "did not answer within 45 s". Getting a token also waits up to 10 seconds a try. The checks of `vigueur_status` wait up to 8 seconds each and are not retried, except once with a new token after an HTTP 401.

**Speed.** Observed in November 2026: Judilibre usually answered in about a tenth of a second and Légifrance in under a second; reading a large code's table of contents took a few seconds.

If you cancel a call, Vigueur stops waiting and does not retry.

## What is sent where

Vigueur sends your client ID and secret to PISTE's token service, and your search words, ids and dates to the Légifrance and Judilibre APIs. Nothing goes to any other service. Vigueur writes nothing to disk. See [Privacy and your data](../00-intro/04-privacy-and-your-data.md).

## Related

- [`vigueur_status`](../30-tools/vigueur_status.md): check credentials and which sources answer.
- [Create your PISTE account](../10-setup/01-piste-account.md)
- [Troubleshooting and FAQ](../00-intro/05-troubleshooting.md)
- [Légifrance](01-legifrance.md)
- [Judilibre](02-judilibre.md)
