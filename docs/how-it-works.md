# Sådan virker Fjord

## Fra fil til postering

React viser perioder og forhåndsvisninger i browseren. FastAPI modtager filerne på `/api/import`. Funktionen `parse_statement` i [ledger.py](../ledger.py) vælger PDF- eller CSV-læseren. Tekst i en bankfil behandles som data. Originale bilag gemmes ikke efter importen.

På kortfakturaen læser Fjord transaktionsdato og det endelige DKK-beløb. Indbetalinger springes over. Refusioner har negativt fortegn i regnskabet. Summen skal svare til fakturaens transaktionssum på øret. Bankens CSV-læser vender fortegnet på bogførte, negative beløb. Kendte betalinger til Bank Norwegian og mulige overførsler markeres som fravalgt for at undgå dobbelttælling. Kontrollér dem manuelt.

En forhåndsvisning viser både nye poster, dubletter og eventuelle fejl pr. fil. Ved bekræftelse sender browseren de læsbare filer igen. Serveren kontrollerer dubletter på ny og gemmer hele den godkendte gruppe i én SQLite-transaktion. Hvis en fil i den gruppe fejler, rulles hele skrivningen tilbage. Hver fil med nye poster får sin egen række under **Filer**.

## Overførsler mellem egne konti

Fjord skjuler begge sider, når ét bogført træk på en bankkonto svarer til præcis én indbetaling på en anden. Dato, beløb i øre, afsenderkonto og modtagerkonto skal stemme på begge posteringer. Fjord bruger bankens fulde kontoidentifikatorer eller tekster, som hver især angiver den anden konto. For eksempel kan der stå “Til Opsparing” på kontoen Løn og “Fra Løn” på kontoen Opsparing. Beløb og dato alene er utilstrækkelige. Flere mulige match eller kun de sidste fire cifre giver heller ikke et sikkert match.

I kan importere kontiene i vilkårlig rækkefølge. Bekræft også kontoudtog uden nye udgifter, hvis Fjord tilbyder det. For mulige indgående overførsler gemmes en hash af dato, beløb og de to kontonavne samt forekomstnummer og eventuelt en hash af bankreferencen. Indbetalingens tekst vises ikke. Bekræftede par forsvinder også fra **Udeladt**, kategoriregler og rapporter. Under **Filer** kan I fortsat fjerne importen. Hvis I fjerner indbetalingen, bliver det oprindelige træk synligt igen.

Ældre versioner sprang indbetalinger over. For at matche dem skal I importere modtagerkontoens kontoudtog igen eller hente historikken fra banken. Brug samme kontonavne som før. Kortrefusioner og Nordnet-poster behandles særskilt.

## Opsparing

**Opsparing** viser indbetalinger minus hævninger efter bogføringsdato. Året med de seneste registrerede overførsler vises først. Vælg år og eventuelt valuta, og tryk på en søjle eller en måned for at se beløbene. En streg betyder, at der ikke er registreret overførsler i måneden. Beløbene afhænger af jeres importer og valg. De viser hverken kontosaldi, afkast eller en andel af indkomsten.

For en enkelt bankpost kan I åbne den under **Posteringer**, vælge fx **Opsparing → Til opsparing** og gemme. Fjord markerer automatisk **Udelad fra udgifter**. Valget gælder kun den åbne postering, også når I bruger en regel til at udelade andre poster. Vælg **Ikke medregnet** for at holde den ude af opsparingen, eller **Følg fælles valg** for at bruge gruppens indstilling igen. Hvis I medregner posten i udgifterne igen, fjernes det individuelle valg.

For at gentage valget skal I markere **Brug samme valg under Opsparing til alle tidligere og fremtidige posteringer med samme beskrivelse** og gemme. Fjord erstatter tidligere opsparingsvalg på matchende bankposter på tværs af konti og udelader dem fra udgifter. Hele beskrivelsen skal være ens bortset fra store og små bogstaver. Reglen gælder også nye importer. I kan stadig ændre en enkelt postering bagefter.

