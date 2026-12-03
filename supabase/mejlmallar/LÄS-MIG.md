# Mejlmallar för inloggningen

Klistras in i Supabase: Authentication → Emails → Templates.

| Mall i Supabase | Ämnesrad | Fil |
|---|---|---|
| Magic Link | Din inloggningslänk till Mina sidor | inloggningslank.html |
| Invite user | Välkommen till Mina sidor hos EM-IT | inbjudan.html |
| Reset Password | Välj nytt lösenord till Mina sidor | aterstall-losenord.html |
| Password changed (under Security notifications, slå på den) | Lösenordet till Mina sidor är ändrat | losenord-andrat.html |
| Verification method added (Security notifications, slå på) | En telefon har kopplats till kontot | tvasteg-tillagd.html |
| Verification method removed (Security notifications, slå på) | En telefon har tagits bort från kontot | tvasteg-borttagen.html |

`{{ .ConfirmationURL }}` fylls i av Supabase med själva länken och `{{ .Email }}` med kundens adress.

Kunderna får mejlen först när en egen e-postserver är kopplad (Authentication → Emails → SMTP Settings).
Supabase inbyggda e-post skickar bara till adresser i det egna Supabase-teamet.
Loopia: värd mailcluster.loopia.se, port 465, användarnamn = hela e-postadressen.
