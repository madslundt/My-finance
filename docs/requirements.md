# Krav og afgrænsning

Fjord skal gøre det muligt for en husstand at se, hvad pengene går til, og finde udgifter, som kan ændres. Regnskabet er fælles. Der er ingen opdeling efter person.

## Funktionelle krav

| Område | Forventet adfærd |
| --- | --- |
| Adgang | Webappen er på dansk og kan bruges på mobil og computer uden login. Alle enheder bruger den samme database på serveren. |
| Kort | Brugeren kan vælge flere fakturaer på én gang, kontrollere hver faktura og godkende de gyldige samlet. En afvigelse fra fakturaens sum afviser filen. |
| Andre konti | Brugeren kan give hver CSV-konto et navn og importere overlappende udtræk. Fjord springer kendte posteringer over og bevarer ens køb, der optræder flere gange i samme fil. |
| Kontrol | Forhåndsvisning ændrer ingen posteringer. Der skal være mulighed for at rette en kategori, huske en regel, fravælge en post og fjerne en import. |
| Kategorier og regler | Brugeren kan vedligeholde kategorier og regler for eksakt tekst, deltekst, begyndelse og slutning. Brugeren kan forhåndsvise en eller alle regler på tidligere posteringer og vælge kun ukategoriserede eller alle match. |
| Forslag i chat | I samme samtale kan brugeren spørge om udgifter og få redigerbare forslag til kategorier, regler og kategorisering af eksisterende posteringer. Brugeren skal bekræfte ændringen i appen. |
| Månedlige mål | Husstanden kan sætte, rette og fjerne valgfrie forbrugsmål pr. kategori og følge dem i månedsvisningen. Modellen kan foreslå mål samlet for alle kategorier ud fra dækkede måneder. Brugeren kan rette forslag og bekræfte et udvalg på én gang. |
| Udgifter | Indtægter, kontosaldi, udlæg og kortindbetalinger indgår ikke. Udlæg markeres med Udelad fra udgifter manuelt eller via en regel. Alle udeladte poster kan findes samlet og medregnes igen. Kortrefusioner reducerer udgifterne. Entydigt matchede overførsler mellem egne bankkonti skjules helt. Mulige overførsler og kortbetalinger kan stadig ses under Udeladt. |
| Opsparing | Vis månedlige nettooverførsler til opsparing og investering pr. valuta. Brugeren vælger opsparingskonti til entydigt matchede overførsler og kan medregne udeladte bankposter uden at ændre udgifter. |
| Periode | Første visning bruger indeværende måned i Danmark. Genveje omfatter denne og forrige uge, måned, kvartal og år samt de seneste 3 og 12 hele måneder. Brugeren kan vælge alle datoer eller selv angive begge grænser. |
| Analyse | Overblik, kategorier og posteringer følger valget. Sammenlign som standard med typisk forbrug fra flere dækkede perioder. Vis perioderne og deres vægt. Lad brugeren vælge forrige periode eller samme periode en uge, en måned, et kvartal eller et år tidligere. Vis årets gennemsnit og median pr. måned. Oplys, hvilke måneder og filer der indgår. |
| Besparelser | Vis et regneeksempel, når datagrundlaget tillader det. En valgfri sprogmodel kan besvare opfølgende spørgsmål på dansk. |
| Model | Brugeren kan teste og gemme API-adresse, model og eventuel nøgle via browseren. Testen må ikke sende regnskabsdata. En gemt nøgle må ikke vises igen eller flyttes til en anden adresse. |
| Agenter | MCP giver som standard kun læseadgang til regnskabet. Serveren kan særskilt tillade forhåndsvisning og import af én fil ad gangen. Ingen MCP-værktøjer giver adgang til nøgler. |

## Input

- Danske Bank Norwegian-fakturaer med tekstlag, synlig fakturaperiode og transaktionssum i DKK. Højst 60 sider pr. PDF, 24 PDF-filer pr. import, 12 MB pr. fil og 48 MB i alt. Scanninger kræver tekstgenkendelse uden for appen.
- Én dansk Nordnet-CSV med bogføringsdato, `Depot`, `Transaktionstype`, `Beløb` og `Valuta`. Fjord læser tabulator, semikolon eller komma som skilletegn og understøtter UTF-16, UTF-8 og Windows-1252. Behold filens oprindelige kolonner, herunder `Id` når det findes. Beløb har højst to decimaler og vises i den bogførte valuta.
- Nordnets aktietabel med navn, valuta, antal, GAK, seneste kurs, værdi og afkast i DKK samt ISIN. Depot og dato findes i filnavnet eller angives i webappen.
- Én semikolonsepareret CSV-fil ad gangen i UTF-8 eller Windows-1252. Kolonnerne `Dato`, `Tekst` og `Beløb` skal findes. Kolonnerne kan stå i vilkårlig rækkefølge. `Status` er valgfri. Ekstra felter som saldo ignoreres.

```csv
Dato;Tekst;Beløb;Status
04.01.2026;Eksempelbutik;-123,45;Bogført
05.01.2026;Café;-74,00;Udført
```

Beløb er i DKK med decimalkomma og eventuelt punktum som tusindtalsseparator. Datoer kan have formatet `DD.MM.ÅÅÅÅ`, `DD-MM-ÅÅÅÅ`, `DD/MM/ÅÅÅÅ`, `ÅÅÅÅ-MM-DD` eller `DD.MM.ÅÅ`. Tom status, Udført, Bogført, Completed og Booked accepteres. Positive poster i bankfilen bruges kun til at matche overførsler mellem egne konti.

## Driftskrav og grænser

- En vært med Docker og Docker Compose v2 med understøttelse af `--wait` og `start_interval`. Bygningen kræver adgang til containerregistre, npm og PyPI. Ved normal brug leverer appen selv grafik, skrifttyper og frontend.
- Én vedvarende, skrivbar datamappe. Brug én app-instans pr. regnskab. Brug kun et betroet netværk.
- En moderne browser med understøttelse af dialoger, filvalg og datoer. Chat kræver desuden en kompatibel modelserver, som containeren kan nå.
- Filimport er manuel. Med [Enable Banking](enable-banking.md) kan husstanden tilvælge daglig import fra Danske Bank og Bank Norwegian hver for sig. Nordnet understøtter kun filimport. Appen beregner hverken husstandens samlede indkomst, opsparingsrate, formue eller tidspunkt for økonomisk uafhængighed.