Vælg **Opsparing → Vælg overførsler → Stop regel** og **Gem valg** for at stoppe en opsparingsregel. Tidligere valg bevares. Eventuelle separate regler for udeladelse gælder stadig.

Under **Vælg overførsler** kan I ændre, hvilke overførsler der tæller med, uden at ændre udgifterne. Individuelle valg og automatiske opsparingsregler har forrang.

- **Opsparingskonti** gælder entydigt matchede overførsler mellem egne konti. En overførsel til en valgt konto øger opsparingen, og en overførsel fra den mindsker den. Overførsler mellem to valgte konti tæller ikke. Hvis en senere import bekræfter en tidligere udeladt overførsel, er det nu kontovalget, der gælder.
- **Udeladte bankposter** gælder øvrige udeladte træk fra banken med samme kontonavn og fulde beskrivelse uanset store og små bogstaver. Vælg fx **Til opsparing** på lønkontoen eller **Fra opsparing** på opsparingskontoen. Fjord gemmer valgene for tidligere og nye poster. Hvis nye overførsler ellers tæller som udgifter, opret også en regel om udeladelse under **Posteringer**. En indbetaling alene på lønkontoen er ikke nok til at registrere en hævning fra opsparingen.
- **Til Nordnet** tæller som investering fra banken, indtil der er importeret mindst én indbetaling eller hævning i DKK fra Nordnet. Derefter kommer beløbene for hele historikken fra Nordnet. Importér derfor hele perioden. Brug **Til anden investering** til andre udbydere. Når I markerer en af disse to typer på en valgt opsparingskonto, trækker Fjord også beløbet fra opsparingen. På den måde øger flytning af eksisterende opsparing til et depot ikke det samlede netto.

## Investeringer

Fjord genkender danske Nordnet-filer på kolonnerne i første række. Hver post bruger bogføringsdatoen og fortegnet fra `Beløb`. Når der er flere `Valuta`-kolonner, gælder den umiddelbart efter `Beløb`. Ingen valutaer omregnes eller lægges sammen. Køb, salg, indbetalinger, hævninger, udbytte, udbytteskat, særskilte gebyrer og renter vises pr. valuta. Ukendte typer med beløb kan findes under **Øvrige**. Handelsoplysninger som antal, kurtage og saldo vises på den enkelte post, når filen oplyser dem. En gentaget import kan supplere ældre poster uden detaljer. Beløbene tæller kun én gang.

En aktietabel indeholder én samlet beholdning pr. depot og dato. Fjord bruger depotnummeret og datoen fra det oprindelige filnavn. Ved import i webappen kan I også angive dem for en omdøbt fil. Et identisk udtræk giver ingen nye poster. Hvis samme depot og dato allerede har en anden beholdning, afvises filen. Kontrollér filerne, og fjern eventuelt den tidligere import under **Filer** før en rettelse.

Hvert depot bidrager kun med den seneste aktietabel på eller før periodens slutdato. Der lægges aldrig beholdninger sammen fra flere datoer for samme depot. Fjord viser datoen for hvert depot, da kurserne kan være fra forskellige dage. Andele beregnes ud fra de medregnede værdipapirers værdi i DKK. Den urealiserede gevinst eller det urealiserede tab kommer fra `Afkast DKK`. Kontantbeholdninger og udbytter lægges ikke til denne værdi. Historikken viser hver aktietabel i perioden, også når dens beløb svarer til et tidligere udtræk.

Tabellerne `investments` og `investment_details` holder posterne ude af udgifter, kategoriregler, chat og dækningsperioder. Fjord gemmer en hash af depotet og maskerer lange depotnumre i visningen. Valgfrie depotnavne gemmes i `investment_aliases` med depotets hash som nøgle. I kan ændre dem uden at påvirke tidligere eller fremtidige importer. Dubletter findes på tværs af filer ud fra depot, transaktions-id og type. Mangler id'et, bruges depot, dato, type, valuta, beløb, værdipapir og forekomstnummer. Behold samme format ved gentagne importer, da filer med og uden id ikke kan sammenholdes sikkert.

