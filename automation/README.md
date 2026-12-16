# Månedlig faktura fra Outlook

[OpenBot-rutinen i HomeCompute](https://github.com/madslundt/HomeCompute/tree/master/deploy/openbot/routines#monthly-bank-norwegian-invoice) styrer tidsplan, søgning og genforsøg. [Hjælpeprogrammet](https://github.com/madslundt/HomeCompute/blob/master/deploy/openbot/routines/fjord.py) kører i OpenBot og sender PDF-filen gennem MCP-gatewayen. Aktivér [MCP-import i Fjord](../docs/deployment.md) og giv kun de relevante klienter importrettigheder i gatewayen.

Rutinen tjekker kl. 18 dansk tid den 16. til og med den 20. hver måned. Ved første forsøg søger den med den aktive Outlook-session efter denne måneds mail fra `creditinvoice@banknorwegian.dk`. Emnet “Faktura for Bank Norwegian-kortet” er et fingerpeg. Agenten kontrollerer afsender og dato og henter den vedhæftede faktura.

Hjælpeprogrammet kalder `preview_statement`, kontrollerer at perioden slutter i indeværende måned, og kalder derefter `import_statement`. Ved succes eller bekræftede dubletter sletter det arbejdskopien og gemmer en månedskvittering. Senere kørsler i samme måned stopper før mailtjek. Hvis upload fejler, genbruger næste forsøg den hentede fil. Se agentens chat ved fejl eller udløbet login.

Ved skift fra den tidligere systemd-timer skal I teste hele rutinen og kontrollere månedskvitteringen, før I slår den gamle timer fra med `systemctl --user disable --now fjord-invoice.timer`.
