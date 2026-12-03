# EM-IT: hemsida med kundportal

Vanliga filer (HTML, CSS, JavaScript) utan byggsteg. Tänkt att hostas på Vercel,
men fungerar på vilket webbhotell som helst. Inloggning, databas och fillagring sköts av Supabase.

## Filerna

| Fil | Vad den är |
|---|---|
| `index.html` | Startsidan. Kontaktformuläret sparar förfrågningar i databasen. |
| `login.html` | Inloggning med e-post och lösenord, eller med en engångslänk via e-post. |
| `nytt-losenord.html` | Välja lösenord första gången, återställa ett glömt och byta lösenord. |
| `tvasteg.html` | Tvåstegsverifiering med kod från en app i telefonen. Krävs för admin. |
| `portal.html` | Mina sidor: status, ärenden och fakturor för kundens eget företag. |
| `admin.html` | Er vy: förfrågningar, ärenden, kunder, drift och fakturor. |
| `js/config.js` | Här klistrar du in adressen och nyckeln till ert Supabase-projekt. |
| `integritetspolicy.html` | Hur ni hanterar personuppgifter. Fyll i platshållarna i hakparentes. |
| `404.html` | Visas när en adress inte finns. |
| `vercel.json` | Inställningar för Vercel: säkerhetshuvuden och cache. |
| `.vercelignore` | Filer som inte ska publiceras (databasfilen och den här filen). |
| `fonts/` | Typsnitten ligger lokalt, så sidan hämtar inget från Google. |
| `supabase/schema.sql` | Databasen och åtkomstreglerna. Körs en gång. |

## Kom igång

1. **Skapa ett projekt på supabase.com.** Välj en region inom EU.
2. **Kör databasen.** Öppna SQL-editorn i Supabase, klistra in hela `supabase/schema.sql` och kör den.
3. **Koppla sidan.** Kopiera projektets URL och den publika anon-nyckeln från API-inställningarna
   till `js/config.js`. Använd aldrig service_role-nyckeln där.
4. **Ställ in inloggningen** under Authentication i Supabase:
   - Stäng av att nya användare kan registrera sig själva.
   - Under Email: sätt minsta lösenordslängd till 12 (samma som `MIN_PASSWORD` i `js/app.js`)
     och slå på Secure password change.
   - Lägg till adressen där sidan körs som tillåten adress för omdirigering,
     till exempel `http://localhost:8080/**` när du testar och
     `https://em-it.se/**` när sidan är live. Både `portal.html` och `nytt-losenord.html` används.
   - Klistra in mejlmallarna, se `supabase/mejlmallar/LÄS-MIG.md`.
5. **Skapa dig själv.** Lägg till din e-postadress som användare under Authentication.
   Kör sedan detta i SQL-editorn:

   ```sql
   insert into public.user_roles (user_id, role)
   select id, 'admin' from auth.users where email = 'DIN-EPOST';
   ```

6. **Starta lokalt.** Kör `python -m http.server 8080` i den här mappen och öppna
   `http://localhost:8080`. Inloggningslänken fungerar inte om du öppnar filerna med dubbelklick.

## Tvåstegsverifiering för admin

Admin kräver en sexsiffrig kod från en autentiseringsapp, utöver lösenordet eller länken.
Kravet sitter på tre ställen: `private.is_admin()` i databasen (`supabase/tvasteg-admin.sql`),
`getCaller` i serverfunktionerna (`common.ts`) och sidan `admin.html`. Kunder har det inte.

- **Slå på:** logga in, gå till `tvasteg.html` och skanna QR-koden. Lägg gärna till en reservtelefon.
- **Tappat telefonen:** logga in på supabase.com, öppna SQL-editorn och kör
  `delete from auth.mfa_factors where user_id = (select id from auth.users where email = 'DIN-EPOST');`
  Logga sedan in på sajten och slå på tvåstegsverifieringen igen. Ha därför tvåstegsverifiering
  på ditt Supabase-konto också, annars är det den vägen någon tar sig förbi.

## Säkerhetspolicyn (CSP) i vercel.json

Webbläsaren kör bara skript från egna filer och de två små skript som står direkt i sidhuvudet
(klassen `js` och Vercels statistik). De två godkänns med sin kontrollsumma (`sha256-…`).
Ändrar du något av dem, eller lägger till ett nytt skript direkt i en sida, måste kontrollsumman
i `vercel.json` uppdateras. Annars stoppar webbläsaren skriptet. Lägg hellre ny kod i en fil under `js/`.
Anrop får bara gå till den egna sajten och till Supabase-projektet `eafgstgqpsrtwwdewbsq`.