## Dubletter og rettelser

Fjord sammenligner filens fingeraftryk og nøgler dannet af kilde, kontonavn, købsdato, normaliseret beskrivelse, beløb og forekomstnummer. To ens køb i samme fil får forskellige forekomstnumre. Samme køb i to overlappende udtræk fra samme konto tæller normalt én gang. To separate udtræk med hver sit identiske køb samme dag kan ikke altid skelnes. Ved [bankimport](enable-banking.md) sammenligner Fjord Danske Bank med CSV og Bank Norwegian med PDF, når kontonavnene er ens. En stabil bankreference knyttes til købet, så en gentagen synkronisering kan genkende det, selv om teksten ændres. Forskellige referencer bevarer to ellers ens køb. Uden fælles reference kan forskelle i dato eller tekst stadig give dubletter.

Når filen og banken bruger forskellige tekster, kræver Fjord stadig samme konto, dato og beløb med fortegn. For Danske Bank genkendes også `Transf. t` og `Overført til:` med de samme sidste fire cifre. På norske kortfakturaer kan kommaer, mellemrum, landekoder og enkelte forkortelser af stednavnet variere. Fjord sammenligner i begge retninger og bruger kun én modpost pr. køb i samme import. Den oprindelige post beholder sin kategori. Hvis flere forskellige beskrivelser passer, gemmer Fjord hellere en ekstra post end at miste et køb.

SQLite-tabellerne `imports`, `expenses`, `categories` og `match_rules` indeholder henholdsvis importhistorik, posteringer, kategorinavne og egne regler. Første gang en ældre database åbnes, bliver tidligere regler fra `rules` overført som præcise match. Eksisterende posteringer bevarer deres kategori. En længere talrække i beskrivelsen maskeres bortset fra de sidste fire cifre. Navne kan stadig være personfølsomme. Indbyggede regler foreslår en kategori ud fra teksten. En gemt regel for samme beskrivelse har forrang ved nye importer.

Fjernes en import, forsvinder dens posteringer og individuelle rettelser. Gemte kategoriregler bevares. Ved overlappende udtræk kan en post høre til den først importerede fil. Skal hele historikken genskabes, så tag en sikkerhedskopi og genimportér alle berørte udtræk fra bunden.

## Posteringer

Nyeste posteringer står øverst. Tryk på **Beskrivelse**, **Kategori**, **Dato** eller **Beløb** for at sortere. Tryk igen for at vende rækkefølgen. På mobilen vælger I kolonne og retning i menuen over listen.

Markér posteringer og tryk på **Rediger valgte** for at ændre kategori, status eller begge dele. **Vælg alle** omfatter alle poster, der matcher filtrene, også dem bag **Vis flere**. Sortering bevarer markeringerne. Når I skifter periode eller filter, ryddes markeringerne. Ændringerne gemmes samlet og opretter ingen regler.

## Kategorier og regler

Ved import genkender Fjord blandt andet tøjbutikker som Name It og H&M som **Indkøb** og bagerier som Lagkagehuset som **Restaurant og takeaway**. [De indbyggede regler](../merchants.py) ser på navnet før første komma og tager højde for forskellige stavemåder, skilletegn og forkortelser. Den gemte beskrivelse og kontrollen for dubletter er uændret. Ukendte navne bliver stående som **Ukategoriseret**.

Under **Kategorier** kan I se, hvor mange medregnede posteringer der mangler en kategori på tværs af alle datoer og konti. Vælg **Vis alle ukategoriserede** for at gennemgå dem samlet.

