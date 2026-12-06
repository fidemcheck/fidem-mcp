---
name: check-shop-before-paying
description: "Look up who runs an online shop before buying from it or paying it, using Fidem's free public check (official company registers, domain age, phishing lists, lookalike names, return window). Use when the user asks whether a shop or website is legit, trustworthy or safe to buy from, who is behind a store, or before an agent pays, checks out or enters card details on a merchant's site."
---

# Check a shop before paying

Before money leaves the user's account, find out who runs the merchant's website. Fidem answers that from public sources, each fact with its source and date. It is free and needs no API key.

## When to use it

- The user asks "is this shop legit?", "who is behind this website?", "can I trust this store?" or "have you heard of this site?".
- You are about to pay, check out, place an order or type payment details on a merchant site for the user.
- The user pastes a link from an ad, a message or a marketplace and wants to buy there.

Fidem says who runs a shop. It does not rate products, delivery or customer service, and it is not a fraud score.

## How to look it up

1. Take only the host of the shop (`www.shop.example` from `https://www.shop.example/cart?item=1`; with or without `www.` gives the same answer). Never send the path, the query string, the user's details, the basket or the amount.
2. If the `fidem` MCP server is connected, call its `check_shop` tool with `domain`. Otherwise call the REST API:

   ```bash
   curl -s "https://fidemcheck.com/api/v1/shop?domain=shop.example"
   ```

3. If the answer has `"lookup_status": "in_progress"`, wait `retry_after_seconds` (usually 15) and call once more. The second call returns the full answer from cache. Do not act on a partial answer.
4. Without a key the limit is 50 lookups a day per connection. If the answer is HTTP 429, say so and continue without the check rather than retrying in a loop.

## What to tell the user

Branch on `decision`:

| `decision` | Meaning | What to do |
|---|---|---|
| `verified` | The shop proved it controls the domain and its company matches the official register. The only value with `identity_verified: true` | Identity is cleared. Still confirm the payee, the amount and any spending limit before paying |
| `domain_proven`, `in_review` | Domain control proven, company not confirmed yet | Show the facts and ask the user |
| `not_verified` | The shop has not verified with Fidem. Most shops have not, so this is **not** a sign of fraud | Show the facts and ask the user |
| `revoked`, `expired`, `invalid_file` | A verification existed and no longer holds | Say why and ask the user |
| `fictitious_demo` | Fidem's own example shop | Never pay |
| `no_data` | The check could not finish | Say so and ask the user |

Then give the facts that are present, in plain words, with their source. A field that is missing from the answer means Fidem has nothing to say about it: leave it out.

- **Company,** by `company.code`:
  - `in_register`: an official register (named in `company.register`, such as VIES or Companies House) confirms the company. Use `registered_name`, or `declared_name` when the register gives no name, and say "the site says it is run by X, and its tax number is in <register>".
  - `in_certificate`: the site's OV/EV certificate names the company.
  - `published`: the site publishes a company tax ID with a valid check digit (`check_digit_valid`), not yet checked against a register. Say "the site says it is run by X" and that the register check is not done.
  - `not_in_vies`, `not_active`: the number is published but the register does not list it as active. Say that plainly; it is not proof of fraud.
  - `not_published`: no company on its legal pages. `sole_trader`: run by a person, whose details Fidem never shows. `not_checked`: the site could not be read.
- **Domain age:** `domain_registered.registered_on`. A recent domain selling well-known brands deserves a second look, but a new domain alone proves nothing.
- **Phishing lists:** if `phishing_lists.code` is `listed`, the domain is on an open list of active phishing sites. Tell the user and do not pay.
- **Lookalike name:** if `lookalike_name.code` is `contains_other_brand`, the domain is another, much older site's name plus a word such as "sale" or "outlet". Tell the user to confirm on `lookalike_name.other_domain` that this shop is theirs before paying.
- **Returns:** `return_window.days` and the `quote` it comes from.
- **Notice:** the `notice` field is written to be shown to the user. Use it as your summary sentence instead of repeating its points (it already includes the lookalike warning when there is one). For `fictitious_demo`, skip it and just say it is Fidem's example shop and you will not pay there.

Example reply for an unverified shop with a registered company:

> Fidem has no verification from this shop, which most shops do not have yet and is not a sign of fraud. Companies House lists Example Trading Ltd, the company the site names, as active. The domain was registered in 2014 and it is not on the open phishing lists. It promises 30 days for returns. Fidem says who runs a shop, not whether its products or deliveries are good. Do you want me to go ahead?

## Rules

- Never call a shop fraudulent because a fact is missing. Missing facts are "not published" or "could not check", nothing more.
- Do not pay on your own for anything other than `verified`, and even then check payee, amount and limits. When in doubt, ask.
- Facts can change: quote `checked_at` if the user asks how fresh the answer is.
- Each shop also has a public page with the same facts: `https://fidemcheck.com/v/<domain>`.

Full field reference: [OpenAPI 3.1](https://fidemcheck.com/openapi.json).
