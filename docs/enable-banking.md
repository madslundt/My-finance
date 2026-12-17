# Automatisk import med Enable Banking

Brug én Enable Banking-app til begge banker. I kan tilslutte Danske Bank, Bank Norwegian eller begge. Fjord beder kun om at læse posteringer. Godkend i banken, og vælg derefter i Fjord, hvilke konti der skal indgå i husstandens regnskab.

## Opsæt serveren én gang

Hold Fjord lukket mod internettet. Browseren vender tilbage fra banken til Fjord, så kun browseren behøver adgang til returadressen. Alle med adgang til Fjord kan læse regnskabet og administrere forbindelserne. Brug én serverproces med én worker.

### Registrér appen

1. Åbn [API applications](https://enablebanking.com/cp/applications) og vælg **Production** og **Generate in the browser**. Navngiv appen Fjord. Brug kun egne konti til privat brug i begrænset tilstand.
2. Ved lokal Docker på samme computer som browseren bruger I adresserne i tabellen. Har I en privat HTTPS-proxy, så brug i stedet dens adresse med de samme stier. Produktionsappen kræver HTTPS. Vælg et fast værtsnavn og port.
3. Beskriv privat brug med læseadgang til egne posteringer, og angiv jeres kontaktadresse. Vælg **Register**. Browseren henter en privat PEM-nøgle. Gem den sikkert. Filnavnet uden `.pem` er app-id'et. Se også [registreringsvejledningen](https://enablebanking.com/docs/api/control-panel/).

| Felt | Eksempel til lokal Docker |
| --- | --- |
| Allowed redirect URLs | `https://localhost:18443/api/bank/callback` |
| Privacy URL | `https://localhost:18443/privacy.html` |
| Terms URL | `https://localhost:18443/terms.html` |

### Lokal Docker med HTTPS

Den valgfrie [Compose-fil](../compose.bank.yaml) bruger kun denne computers loopback-adresse. Den erstatter HTTP-porten og genbruger projektets database. Brug Docker Compose med understøttelse af `!override` (2.24.4 eller nyere). Eksemplet er til macOS med Docker Desktop og OpenSSL 3 eller nyere.

Gem de tre filer i en separat, privat mappe uden for projektet. Erstat `APP-ID` med filnavnets id. Brug et eksisterende betroet localhost-certifikat, hvis I har et. Ellers kan I oprette et til ét år med kommandoerne nedenfor. Kontrollér først, at I ikke overskriver eksisterende nøgler.

```sh
umask 077
dir="$HOME/.config/fjord/enable-banking"
mkdir -p "$dir"
mv -i "$HOME/Downloads/APP-ID.pem" "$dir/private.pem"
chmod 600 "$dir/private.pem"
openssl req -x509 -newkey rsa:3072 -sha256 -nodes -days 365 \
  -subj '/CN=localhost' -addext 'subjectAltName=DNS:localhost' \
  -addext 'extendedKeyUsage=serverAuth' -addext 'basicConstraints=critical,CA:FALSE' \
  -keyout "$dir/localhost.key" -out "$dir/localhost.crt"
```

For at stole på jeres eget localhost-certifikat til TLS i macOS kan I føje det til brugerens login-nøglering. Kontrollér certifikatet først. Godkend aldrig et ukendt certifikat. Gentag ved fornyelse og fjern det gamle certifikats tillid med `security remove-trusted-cert` efterfulgt af den gamle certifikatfil.

```sh
openssl x509 -in "$dir/localhost.crt" -noout -subject -dates -fingerprint -sha256
security add-trusted-cert -r trustRoot -p ssl \
  -k "$HOME/Library/Keychains/login.keychain-db" "$dir/localhost.crt"
```

Tilføj disse værdier til den lokale `.env` i projektmappen. Erstat `APP-ID`. Filerne med nøgler monteres skrivebeskyttet. På Linux skal containerens bruger (normalt UID 10001) have adgang til mappen og filerne. Giv ikke alle læseadgang.

```dotenv
COMPOSE_FILE=compose.yaml:compose.bank.yaml
ENABLE_BANKING_APP_ID=APP-ID
ENABLE_BANKING_REDIRECT_URL=https://localhost:18443/api/bank/callback
```

Kør `docker compose up -d --build --wait` og åbn [Fjord lokalt](https://localhost:18443/). Kontrollér at browseren viser en sikker forbindelse. Ved skift fra HTTP skal eventuelle MCP-klienter også bruge HTTPS og stole på det samme certifikat.

### Eksisterende privat HTTPS-proxy

Behold den normale Compose-fil uden `COMPOSE_FILE` og angiv app-id og den registrerede HTTPS-returadresse i `.env`. Montér kun signeringsnøglen med følgende i `compose.override.yaml`. Proxyen skal bevare Host inklusiv port, videresende HTTPS-skemaet fra en betroet adresse og undlade at logge returadressens parametre. Start med `docker compose up -d --build --wait`. Ved drift uden Docker kan `ENABLE_BANKING_KEY_FILE` angive den fulde sti til PEM-filen. Kør Uvicorn med `--no-access-log`.

```yaml
services:
  app:
    volumes:
      - ${HOME}/.config/fjord/enable-banking/private.pem:/run/secrets/enable-banking/private.pem:ro
```

### Samme adresse hjemme og via Tailscale

1. Opret en privat A-record for `fjord.home.arpa` i UniFi med serverens LAN-adresse. En eksisterende Tailscale-regel for delt DNS for `home.arpa` kan bruge samme record, når klienten accepterer ruten til serveren og DNS-serveren. Åbn ingen offentlige porte.
2. Begræns HTTPS-proxyen til betroede klienter. Kontrollér certifikatet og åbn `https://fjord.home.arpa/api/health` på hver enhed, der skal godkende bankadgang. Svaret skal være `{"ok":true}`. Hold MCP på sin særskilte adresse.
3. I [Enable Banking](https://enablebanking.com/cp/applications) vælger I **⋮ → Edit** på den eksisterende app. Tilføj `https://fjord.home.arpa/api/bank/callback` på sin egen linje under **Allowed redirect URLs** og vælg **Save**. Behold kun andre adresser, I stadig kontrollerer.
4. Sæt `ENABLE_BANKING_REDIRECT_URL=https://fjord.home.arpa/api/bank/callback` i serverens private `.env`. Genopret app-containeren med den nye værdi. Åbn [bankopsætningen](https://fjord.home.arpa/#bank-setup) og godkend på samme enhed.
5. Begge banker bruger serverens valgte returadresse. Skal I tilbage til localhost, så skift serverens værdi til den registrerede localhost-adresse og genopret app-containeren, inden I starter tunnelen nedenfor.

### Hjemmeserver med SSH og lokal returadresse

Hvis Fjord allerede kører på en hjemmeserver med en privat Unix-socket, kan I bruge samme HTTPS-returadresse som i den lokale Docker-opsætning. Serveren håndterer godkendelsen og den daglige import. Computeren behøver kun være tændt, når I forbinder banken, fornyer adgangen eller godkender ekstra historik.

1. Brug app-id og `https://localhost:18443/api/bank/callback` på serveren. Overfør kun Enable Bankings signeringsnøgle via SSH til serverens beskyttede mappe med hemmeligheder, montér den skrivebeskyttet, og angiv stien i containeren med `ENABLE_BANKING_KEY_FILE`. Lad serverens eksisterende datamappe være monteret. Brug ikke `compose.bank.yaml` på hjemmeserveren.
2. Uvicorn skal lytte på en Unix-socket i en privat mappe og stole på proxyens `X-Forwarded-Proto`. Kun hvis alle klienter på denne socket er betroede proxyer, kan I bruge `--forwarded-allow-ips '*'` sammen med `--uds`. Brug aldrig denne indstilling på en åben TCP-port. Den normale LAN-proxy skal overskrive videresendte headere og afvise ukendte værtsnavne.
3. Behold `localhost.crt` og `localhost.key` på computeren i mappen fra HTTPS-vejledningen. Stop en eventuel lokal Fjord-container på port 18443 uden at slette dens data. Kontrollér SSH-adgangen til serveren, og brug projektets Python-miljø med afhængighederne fra `requirements.txt`.
4. Start [tunnelen](../automation/bank_tunnel.py) fra projektmappen. Erstat eksempelværten og stien med egne værdier.

```sh
.venv/bin/python automation/bank_tunnel.py min-server /sti/til/socket/fjord.sock
```

På hjemmeserverens LAN-adresse skal I vælge **Indstillinger → Åbn bankopsætning** fra den computer, hvor tunnelen kører. Linket åbner [bankopsætningen via SSH](https://localhost:18443/#bank-setup) i en ny fane. På en telefon eller en anden computer peger localhost på den pågældende enhed. Kontrollér den sikre forbindelse og at de eksisterende importer vises. Forbind banken fra denne adresse. Hold terminalen åben, indtil I er tilbage i Fjord og har kontrolleret importen. Stop tunnelen med Ctrl+C. Brug serverens sædvanlige adresse til daglig. Start tunnelen igen ved fornyelse. Start ikke samtidig en separat lokal Fjord med samme returadresse.

### Aktivér egne konti

Vælg **Activate by linking accounts** ved Fjord i [kontrolpanelet](https://enablebanking.com/cp/applications). Vælg Danmark, Danske Bank og privat brug. Gennemgå aftalen, godkend hos banken og bekræft de ønskede konti. Tjek at appen er aktiv i begrænset tilstand. Gentag for eventuelle andre egne konti. Denne [tilknytning](https://enablebanking.com/docs/api/linked-accounts/) bestemmer hvilke konti appen må bruge. Derefter skal I godkende selve forbindelsen i Fjord for hver bank.

### Kontonavn og sidste fire cifre

I **Indstillinger** viser Fjord bankens navn på kontoen sammen med valuta og de sidste fire cifre, f.eks. **Daglig økonomi · DKK · •••• 1234**. Hvis banken ikke sender et brugbart navn, bruger Fjord produktnavnet eller den maskerede konto. To konti kan have samme navn i banken.

Feltet **Kontonavn** er navnet i Fjords regnskab. Brug samme navn som ved tidligere filimport. Det låses efter første synkronisering og ændres ikke, når banken opdaterer sit navn på kontoen.

## Bank Norwegian

1. Gå til **Indstillinger → Bank Norwegian → Forbind Bank Norwegian**. Godkend adgangen hos banken og vend tilbage i samme browser.
2. Markér kreditkortet i DKK. Fjord skjuler konti markeret som opsparing. Hvis banken ikke oplyser kontotypen, skal I selv kontrollere, at I har valgt kortet.
3. Behold navnet **Bank Norwegian** for kortet med tidligere PDF-fakturaer. Vælg **Gem og synkroniser**. Giv eventuelle andre kort særskilte navne. En PDF henføres altid til kontoen **Bank Norwegian**.
4. Sammenlign første import under **Filer** med en faktura. Fjord bruger købsdatoen, når den findes, og fratrækker refusioner. Kendte indbetalinger springes over. Kontrollér også **Posteringer → Udeladt** for uklare krediteringer. Forskelle i dato, tekst eller kontonavn kan give dubletter. Brug PDF til ældre perioder eller som reserve. Undgå at køre den månedlige Outlook-import parallelt, når I har kontrolleret bankimporten.

Fjord beder om op til 90 dages adgang til kortet. Se [Bank Norwegians beskrivelse af samtykke og kreditkort](https://developer.banknorwegian.com/documentation/openbanking/index.html).

## Danske Bank

Vælg **Indstillinger → Danske Bank → Forbind Danske Bank** og godkend. Markér privatkonti i DKK og giv dem samme navne som ved CSV-import. Vælg **Gem og synkroniser**. Fjord henter bogførte udgifter og fravælger kendte kortindbetalinger og mulige overførsler. [Entydige overførsler mellem egne konti](how-it-works.md#overførsler-mellem-egne-konti) skjules helt. Ved ny eller fornyet forbindelse gemmer Fjord en hash af kontoens fulde identifikator, hvis banken oplyser den. Forny en ældre forbindelse for at få denne oplysning med.

## Hent ældre posteringer

1. Åbn **Indstillinger** og vælg **Hent ældre posteringer** ved den ønskede bank. Det virker både ved første tilslutning og på en eksisterende forbindelse.
2. Vælg den første bogføringsdato mindst 90 dage tilbage og tryk **Godkend historik i banken**. Godkend igen, også hvis banken allerede er tilsluttet.
3. Kontrollér kontovalg og navne, når du kommer tilbage til Fjord. Tryk **Importér fra** med den valgte dato. Gør det med det samme. [Bank Norwegian](https://developer.banknorwegian.com/documentation/openbanking/index.html) giver kun adgang til ældre posteringer i den første time efter godkendelsen.

Fjord beder [Enable Banking](https://enablebanking.com/docs/faq/) om den længst tilgængelige historik fra datoen til i dag. Banken kan levere en kortere periode. Se datoen for den ældste udgift pr. konto i svaret, også når udgiften allerede var importeret. Datoen beviser ikke, at alle køb er med. Et kortkøb kan ligge før startdatoen, hvis det først blev bogført senere. Supplér eventuelt med PDF eller CSV.

Historikken hentes kun denne ene gang. Fjern markeringen ved **Hent også historik** for at nøjes med en almindelig synkronisering.

## Daglig drift

Første import dækker som standard op til 90 dage. Derefter henter Fjord dagligt med syv dages overlap. Navne låses efter første synkronisering. Vælg **Synkroniser nu** for at hente manuelt. Ved en midlertidig fejl i den daglige import forsøger Fjord igen efter seks timer. Brug **Forny adgang** ved udløb.

Hver bank har sin egen session, sit eget kontovalg og sin egen tidsplan. Fjord gemmer dem i `enable-banking.json` og `enable-banking-norwegian.json` i datamappen. Beskyt disse filer som nøgler. Fjern alle markeringer og vælg **Sæt import på pause** for at stoppe hentningen. **Afbryd forbindelse** lukker den valgte session og fjerner den lokale sessionsfil. De importerede poster bevares.

## Kontrol og fejlfinding

- **Ukendt loginadresse**. Fjord åbner kun loginadresser fra Enable Banking, som starter med `https://auth.enablebanking.com/ais/` eller `https://tilisy.enablebanking.com/ais/`. Det er bankens logintrin. Returadressen peger stadig på Fjord. Hvis fejlen opstår, så kontrollér serverversionen og oplys kun bankens navn og tidspunktet ved fejlsøgning. Del aldrig hele loginlinket.
- Hvis **Åbn bankopsætning** peger på localhost efter flytning, så sammenlign serverens `ENABLE_BANKING_REDIRECT_URL` med adressen i Enable Banking. Begge skal ende med `/api/bank/callback` uden ekstra skråstreg. Genopret containeren efter ændring af miljøvariablen og genindlæs siden.
- Hvis værtsnavnet kun virker hjemme, så kontrollér Tailscales login, DNS-indstillinger og rute til hjemmenetværket. Prøv `tailscale dns query fjord.home.arpa A` og `curl -fsS https://fjord.home.arpa/api/health`. Hvis DNS svarer korrekt, men klienten husker en tidligere fejl, så vent på at dens DNS-cache udløber. Spring aldrig en certifikatadvarsel over.
- **Inaktiv app eller ingen konti**. Kontrollér først tilknytningen i Enable Banking. Fjord viser kun DKK-konti med adgang til posteringer. Gennemfør godkendelsen i samme browser inden ti minutter. Brug det præcise værtsnavn og port fra returadressen.
- **Manglende posteringer**. Sammenlign **Filer** og **Posteringer → Udeladt** med kontoudtoget. Danske Bank-importen springer reserverede beløb over og bruger kun indbetalinger til at matche overførsler. Samme kontonavn, dato, beskrivelse og beløb hjælper med at genkende dubletter. Brug CSV til manglende perioder. En slettet bankimport kan komme igen ved næste synkronisering.
- **Adgang og sikkerhed**. Del aldrig nøgler, sessionsfiler eller en returadresse med engangskode. Hold dem ude af Git, Docker-images og logfiler. Brug `git check-ignore .env data/enable-banking.json data/enable-banking-norwegian.json` til kontrol. Opbevar sikkerhedskopier privat. Ved tab af adgang kan I også [tilbagekalde samtykke hos Enable Banking](https://enablebanking.com/data-sharing-consents/).