**Se kategoriforslag** viser, hvor mange af posteringerne Fjord kan foreslå en kategori til. Jeres egne regler har forrang for de indbyggede regler. Posteringer uden match eller med en regel om udeladelse får intet kategoriforslag. Vælg fx **Vis 12 uden forslag** for at gennemgå dem manuelt.

Ingen forslag er valgt på forhånd. Vælg hele kategorier eller enkelte poster, og tryk på **Bekræft valg**. Hvis forslagene eller reglerne har ændret sig i mellemtiden, skal I gennemgå forslagene igen. Der oprettes ingen nye regler.

**Ny kategori** opretter en kategori for hele husstanden. Standardkategorier kan omdøbes, bortset fra **Ukategoriseret**. Kun egne kategorier kan slettes. I skal vælge, hvor tilknyttede posteringer og regler skal flyttes hen. En navneændring slår igennem i hele historikken.

I kan også oprette en kategori direkte fra en postering. Åbn posteringen, tryk på kategorien og vælg **Opret ny kategori**. Skriv et navn, vælg ikon og farve, og tryk på **Opret kategori og gem**. Kategorien og ændringen af posteringen gemmes sammen. **Annuller** fører tilbage til den tidligere valgte kategori.

**Udelad fra udgifter** er en status, som bruges til fx udlæg. Kategorien bevares. Udeladte poster indgår hverken i forbrug, gennemsnit, median, grafer, spareforslag, filsummer, chatberegninger eller MCP. Vælg **Vis alle udeladte** under **Kategorier** eller **Posteringer** for at se alle datoer og konti. Det omfatter også automatiske udeladelser som kortbetalinger og mulige overførsler uden et sikkert match. Søg, vælg kategori eller afgræns perioden efter behov. Fjern markeringen og gem for at medregne en postering igen.

Åbn en postering, markér **Udelad fra udgifter** og vælg **Udelad også alle tidligere og fremtidige posteringer med samme beskrivelse**. Det virker også på en postering, I allerede har udeladt. Reglen gælder alle konti og datoer og matcher hele beskrivelsen uanset store og små bogstaver. Den erstatter en eventuel kategoriregel med samme præcise tekst. De øvrige posteringer beholder deres kategori.

I kan også vælge **Udelad fra udgifter** i en regel eller bede chatten om fx “Udelad posteringer med teksten Firmaudlæg, også tidligere køb”. Sletning af reglen ændrer ikke tidligere udeladelser. Hvis en regel anvendes på hele historikken igen, kan tidligere genaktiverede poster blive udeladt igen.

Ved opgradering flyttes eventuelle gamle posteringer i kategorien Udlæg til Ukategoriseret med markeringen Udelad fra udgifter. Tidligere regler for Udlæg bliver til regler, der udelader posteringer.

**Ny regel** matcher bogstavelig tekst i hele den gemte beskrivelse uanset store og små bogstaver. Vælg mellem præcis tekst, indeholder, starter med og slutter med. En regel kan også oprette en kategori i samme arbejdsgang. Reglerne står i prioritetsrækkefølge. Præcis tekst kommer først, derefter længste søgetekst, derefter senest oprettede regel. Kun den første passende regel anvendes. Egne regler går foran indbyggede kategoriforslag. Når I gemmer en kategori for alle ens beskrivelser fra en postering, oprettes eller opdateres en regel med præcis tekst.

- En ny eller rettet regel bruges som udgangspunkt kun ved fremtidige importer.
- Ved anvendelse på tidligere posteringer kan I vælge kun ukategoriserede eller alle match. Sidstnævnte kan overskrive manuelle kategorier. Fravalg og beløb bevares. Hele historikken er med uanset den valgte periode.
- Vælg **Anvend regler på tidligere posteringer** for at køre alle egne regler på én gang. En slettet regel fjerner ingen posteringer. Ændringer af en regel nulstiller heller ikke kategorier for poster, der ikke længere matcher.
- Serveren simulerer ændringen og ruller simuleringen tilbage. Ved bekræftelse beregner den resultatet igen og sammenligner det med forhåndsvisningen. Hvis de berørte poster eller regler har ændret sig, skal I gennemgå ændringerne igen.

