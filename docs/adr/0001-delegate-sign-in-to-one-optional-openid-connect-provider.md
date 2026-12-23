# 0001. Delegate sign-in to one optional OpenID Connect provider

- **Status**: accepted
- **Date**: 2026-12-23

## Context

Lamsid authenticates its users itself: an email, a password, a code that verifies the email, then a
session cookie. Whoever deploys it may already run an identity provider, and wants its users to sign
in to Lamsid with the account they have there. The web app and the API share one origin, roles live
in Lamsid, and the app opens offline on its last user.

## Decision

The API is a confidential OpenID Connect client of one provider, named by its configuration and
discovered from its issuer. It runs the authorization code flow with PKCE, reads who the user is
from the ID token, and opens the same cookie session a password does. The provider's tokens are
dropped there.

The provider authenticates and nothing else: roles stay in Lamsid. Passwords stay available beside
it, and a server configured without a provider has none.

An identity is tied to an account by its issuer and subject. The first time, it joins the account
with the same email only when both the provider and Lamsid verified that email.

## Consequences

- Any provider with discovery works, with no code of its own, and the rest of the API does not know
  how a session was opened.
- The API depends on a system it does not control: while the provider is down, only passwords open
  sessions.
- The provider is trusted with accounts: one that marks as verified an email its user does not own
  gives them the Lamsid account with that email, an admin's included.
- A session outlives the provider's: an account disabled there keeps its Lamsid session until it
  expires, and signing out of Lamsid leaves the provider's session open.
- An email registered in Lamsid but never verified blocks the first sign-in of its owner through the
  provider, until that account is verified.

## Alternatives considered

- **An authenticating proxy in front of nginx**: it would close the app to anyone without an account
  at the provider, and the API would have to trust a header.
- **The provider's tokens as the session**: the browser would hold them, each request would need them
  validated or refreshed, and password accounts would need a second mechanism.
- **Roles read from a claim**: every provider shapes them its own way, and the `super_admin` could no
  longer promote a user from Lamsid.
