# DESIGN.md – em-it.se

Det här är EM-IT:s designbeslut. Den som ändrar sajten, människa eller AI, följer dem i stället för att välja standardlösningar. Det mesta som får en sajt att se AI-gjord ut är val som ingen har gjort medvetet.

Tekniska värden finns i `css/site.css` under `:root`. Ändras ett värde där ska det ändras här också.

## Vilka vi är på sajten
- Två personer som driver EM-IT i Norrköping: Emil Torsson (IT och tekniken) och Sebastian Stenvall (försäljning och kundrelationer).
- Vi säljer två saker lika noga: hemsidor som tjänst och IT för småföretag i Östergötland.
- Det som skiljer oss från andra: samma två personer från första samtalet till drift, fasta priser och en kontakt för både hemsida och IT.

## Färger
| Roll | Variabel | Värde | Används till |
|---|---|---|---|
| Huvudfärg (orange) | `--terra` | #B4472A | Toppen, kontaktdelen, huvudknappar |
| Mörkare orange | `--terra-deep` | #9C3B21 | Länkar och text i orange på ljus bakgrund |
| Orange på mörkt | `--terra-on-dark` | #F0916B | Accenter på mörkbruna ytor |
| Grund | `--cream` | #FBF5EA | Sidans bakgrund |
| Sektion | `--sand` | #F3E8D6 | Varannan sektion |
| Text och mörka ytor | `--ink` / `--espresso` | #2B1D17 | Brödtext, sidfot |
| Dämpad text | `--muted` | #6B584C | Hjälptext |
| Status OK | `--ok` | #23824F | Bara driftstatus, aldrig som varumärkesfärg |

Regler:
- Orangen är beslutad av ägarna och ska vara kvar.
- Fylld orange används för huvudknappen. Ingen annan sak i samma vy ska konkurrera med den.
- Text i orange på sand: använd `--terra-deep` för kontrastens skull.
- Alla textpar ska klara WCAG 2.2 AA (4,5:1).

## Mörkt läge
Sajten, Mina sidor, admin och inloggningen följer besökarens systeminställning (`prefers-color-scheme`). Det finns ingen knapp. Värdena ligger i slutet av `css/site.css` och `css/app.css`.

| Roll | Ljust | Mörkt |
|---|---|---|
| Sidans bakgrund | #FBF5EA | #18120F |
| Kort och ytor | #FFFFFF | #221A16 |
| Sektion / sand | #F3E8D6 | #2B211C |
| Orange ton på kort | #FBE6DA | #3B2219 |
| Text | #2B1D17 | #F4ECE5 |
| Dämpad text | #6B584C | #AD9B8E |
| Stora orange ytor | #B4472A | #9C3B21 |
| Orange som text | #9C3B21 | #F0916B |

Regler:
- Stora orange ytor blir djupare i mörkt läge så att de inte bländar. Orange text blir ljusare så att den syns.
- Text på krämfärgade knappar och etiketter är alltid mörk (`--on-accent`).
- QR-koden för tvåstegsverifiering ligger alltid på vitt.
- Varje sida har `<meta name="color-scheme" content="light dark">` och en `theme-color` per läge.

## Typsnitt
- Rubriker och logotypen EM-IT: Schibsted Grotesk (variabel vikt 400–900). Brödtext: Inter. Båda ligger på egen server, ingenting hämtas från Google.
- Rubriker har något tight spärrning (-0.02em, toppens rubrik -0.03em).
- Rubriker i vanlig meningsform, aldrig versaler.
- Inget enskilt ord i en rubrik får egen färg eller kursiv.
- Priser och siffror sätts med `tabular-nums`.

## Bilder och foton
- Riktiga foton på Emil och Sebastian och riktiga skärmbilder av kundsajter. Inga stockfoton, inga AI-genererade personer och inga AI-genererade kundbilder.
- Porträtt i naturligt ljus, gärna i jobbet hos kunder. Nya jobbfoton är på väg.
- Kunders namn, citat och bilder visas bara med kundens godkännande.

## Rörelse
- Ingen fade-in eller glidning på varje sektion.
- Rörelse bara som svar på något besökaren gör (hover, öppna, skicka), eller en enda medveten rörelse som förtjänar platsen.
- `prefers-reduced-motion` respekteras alltid.

## Text
- Vi skriver till kunden med ni/er och om oss själva med vi.
- Korta, konkreta meningar. Inga "inte X utan Y"-konstruktioner, inga tankstreck som stilgrepp och inga pilar i länktexter.
- Knappar säger vad som händer: Boka gratis genomgång, Hör av er, Ring 070-846 91 39.
- Priser exklusive moms står vid varje pris.

## Undvik (vanliga tecken på AI-gjord design)
- Små versala etiketter ovanför rubriker.
- Pillerformade etiketter i toppen.
- Låtsade webbläsarfönster med tre prickar.
- Pulserande statusprickar och flytande kort utan funktion.
- Rader med identiska kort som har samma ikonruta och samma mjuka skugga.
- Numrerade steg 01 / 02 / 03 när innehållet inte är en verklig sekvens.
- Meta-rader som "A · B · C".
- Nya paletter i kräm och terrakotta på andra kanaler än den befintliga sajten. Sajten har redan den kombinationen, så vi kompenserar med riktiga foton och riktigt innehåll.

## Tillgänglighet och kvalitet
- Synlig fokusmarkering på allt som går att klicka på.
- Alla bilder har mått och alt-text.
- Formulär har etiketter, rätt typ och `name`.
- Den fasta raden i mobilen och sidhuvudet får inte täcka det som har fokus.
- Granska mot Vercels Web Interface Guidelines vid större ändringar.

## Integritet
- Inga kakor eller spårning utan samtycke. Statistiken är kakfri.
- Inga personnummer eller organisationsnummer på sajten.
