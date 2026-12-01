# Mejlmallar för inloggningen

Klistras in i Supabase: Authentication → Emails → Templates.

| Mall i Supabase | Ämnesrad | Fil |
|---|---|---|
| Magic Link | Din inloggningslänk till Mina sidor | inloggningslank.html |
| Invite user | Välkommen till Mina sidor hos EM-IT | inbjudan.html |

`{{ .ConfirmationURL }}` fylls i av Supabase med själva inloggningslänken.

Kunderna får mejlen först när en egen e-postserver är kopplad (Authentication → Emails → SMTP Settings).
Supabase inbyggda e-post skickar bara till adresser i det egna Supabase-teamet.
Loopia: värd mailcluster.loopia.se, port 465, användarnamn = hela e-postadressen.
