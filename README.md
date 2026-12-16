# Fjord · My finance

Fjord giver en husstand et fælles overblik over udgifter i danske kroner. Importér fakturaer fra Bank Norwegian og bankens CSV-filer, ret kategorier og se, hvordan forbruget ændrer sig. Webappen er på dansk og fungerer på både telefon og computer.

## Kom i gang med Docker

Brug Docker med Compose v2 og Git. Første opstart henter afhængigheder og bygger webappen.

```sh
git clone https://github.com/madslundt/My-finance.git
cd My-finance
docker compose up -d --build --wait
```

Åbn [Fjord på denne computer](http://127.0.0.1:18088/). Databasen starter tom og ligger i Docker-volumenet `fjord-data`. Start og stop med `docker compose up -d` og `docker compose down`. Undlad `down -v`, som også sletter data.

**Fjord har intet login.** Alle med adgang til appen kan læse og ændre regnskabet og indstillingerne. Standardopsætningen lytter kun på den lokale computer. Se [driftsvejledningen](docs/deployment.md) for adgang fra en telefon på et betroet hjemmenetværk. Hold porten lukket mod internettet.

## Fra faktura til overblik

1. Vælg **Importér**. Markér alle årets PDF-fakturaer på én gang. Gennemgå forhåndsvisningen og vælg **Bekræft import**. Fjord viser fejl og dubletter for hver fil. Der er plads til 24 fakturaer, højst 12 MB pr. fil og 48 MB i alt.
2. Importér eventuelle CSV-filer én ad gangen. Brug samme kontonavn ved hver import fra samme konto. Undersøg **Udeladt** og **Ukategoriseret** under **Posteringer**. Tryk på en post for at ændre kategorien eller udelade den.
3. **Overblik** åbner på denne måned. Tryk på perioden for at vælge uge, måned, kvartal, år, alle datoer eller en valgfri periode. Vælg **Se alle** ved kategorierne for at sammenligne med forrige periode og årets månedlige gennemsnit og median.
4. Kontrollér datagrundlaget, før I vurderer spareforslagene. En faktura kan dække dele af to måneder. For at få hele december med kan I få brug for januar-fakturaen fra året efter.
5. Under **Filer** kan I gennemgå posteringerne fra en enkelt import eller slette den igen.

## Kategorier og regler

Under **Kategorier** kan I oprette og omdøbe kategorier, flytte poster fra en kategori og styre automatiske regler. Vælg **Ny regel** og angiv, hvad beskrivelsen skal indeholde, starte eller slutte med eller være præcis lig med. I kan bruge reglen fremover, også på tidligere ukategoriserede poster eller på alle tidligere match. Vælg **Se ændringer** for at kontrollere resultatet, før I gemmer.

Markér **Udelad fra udgifter** på fx udlæg, eller vælg samme handling i en regel. Kategorien bevares. **Vis alle udeladte** under **Posteringer** eller **Kategorier** viser dem på tværs af datoer og konti. Fjern markeringen på en postering for at medregne den igen.

I **Spørg Fjord** kan I spørge om udgifter, oprette og redigere kategorier og kategorisere posteringer i samme samtale. Prøv fx “Hvilke køb mangler en kategori?” og derefter “Flyt købene hos Dyrlæge Vest til en ny kategori Kæledyr”. Det gælder som udgangspunkt kun den valgte periode. Bed om en regel, hvis kategorien også skal bruges ved fremtidige importer. Vælg **Gennemgå forslag**, ret eventuelt forslaget, og bekræft ændringerne.

## Valgfri sprogmodel og MCP

Under **Indstillinger** kan I angive API-adresse, modelnavn og eventuel nøgle til en server, der understøtter OpenAI Chat Completions. Vælg **Test forbindelse** og derefter **Gem indstillinger**. I kan nu bruge **Spørg Fjord** om udgifterne i den valgte periode. Import, grafer, sammenligninger og det første spareforslag virker uden en model.

Chatten sender samtalen, kategorier, egne regler og udvalgte forbrugsdata til den valgte modelserver. Vælg en lokal server, hvis oplysningerne skal blive på hjemmenetværket. Under **Indstillinger → Brug jeres egen chatbot med MCP** kan I kopiere adressen og et [eksempel på MCP-konfigurationen](mcp.example.json) til en betroet chatbot.

MCP har som standard læseadgang. Med `MCP_ALLOW_IMPORTS=true` kan I også [importere via MCP](docs/how-it-works.md#valgfri-import) og [hente månedens faktura fra Outlook med OpenBot](automation/README.md).

## Dokumentation

- [Krav og afgrænsning](docs/requirements.md) beskriver formål, dataformater og funktioner.
- [Sådan virker Fjord](docs/how-it-works.md) gennemgår import, dubletter, beregninger, chat og MCP.
- [Installation og drift](docs/deployment.md) dækker netværk, modelopsætning, sikkerhedskopi, opdatering og test.