## Lägga upp en kund

Admin, fliken Kunder, knappen Lägg till en kund. Guiden går igenom sex steg:

1. **Start.** En helt ny kund, en förfrågan från hemsidan eller en kund som redan finns i Accounted. Skriv kundens hemsida om den finns.
2. **Uppgifter.** Fylls i automatiskt från förfrågan, Accounted och hemsidan. Hemsidan läses av serverfunktionen `lookup-site`, som hämtar namn, telefon, e-post, adress och org.nr från sidans strukturerade data, länkar och sidfot, och vid behov från kontaktsidan. Org.nr som är personnummer (enskild firma) hämtas aldrig. Kunden kopplas till Accounted om namnet eller org.nr finns där.
3. **Drift.** Hemsida, domän och SSL läggs upp och kontrolleras direkt. Säkerhetskopia går att lägga till med status som sätts för hand.
4. **Avtal.** Föreslås utifrån förfrågan.
5. **Inloggning.** Inbjudan till Mina sidor skickas till kontaktpersonen om du vill.
6. **Granska.** Allt sparas när du klickar på Skapa kunden, och resultatet av kontrollerna visas direkt.

Knappen Skapa kund på en förfrågan öppnar samma guide.

## Fakturor från Accounted

Fakturorna hämtas från bolaget **EM-IT** i Accounted varannan timme (serverfunktionen `accounted`, åtgärden `sync`). Före varje hämtning kontrolleras kopplingarna: en kund vars koppling inte finns i EM-IT, eller som saknar koppling, kopplas om automatiskt om det finns exakt en kund i Accounted med samma org.nr eller samma namn (bolagsform och text inom parentes räknas inte). Kunder som inte finns i Accounted än visas under Fakturor i admin och kopplas när de faktureras första gången.

## Testa innan en riktig kund släpps in

1. Skapa två låtsasföretag med var sin användare på e-postadresser du själv har.
2. Logga in som den första och skapa ett ärende.
3. Logga in som den andra: ärendet ska inte synas.
4. Gå till `admin.html` som kund: sidan ska säga att den bara är för EM-IT.
5. Försök logga in med en adress som inte är upplagd: inget konto ska skapas.

## Bra att veta

- **Säkerheten sitter i databasen.** Reglerna i `schema.sql` avgör vad varje inloggad
  användare får läsa och ändra. Sidorna döljer bara det som ändå inte går att nå.
- **E-post.** Supabase inbyggda utskick är begränsat till ett fåtal mejl i timmen och är tänkt för test.
  Koppla en egen SMTP-tjänst innan kunder börjar logga in.
- **Nya förfrågningar och ärenden syns i admin**, men ni får inget mejl om dem än.
- **Skräppost.** Kontaktformuläret har en enkel robotfälla men ingen CAPTCHA.
- **Personuppgifter.** Ni lagrar kunders namn och e-post. Teckna biträdesavtal med Supabase
  och beskriv behandlingen i en integritetspolicy på sidan.
- **Säkerhetshuvuden.** `vercel.json` tillåter bara anrop till Supabase (`*.supabase.co`).
  Lägger ni till något som hämtar från en annan tjänst, till exempel statistik eller en karta,
  måste den adressen läggas till där, annars blockeras den.

## Publicera på Vercel

Välj ett av sätten. Vercel känner igen att det är en statisk sida; välj **Other** som ramverk
om du får frågan, och lämna byggkommando tomt.

**Via GitHub (rekommenderas).** Lägg mappen i ett GitHub-repo och importera repot i Vercel.
Varje ändring som pushas publiceras automatiskt, och du kan backa till en tidigare version.

**Via Vercels kommandoverktyg.** Kräver Node.js. I den här mappen:

```
npm install -g vercel
vercel
vercel --prod
```

Det första `vercel` skapar en testadress, `vercel --prod` publicerar på riktigt.

**Efter första publiceringen:**

1. Lägg till `em-it.se` under projektets domäninställningar i Vercel. Vercel visar vilka
   DNS-poster som ska in hos Loopia. Lägg in dem där och vänta tills Vercel visar att domänen är klar.
2. Lägg till `https://em-it.se/portal.html` och projektets `.vercel.app`-adress följt av
   `/portal.html` som tillåtna omdirigeringar i Supabase (Authentication, URL Configuration),
   och sätt Site URL till `https://em-it.se`.
3. Testa inloggningen på den riktiga adressen.