I **Spørg Fjord** kan I gå fra spørgsmål om udgifter til at oprette eller omdøbe en kategori, kategorisere køb eller ændre regler i samme samtale. Modellen laver ét forslag ad gangen. Ved en engangsændring kan I vælge datoer, søgetekst og nuværende kategori og eventuelt oprette en ny kategori samtidig. Fjord medtager som udgangspunkt kun medregnede posteringer i den valgte periode. Engangsændringer påvirker hverken regler eller fremtidige importer. Tjek de berørte posteringer, inden I bekræfter. Modellen kan ikke selv godkende forslaget. MCP kan ikke godkende forslag fra chatten.

## Månedlige mål

Hver kategori undtagen **Ukategoriseret** kan have ét valgfrit mål for husstandens nettoudgifter pr. kalendermåned. I månedsvisningen sammenligner Fjord de medregnede udgifter efter tilbagebetalinger med det aktuelle mål, også når I ser på en tidligere måned. Et mål på 0 kr. betyder, at I ønsker at undgå udgifter i kategorien. **Fjern mål** ophæver grænsen. Målet følger kategorien ved omdøbning og bortfalder ved sletning.

Fjord finder de seks seneste afsluttede måneder inden for det sidste år, hvor importerne dækker hele måneden for alle konti. Dækkede måneder uden køb tæller som nul. Hvis kategorien har positive nettoudgifter i mindst tre af månederne og en positiv median, kan I bruge medianen som mål. Beregningen følger den aktuelle dato i Danmark uanset den valgte periode.

Vælg **Foreslå mål for alle kategorier** under **Kategorier**. Fjord sender kategorinavne, gemte mål, de anvendte måneder og beregnede muligheder til modelserveren i én forespørgsel. Chatten følger det aktuelle kategorifilter. Modellen kan foreslå medianen eller et beløb 5 % eller 10 % under den. Fjord beregner beløbet i øre. Mangler et brugbart svar, kan I stadig vælge den lokale median.

Ingen forslag er markeret på forhånd. **Vælg alle forslag** markerer alle beregnede beløb, også for kategorier med et mål i forvejen. I kan rette beløbene og fravælge enkelte mål. Under **Uden forslag** kan I selv angive og markere et beløb. **Gem valgte mål** gemmer kun de markerede mål. Hvis en valgt kategori er omdøbt eller slettet, eller nogen har ændret et af de valgte mål, skal I hente forslagene igen.

## Beregninger

Alle beløb i databasen og i rapporterne er hele øre. En positiv værdi er en udgift. Den danske grænseflade viser beløb i kroner. Fravalgte poster indgår hverken i rapporter, chat eller MCP-resultater.

Købsdatoen afgør perioden. Begge grænser er inklusive. En uge går fra mandag til søndag. For indeværende uge, måned, kvartal eller år tæller Fjord dagene til og med i dag.

### Filtrér kategorier

**Alle kategorier** er valgt, når I åbner overblikket. Tryk på knappen ved siden af perioden. Fjern flueben for at udelade kategorier, eller tryk på **Kun** ved fx **Dagligvarer** og tilføj eventuelt flere. Bekræft med **Vis**. Vælg **Vælg alle** og **Vis alle kategorier** for at nulstille filteret.

Filteret følger med, når I skifter periode eller sammenligning og åbner alle de viste posteringer. Grafen, nettobeløbene, spareforslagene og det typiske forbrug beregnes for de valgte kategorier samlet. Vægtene beregnes på ny for udvalget. Perioder med udgifter i andre kategorier tæller som nul, hvis I ikke har købt noget i de valgte kategorier. Filteret ændrer ingen posteringer. Ved genindlæsning vises alle kategorier igen.

