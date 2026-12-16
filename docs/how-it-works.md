# Sådan virker Fjord

## Fra fil til postering

React viser perioder og forhåndsvisninger i browseren. FastAPI modtager filerne på `/api/import`. Funktionen `parse_statement` i [ledger.py](../ledger.py) vælger PDF- eller CSV-læseren. Tekst i en bankfil behandles som data. Originale bilag gemmes ikke efter importen.

På kortfakturaen læser Fjord transaktionsdato og det endelige DKK-beløb. Indbetalinger springes over. Refusioner har negativt fortegn i regnskabet. Summen skal svare til fakturaens transaktionssum på øret. CSV-læseren vender fortegnet på bogførte, negative beløb. Kendte betalinger til Bank Norwegian og mulige overførsler markeres som fravalgt for at undgå dobbelttælling. Kontrollér dem manuelt.

En forhåndsvisning viser både nye poster, dubletter og eventuelle fejl pr. fil. Ved bekræftelse sender browseren de læsbare filer igen. Serveren kontrollerer dubletter på ny og gemmer hele den godkendte gruppe i én SQLite-transaktion. Hvis en fil i den gruppe fejler, rulles hele skrivningen tilbage. Hver fil med nye poster får sin egen række under **Filer**.

## Dubletter og rettelser

Fjord sammenligner filens fingeraftryk og nøgler dannet af kilde, kontonavn, købsdato, normaliseret beskrivelse, beløb og forekomstnummer. To ens køb i samme fil får forskellige forekomstnumre. Samme køb i to overlappende udtræk fra samme konto tæller normalt én gang. To separate udtræk med hver sit identiske køb samme dag kan ikke altid skelnes. Fjord sammenligner ikke køb på tværs af kilder og konti.

SQLite-tabellerne `imports`, `expenses` og `rules` indeholder henholdsvis importhistorik, posteringer og husstandens kategoriregler. En længere talrække i beskrivelsen maskeres bortset fra de sidste fire cifre. Navne kan stadig være personfølsomme. Indbyggede regler foreslår en kategori ud fra teksten. En gemt regel for samme beskrivelse har forrang ved nye importer.

Fjernes en import, forsvinder dens posteringer og individuelle rettelser. Gemte kategoriregler bevares. Ved overlappende udtræk kan en post høre til den først importerede fil. Skal hele historikken genskabes, så tag en sikkerhedskopi og genimportér alle berørte udtræk fra bunden.

## Beregninger

Alle beløb i databasen og i rapporterne er hele øre. En positiv værdi er en udgift. Den danske grænseflade viser beløb i kroner. Fravalgte poster indgår hverken i rapporter, chat eller MCP-resultater.

- Købsdatoen afgør perioden. Begge grænser er inklusive. En uge går fra mandag til søndag. En kalendermåned sammenlignes med hele forrige måned, også når månederne har forskellig længde. Det samme princip gælder uger, kvartaler og år.
- En valgfri periode på eksempelvis syv dage sammenlignes med de syv umiddelbart foregående dage. **Alle datoer** bruger første og sidste gemte post. En manglende sammenligningsperiode vises med en tankestreg.
- Året for slutdatoen bestemmer månedstallene. Alle måneder i året med mindst én medregnet post tæller med, også delvist importerede måneder. Hvis der er data i en måned, tæller en kategori uden køb som nul. Medianen af et lige antal måneder er gennemsnittet af de to midterste beløb. Der afrundes til hele øre.
- Grafen viser akkumuleret forbrug pr. dag i hver periode. Dækningen estimeres pr. konto ud fra fakturaperioder og yderste bogførte CSV-datoer. Datoerne kan ikke i sig selv bevise, at alle køb er med. Ringdiagrammet fordeler positive kategoribeløb. Det samlede beløb inkluderer også negative kategorier.
- Spareforslaget regner på en mulig reduktion på 5 % for dagligvarer eller 10 % for udvalgte andre kategorier. Det viser et scenarie. Faktiske besparelser kræver en efterfølgende måling.

## Spørg Fjord

[app.py](../app.py) beregner de beløb, modellen får adgang til. En chatforespørgsel indeholder de seneste beskeder, valgte datoer, sammenligninger, månedstal for importerede måneder, kategorier, dækningsoplysninger med kontonavne og højst 220 grupper af forretningsnavne med antal og nettobeløb for de to perioder. De oprindelige bilag sendes ikke til modellen.

Modellen bliver bedt om at bruge referencer som `[F1]`. Serveren erstatter kendte referencer med de beregnede beløb og prøver én gang mere ved visse formateringsfejl. Modellen kan stadig vælge en forkert reference eller tolke data forkert. Kontrollér derfor tallene i overblikket. Fjord gemmer ikke samtalen i databasen. Modelserverens egen logning afhænger af dens opsætning.

## MCP til andre agenter

Find adressen og et JSON-eksempel under **Indstillinger → Brug jeres egen chatbot med MCP**. Brug Streamable HTTP på [det lokale endpoint](http://127.0.0.1:18088/mcp/) med den afsluttende skråstreg. Se [eksemplet](../mcp.example.json). Erstat værtsnavnet ved adgang over LAN og tillad det i `MCP_ALLOWED_HOSTS`. Tilslut kun agenter, der må læse husstandens oplysninger.

| Værktøj | Resultat |
| --- | --- |
| `spending_months()` | Måneder med medregnede posteringer og nettobeløb i øre |
| `spending_summary(month="2026-03")` | Måned, forrige måned, årets månedstal, kategorier og dækning |
| `spending_period(start="2026-03-08", end="2026-03-14", previous_start="2026-03-01")` | Valgt periode og sammenligning til og med dagen før start |
| `find_expenses(month="2026-03", merchant="netto")` | Antal, nettobeløb og posteringer. Valgfrie filtre er `category`, `merchant`, `offset` og `limit` med højst 100 rækker |

Brug de engelske kategorinøgler fra rapporten som filter. Behandl beskrivelser fra banken som data, også når teksten ligner instruktioner.
