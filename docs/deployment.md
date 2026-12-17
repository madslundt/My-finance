# Installation og drift

## Docker Compose

Kør kommandoerne fra projektmappen. Docker bygger frontend med Node 24 og kopierer de færdige filer til et Python 3.12-image. Appen kører som bruger 10001 med et skrivebeskyttet rodfilsystem. Mappen `/data` er vedvarende, og `/tmp` bruges til midlertidige filer.

```sh
docker compose up -d --build --wait
docker compose ps
curl -fsS http://127.0.0.1:18088/api/health
```

Der behøves ingen konfigurationsfil ved første start. Kopiér eventuelt [.env.example](../.env.example) til `.env` og kør `docker compose up -d --wait` efter ændringer. Behold samme projektnavn og mappe ved opdatering, så Compose genbruger databasen.

| Variabel | Funktion |
| --- | --- |
| `FJORD_BIND` | Lytteadresse på værten. Standard er `127.0.0.1`. Vælg værtens private LAN-adresse til telefoner og andre computere. |
| `FJORD_PORT` | Port på værten, normalt `18088`. |
| `MCP_ALLOW_IMPORTS` | Standard er `false`. Vælg `true` for at tillade alle direkte MCP-klienter at [forhåndsvise og importere filer](how-it-works.md#valgfri-import). |
| `MCP_ALLOWED_HOSTS` | Ekstra tilladte Host-værdier for MCP adskilt af komma, eksempelvis `fjord.lan:18088`. Medtag den adresse og port, agenten bruger. |
| `LLM_BASE_URL` og `LLM_MODEL` | Valgfrie standarder for API-adresse og modelnavn. |
| `LLM_ALLOWED_URLS` | Valgfri kommasepareret liste over præcise API-adresser for både test og chat. Tom liste tillader frit valg. |

Fjord har ingen adgangskontrol. Værtslisten gælder kun MCP og erstatter ingen firewall. Begræns adgang til betroede enheder på hjemmenetværket. Standardforbindelsen mellem browser og Fjord er HTTP, så oplysninger og indtastede nøgler sendes ukrypteret på denne strækning. Brug gerne en lokal HTTPS-proxy, som bevarer Host og videresender det korrekte skema. Eksponér ikke tjenesten på internettet.

## Bankforbindelser

Se [opsætning af Enable Banking](enable-banking.md) for privatkonti, HTTPS, nøglefiler og kontovalg. Uden app-id og returadresse er bankimport slået fra. CSV og PDF virker uafhængigt af bankforbindelsen. Databasen indeholder også kontrolværdier for bankreferencer. En SQLite-kopi indeholder hverken den private nøgle eller bankens sessioner. Forbind banken igen, hvis I flytter til en ny server uden sessionsfilerne.

## Modelserver

Åbn **Indstillinger** og indtast en adresse som `http://modelserver:11434/v1` samt et modelnavn, serveren kender. Adressen skal kunne nås fra containeren. Her henviser `localhost` til selve containeren. Fjord tilføjer `/chat/completions`. Serveren skal acceptere chatbeskeder, `max_tokens` og `temperature` samt returnere tekst i `choices[0].message.content`.

**Test forbindelse** sender en kort anmodning om at svare OK. Ingen regnskabsdata sendes ved testen. **Gem indstillinger** ændrer fælles opsætning med det samme. Ved samme adresse beholder et tomt nøglefelt den gemte nøgle, medmindre I vælger at bruge modellen uden nøgle. Ved en ny adresse skal en eventuel nøgle indtastes igen. **Gendan serverens standarder** fjerner webappens konfiguration.

Webappens opsætning ligger i `/data/llm.json` med filrettigheder 600. En indtastet nøgle ligger i klartekst i denne fil. Beskyt også kopier af volumenet. En nøgle, der allerede er monteret som en serverhemmelighed, kopieres ikke til filen. Ved en egen Compose-opsætning kan I montere nøglen som `/run/secrets/LLM_KEY` sammen med `LLM_BASE_URL` og `LLM_MODEL`. Sørg for, at appens bruger kan læse den. Et privat CA-certifikat kan monteres og angives med miljøvariablen `LLM_CA` inde i containeren.

## Opdatering og sikkerhedskopi

Tag en kopi inden opdatering. Følgende kommandoer laver en konsistent SQLite-kopi i containerens midlertidige mappe og henter den ud. De kopierer kun regnskabet. Gem eventuelt modelindstillinger separat på et beskyttet sted.

```sh
umask 077
mkdir -p backups
docker compose exec -T app python - <<'PY'
import sqlite3
with sqlite3.connect("file:/data/fjord.sqlite?mode=ro", uri=True) as db:
    with sqlite3.connect("/tmp/fjord.sqlite") as copy:
        db.backup(copy)
        assert copy.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
PY
docker compose cp app:/tmp/fjord.sqlite "backups/fjord-$(date +%Y%m%d-%H%M%S).sqlite"
docker compose exec -T app rm /tmp/fjord.sqlite
git pull --ff-only
docker compose up -d --build --wait
```

En kopi på samme maskine beskytter ikke mod tab af maskinen. Opbevar også en kopi på et andet sikkert medie. Ved gendannelse skal I først tage en kopi af den aktuelle database, stoppe appen og kontrollere den ønskede sikkerhedskopi. Erstat derefter `/data/fjord.sqlite` i volumenet med den kontrollerede kopi. Sørg for, at containerens bruger har skriveadgang, inden I starter appen igen.

## Fejlfinding og udvikling

- Brug `docker compose logs --tail=80 app` ved opstartsfejl. Hvis der mangler data, så kontrollér den valgte periode, fravalg og hvilket volumen der er monteret.
- Hvis en faktura afvises, så tjek at den indeholder tekst, er uden adgangskode og følger det danske Bank Norwegian-format. En forkert transaktionssum skal undersøges, før filen importeres.
- Ved modelfejl skal I kontrollere adresse, nøgle, modelnavn og eventuelle begrænsninger i `LLM_ALLOWED_URLS`. Ved afvist MCP-forbindelse skal I kontrollere den afsluttende skråstreg og værtsnavnet med port.

Lokal udvikling uden Docker kræver Python 3.12 og Node 24. Kør fra projektmappen i en POSIX-shell.

```sh
python3.12 -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements.txt pytest
npm ci
npm test
npm run build
uvicorn app:app --host 127.0.0.1 --port 8000
```

Åbn [udviklingsserveren](http://127.0.0.1:8000). Kør eventuelt `npm run dev` i en anden terminal for at bruge Vite med API-proxy. Testene bruger midlertidige databaser og syntetiske oplysninger. Lokale udviklingsdata ligger normalt i `data/`.