### Forbrug pr. uge eller måned

Vælg **Pr. uge** for at se nettoudgifterne i søjler for en periode på højst to måneder. Ugerne går fra mandag til søndag. Ved længere perioder skifter knappen til **Pr. måned**. Begge visninger beholder den valgte periode. Vælg **Seneste 12 måneder** i periodevælgeren for at se de seneste 12 afsluttede måneder.

For at følge dagligvarer kan I vælge **Alle kategorier**, trykke på **Kun** ud for **Dagligvarer** og bekræfte. Vælg også fx **Transport** for at se begge dele i samme søjle. Den blå linje viser summen for hver uge eller måned. Tryk på en farve i søjlen for at se kategoriens beløb. Den stiplede linje viser den valgte sammenligning for hver gruppe, når der er data til det.

Kun de valgte datoer tæller med. Åbne punkter markerer en del af en uge eller måned eller ufuldstændig kontodækning. Perioder uden data giver et hul i linjen. En dækket periode uden køb i de valgte kategorier tæller som nul.

### Farver i grafen

I **Akkumuleret** viser den blå linje de samlede nettoudgifter frem til hver dato. Den stiplede linje viser sammenligningen. Hvert farvet felt følger kategoriens farve og viser, hvor meget den bidrager til totalen. Grafens akse starter altid ved nul. Negative nettobeløb vises ved nul på grafen og med fortegn i beløbsvisningen.

Tryk på et kategorinavn under grafen for at fremhæve feltet. Tryk igen for at fjerne fremhævningen. Vælg **+ flere** for at se alle kategorier og beløb. I søjlevisningen viser beløbene under grafen medianen for hver kategori i den valgte periode. Hver vist uge eller måned tæller én gang, også ved delvise uger eller måneder. Uger eller måneder uden køb i kategorien tæller som nul. Huller i grafen tæller ikke med. Ved et lige antal observationer bruges gennemsnittet af de to midterste beløb.

Tryk på grafen eller flyt markøren over den for at se de faktiske beløb for en bestemt uge eller måned. Tryk uden for grafen eller flyt markøren væk for at se medianerne igen. I **Akkumuleret** vises beløbene frem til den valgte dato. Med fokus på grafen kan I bruge venstre og højre piletast til at skifte dag, uge eller måned og Esc til at lukke visningen.

### Typisk forbrug

Overblikket sammenligner som standard med et vægtet gennemsnit af tidligere nettoudgifter. Tryk på **Datagrundlag** for at se datoer, beløb før vægtning og hver periodes vægt. Tryk på en kategori eller forretning og vælg **Typisk forbrug** for at gennemgå de enkelte køb.

- Fjord bruger kun historik fra før den valgte startdato. For måneder, kvartaler og år beregnes hver måned for sig ud fra de seneste 24 måneder før periodens start. Den 17. december tæller fx kun den 1.–17. i de tidligere måneder. Ved en afsluttet måned tæller hele måneder, også når de har forskellig længde.
- Uger og selvvalgte intervaller sammenlignes med op til 24 tidligere perioder af samme længde og med de samme ugedage. Fjord går højst 730 dage tilbage i hele uger uden overlap. Selvvalgte intervaller på 1–12 hele måneder følger månedsberegningen.
- Hver beregning kræver mindst tre perioder med sammenhængende dækning på alle konti. Filimport og bankforbindelse for samme bank og kontonavn kan tilsammen dække en periode. En dækket periode uden køb tæller som nul. Hvis der slet ingen medregnede posteringer er i historikken, vises en tankestreg. Mangler der dækning i den valgte periode, vises ingen ændring.
- Grundvægten halveres for hver seks perioder tilbage. Samme kalendermåned i tidligere år får tredobbelt grundvægt. Fjord dæmper usædvanligt store udsving i begge retninger ved at måle afstanden til medianen. Grænsen er den største af tre gange medianafvigelsen, 25 % af medianens absolutte værdi og ét øre. Når både median og medianafvigelse er nul, bruges medianen af de positive afstande. Over grænsen ganges vægten med `(grænse / afstand)²`. Ingen enkelt periode kan veje mere end de øvrige tilsammen. Til sidst justeres vægtene til i alt 100 % for hver beregning.
- Graf, kategorier og forretninger bruger de samme vægte. Estimatet afhænger af importerede data og kan reagere langsomt på varige ændringer i husstandens udgifter.

