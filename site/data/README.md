# data/access-map.json

A menu, not access control. It lets Settings > "Show only what I can use" hide the sections a Google account has no role for. AWS still decides, each time a page asks STS for a role.

To add an account:

1. The person signs in and opens Settings. It shows "Your access-map key: xxxxxxxx" (the first 8 hexadecimal characters of SHA-256 of their Google subject, computed in their browser).
2. They send that key to the owner.
3. The owner adds one entry to `accounts`, with that key and the catalogue ids of the roles the account is trusted for (the Roles page lists them):

```json
{ "key": "1a2b3c4d", "roles": ["read-dns", "read-stacks"] }
```

Only the key and role ids: never a full Google ID, a name, an email or a note.
