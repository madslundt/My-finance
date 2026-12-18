# Fjord · My finance

Fjord giver en husstand et fælles overblik over udgifter i danske kroner. Hent posteringer automatisk fra Danske Bank og Bank Norwegian, eller importér CSV-filer og kortfakturaer i PDF. Ret kategorier og se, hvordan forbruget ændrer sig. Webappen er på dansk og fungerer på både telefon og computer.

## Kom i gang med Docker

Brug Docker med Compose v2 og Git. Første opstart henter afhængigheder og bygger webappen.

```sh
git clone https://github.com/madslundt/My-finance.git
cd My-finance
docker compose up -d --build --wait
```

Åbn [Fjord på denne computer](http://127.0.0.1:18088/). Databasen starter tom og ligger i Docker-volumenet `fjord-data`. Start og stop med `docker compose up -d` og `docker compose down`. Undlad `down -v`, som også sletter data.

**Fjord har intet login.** Alle med adgang til appen kan læse og ændre regnskabet og indstillingerne. Standardopsætningen lytter kun på den lokale computer. Se [driftsvejledningen](docs/deployment.md) for adgang fra en telefon på et betroet hjemmenetværk. Hold porten lukket mod internettet.

## Automatisk bankimport

Med [Enable Banking](docs/enable-banking.md) kan Fjord hente bogførte posteringer dagligt fra **Danske Bank** og **Bank Norwegian**. Forbind hver bank separat i **Indstillinger**. Vælg kreditkortet hos Bank Norwegian og behold kontonavnet **Bank Norwegian** for at matche tidligere PDF-fakturaer. I kan stadig bruge filimport.

## Fra faktura til overblik

1. Vælg **Importér**. Markér alle årets PDF-fakturaer på én gang. Gennemgå forhåndsvisningen og vælg **Bekræft import**. Fjord viser fejl og dubletter for hver fil. Der er plads til 24 fakturaer, højst 12 MB pr. fil og 48 MB i alt.
2. Importér eventuelle CSV-filer én ad gangen. Brug samme kontonavn ved hver import fra samme konto. Undersøg **Udeladt** og **Ukategoriseret** under **Posteringer**. Tryk på en post for at ændre kategorien eller udelade den.
3. **Overblik** åbner på denne måned. Tryk på perioden for at vælge uge, måned, kvartal, år, de seneste 3 eller 12 hele måneder, alle datoer eller en valgfri periode. Tryk på **Alle kategorier** for at følge fx dagligvarer alene eller fravælge enkelte kategorier. Skift fra **Akkumuleret** til **Pr. uge** for perioder på op til to måneder eller **Pr. måned** for længere perioder. Under søjlerne vises medianen pr. kategori for de valgte uger eller måneder. Tryk på grafen for at se beløb for en bestemt uge eller måned. Som standard sammenligner Fjord med **Typisk forbrug** ud fra op til to års historik. Tryk på **Datagrundlag** for at se perioderne og deres vægt. Under **Sammenlign med** kan I også vælge forrige periode eller flytte sammenligningen en uge, måned, et kvartal eller et år tilbage. Vælg **Se alle** ved kategorierne for at se begge beløb pr. kategori og årets månedlige gennemsnit og median.
4. Under **Spareforslag** kan I vælge **Prøv med egne tal** for at se købene og regne på et alternativ. Kontrollér datagrundlaget, før I vurderer forslaget. En faktura kan dække dele af to måneder. For at få hele december med kan I få brug for januar-fakturaen fra året efter.
5. Under **Filer** kan I gennemgå posteringerne fra en enkelt import eller slette den igen.

Fjord skjuler [overførsler mellem egne bankkonti](docs/how-it-works.md#overførsler-mellem-egne-konti), når begge poster entydigt angiver samme afsender, modtager, dato og beløb. To ens beløb på samme dato er ikke nok.

## Opsparing

Vælg **Opsparing → Vælg overførsler**. Markér jeres opsparingskonti, eller vælg **Til opsparing** ud for en udeladt bankpost. Vælg **Gem valg**. Fjord viser opsparing, investering og samlet netto pr. måned. Tryk på en måned for at se de enkelte overførsler.

Fjord bruger automatisk Nordnets indbetalinger og hævninger. [Læs om beregningen](docs/how-it-works.md#opsparing), hvis I også importerer overførslerne fra banken.

## Investeringer

Vælg **Importér** og gennemgå én dansk CSV-fil fra Nordnet ad gangen. De to filer kan importeres i vilkårlig rækkefølge. Samme depotnummer giver samme alias, fx **Aktiesparekonto**.

- **Transaktioner og notaer** viser bevægelserne. Vælg periode og et eller flere depoter hos Nordnet, og vælg **Eksporter CSV**. Har I brugt den tidligere import, kan I indlæse filen igen for at få handler og manglende detaljer med.
- **Aktietabel** viser værdipapirerne på en bestemt dato. Eksportér hele depotet. Behold filnavnet med depotnummer og dato, eller angiv begge i Fjord. Importér en ny aktietabel, når I vil opdatere værdierne. Tidligere datoer bevares.

Efter første import vises **Investeringer**. Vælg ét eller alle depoter og en periode. **Overblik** viser værdipapirernes værdi uden kontanter, urealiseret afkast og periodens bevægelser. Nettoindtægten er udbytte og renter efter bogført udbytteskat. **Beholdninger** viser den seneste aktietabel for hvert depot til og med periodens slutdato. Vælg en dato i historikken for at se de daværende positioner. Under **Posteringer** kan I søge på navn eller ISIN, filtrere på fx køb eller salg og åbne en post for at se detaljer.

Under **Investeringer → Rediger depotnavne** kan I ændre eller fjerne et alias. Fjord genkender fortsat depotet i nye filer. Sletter I den sidste import for et depot, bliver dets alias også slettet.

Nordnet-poster påvirker ikke udgifterne. Tjek under **Posteringer → Udeladt**, at jeres overførsler fra banken til Nordnet er udeladt. Under **Filer** kan I gennemgå eller fjerne en hel import, også når den indeholder flere depoter.

## Månedlige mål

Vælg **Kategorier → Foreslå mål for alle kategorier** for at få forslag fra den tilsluttede sprogmodel på én gang. Sammenlign med jeres eksisterende mål, ret beløbene og markér dem, I vil bruge. Vælg **Gem valgte mål**. Ingen mål er valgt på forhånd. Under **Uden forslag** kan I selv angive beløb. Uden en model hedder knappen **Gennemgå månedlige mål**.

Vælg **Kategorier → Sæt mål** ud for en kategori. Skriv et beløb i kroner eller brug medianen, hvis der er historik nok. Med en tilsluttet sprogmodel kan I vælge **Få forslag fra Fjord**. Ret eventuelt beløbet, vælg **Se ændringer** og bekræft. Alle mål er valgfrie.

Vælg en måned i **Overblik** for at se, hvor meget der er tilbage, eller hvor meget I er gået over målet. Tryk på målet for at rette eller fjerne det. [Læs om beregningen og forslagene](docs/how-it-works.md#månedlige-mål).

## Kategorier og regler

Vælg **Kategorier → Se kategoriforslag** for at gennemgå medregnede posteringer, der mangler en kategori. Åbn en kategori for at se de enkelte køb. Markér hele kategorier eller enkelte posteringer, og vælg **Bekræft valg**. Forslagene dækker alle datoer og konti. Fjord genkender også butikker ved nye importer uden brug af en sprogmodel.

Under **Kategorier** kan I oprette og omdøbe kategorier, flytte poster fra en kategori og styre automatiske regler. Vælg **Ny regel** og angiv, hvad beskrivelsen skal indeholde, starte eller slutte med eller være præcis lig med. I kan bruge reglen fremover, også på tidligere ukategoriserede poster eller på alle tidligere match. Vælg **Se ændringer** for at kontrollere resultatet, før I gemmer.

Markér **Udelad fra udgifter** på fx udlæg, eller vælg samme handling i en regel. Kategorien bevares. **Vis alle udeladte** under **Posteringer** eller **Kategorier** viser dem på tværs af datoer og konti. Fjern markeringen på en postering for at medregne den igen.

I **Spørg Fjord** kan I spørge om udgifter, oprette og redigere kategorier og kategorisere posteringer i samme samtale. Prøv fx “Hvilke køb mangler en kategori?” og derefter “Flyt købene hos Dyrlæge Vest til en ny kategori Kæledyr”. Det gælder som udgangspunkt kun den valgte periode. Bed om en regel, hvis kategorien også skal bruges ved fremtidige importer. Vælg **Gennemgå forslag**, ret eventuelt forslaget, og bekræft ændringerne.

## Valgfri sprogmodel og MCP

Under **Indstillinger** kan I angive API-adresse, modelnavn og eventuel nøgle til en server, der understøtter OpenAI Chat Completions. Vælg **Test forbindelse** og derefter **Gem indstillinger**. I kan nu bruge **Spørg Fjord** om udgifterne i den valgte periode. Import, grafer, sammenligninger og det første spareforslag virker uden en model.

Chatten sender samtalen, kategorier, månedlige mål, egne regler og udvalgte forbrugsdata til den valgte modelserver. Vælg en lokal server, hvis oplysningerne skal blive på hjemmenetværket. Under **Indstillinger → Brug jeres egen chatbot med MCP** kan I kopiere adressen og et [eksempel på MCP-konfigurationen](mcp.example.json) til en betroet chatbot.

MCP har som standard læseadgang. Med `MCP_ALLOW_IMPORTS=true` kan I også [importere via MCP](docs/how-it-works.md#valgfri-import) og [hente månedens faktura fra Outlook med OpenBot](automation/README.md).

## Dokumentation

- [Krav og afgrænsning](docs/requirements.md) beskriver formål, dataformater og funktioner.
- [Sådan virker Fjord](docs/how-it-works.md) gennemgår import, dubletter, beregninger, chat og MCP.
- [Installation og drift](docs/deployment.md) dækker netværk, modelopsætning, sikkerhedskopi, opdatering og test.