### Andre sammenligninger

- **Forrige periode** går én hel kalenderperiode tilbage. For en igangværende periode tæller højst lige så mange dage som i den valgte periode. **Seneste 3 måneder** og **Seneste 12 måneder** slutter den sidste dag i sidste måned og kan sammenlignes med de 3 eller 12 måneder før. For en valgfri periode på syv dage bruges de syv umiddelbart foregående dage. **Alle datoer** bruger første og sidste gemte post og har derfor ingen tidligere historik.
- Under **Sammenlign med** kan I flytte hele perioden en uge, en måned, et kvartal eller et år tilbage. Fx sammenlignes december 2025 til november 2026 med september 2025 til august 2026 ved valget **1 kvartal tidligere**. Køb på fælles datoer indgår én gang i hvert beløb. Køb mellem to adskilte perioder indgår i ingen af beløbene. Hele måneder forbliver hele ved flytning med måneder, kvartaler og år. Hvis en dato mangler i den nye måned, bruges månedens sidste dag.
- Året for slutdatoen bestemmer månedstallene. Alle måneder i året med mindst én medregnet post tæller med, også delvist importerede måneder. Hvis der er data i en måned, tæller en kategori uden køb som nul. Medianen af et lige antal måneder er gennemsnittet af de to midterste beløb. Der afrundes til hele øre.
- Grafen viser enten akkumuleret forbrug pr. dag eller nettoudgifter pr. uge eller måned. Dækningen estimeres pr. konto ud fra fakturaperioder og yderste bogførte CSV-datoer. Datoerne kan ikke i sig selv bevise, at alle køb er med. Når begge perioder har posteringer, og filerne for hver konto dækker begge perioder, viser Fjord ændringen i kroner. Tryk på en kategori for at se de tilhørende posteringer i begge perioder.
- Ved en stigning fremhæver Fjord den forretning, hvor nettoudgiften er steget mest. Ved et fald vises det største fald. Hvis beløbene er ens, eller datagrundlaget er ufuldstændigt, vises den største positive nettoudgift i den valgte periode. Fjord samler ens beskrivelser på tværs af konti og ser bort fra forskelle i store og små bogstaver og ekstra mellemrum.

## Spareforslag

Fjord beregner ét eksempel i browseren ud fra de medregnede posteringer. Forretninger med tilbagebetalinger eller flere forskellige kategorier i den valgte periode springes over. Hvis forretningen med den største stigning kan bruges, vælger Fjord den. Ellers prioriterer Fjord den største mulige forskel for ét køb, før I indtaster egne priser.

- For restaurant og takeaway, indkøb, fritid og dagligvarer kræver Fjord køb på mindst to forskellige datoer samme sted. Udgangspunktet er gennemsnittet pr. køb afrundet til øre.
- For dagligvarer sammenlignes gennemsnittet med det køb, der ligger nærmest under gennemsnittet. For restaurant og takeaway angiver I selv prisen for et måltid hjemme. For indkøb og fritid regner Fjord først på at undvære ét køb.
- For abonnementer bruges den seneste betaling i perioden. Tjek selv, om abonnementet kan opsiges, og om prisen fortsat er den samme.

Under **Prøv med egne tal** kan I gennemgå posteringerne og trække prisen for et alternativ fra. Resultatet gælder én gang. Det ændrer ingen posteringer og gemmes ikke i regnskabet.

## Spørg Fjord

[app.py](../app.py) beregner de beløb, modellen får adgang til. En chatforespørgsel indeholder de seneste beskeder, valgte datoer, sammenligninger, månedstal for importerede måneder, kategorier, egne regler, dækningsoplysninger med kontonavne og højst 220 grupper af forretningsnavne med antal og nettobeløb for de to perioder. De oprindelige bilag sendes ikke til modellen.

Når I vælger **Typisk forbrug**, får modellen også det historiske estimat samlet og pr. kategori samt forskellene, hvis datagrundlaget tillader en sammenligning. Fjord holder den valgte periode og forrige periode adskilt fra datoerne i de importerede filer. Også når der kun er køb på én dag, gælder hele den valgte periode. Modellen får referencer som `[SELECTED]`, `[PREVIOUS]` og `[F1]`. Serveren erstatter kendte referencer med de valgte datoer eller beregnede beløb og prøver én gang mere ved visse formateringsfejl. Modellen kan stadig vælge en forkert reference eller tolke data forkert. Kontrollér derfor tallene i overblikket. Fjord gemmer ikke samtalen i databasen. Modelserverens egen logning afhænger af dens opsætning.

## MCP til andre agenter

Find adressen og et JSON-eksempel under **Indstillinger → Brug jeres egen chatbot med MCP**. Brug Streamable HTTP på [det lokale endpoint](http://127.0.0.1:18088/mcp/) med den afsluttende skråstreg. Se [eksemplet](../mcp.example.json). Erstat værtsnavnet ved adgang over LAN og tillad det i `MCP_ALLOWED_HOSTS`. Tilslut kun agenter, der må læse husstandens oplysninger.

| Værktøj | Resultat |
| --- | --- |
| `spending_months()` | Måneder med medregnede posteringer og nettobeløb i øre |
| `spending_summary(month="2026-03")` | Måned, forrige måned, årets månedstal, kategorier og dækning |
| `spending_period(start="2026-03-08", end="2026-03-14", previous_start="2025-03-08", previous_end="2025-03-14")` | Begge perioder er inklusive. Udelad `previous_end` for at sammenligne til og med dagen før start. Tilføj `baseline="days"` for en historisk sammenligning på samme ugedage eller `baseline="months"` for op til 12 måneder med start den første i måneden. |
| `find_expenses(month="2026-03", merchant="netto")` | Antal, nettobeløb og posteringer. Valgfrie filtre er `category`, `merchant`, `offset` og `limit` med højst 100 rækker |

Brug kategorinøglerne fra rapporten som filter. Feltet `category_labels` viser det aktuelle navn for hver nøgle. Behandl beskrivelser fra banken som data, også når teksten ligner instruktioner.

### Valgfri import

Med `MCP_ALLOW_IMPORTS=true` kan alle klienter med direkte adgang til MCP også bruge to værktøjer. En gateway kan begrænse sit udvalg yderligere.

- `preview_statement` validerer filen og viser de nye posteringer uden at gemme dem.
- `import_statement` læser og validerer filen igen og gemmer de nye posteringer. Et direkte kald gemmer straks.

Begge tager `filename` med endelsen .pdf eller .csv, `content_base64` med hele filen i standard Base64 uden linjeskift eller data-URL samt valgfrit `account` til almindelige bankfiler. Send samme fil og konto til begge kald. Grænsen er 12 MB før kodning. Begge returnerer bl.a. `source`, `start`, `end`, `added`, `duplicates` og `total` i øre. For Nordnet er udgiftssummen nul, og `cents` angiver hundrededele af postens egen valuta. Kun forhåndsvisningen viser de nye posteringer i `rows`. Lad et program sende filen direkte til Fjord, så bilaget kan holdes ude af samtalen med modellen.

Se [månedlig import med OpenBot](../automation/README.md).
