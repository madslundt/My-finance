# Månedlig faktura fra Outlook

På OpenBots Docker-vært starter en systemd-brugertimer kl. 18 dansk tid den 16. til og med den 20. i hver måned. Første gang Fjord bekræfter en import eller genkender alle posteringer som dubletter, gemmer jobbet en tom `~/.local/state/fjord/ÅÅÅÅ-MM.done`. Resten af måneden afslutter jobbet før kontakt til OpenBot eller Fjord. Hvis et forsøg mislykkes, prøver jobbet igen næste dag frem til den 20.

OpenBot bruger sin browser til at lede i Outlook efter denne måneds mail fra `creditinvoice@banknorwegian.dk`. Emnet “Faktura for Bank Norwegian-kortet” er et fingerpeg. Afsender, dato og vedhæftet PDF skal passe. Agenten står for mailkontrollen. Jobbet sender filen fra agentens arbejdsmappe direkte til Fjords MCP og fjerner arbejdskopien efter overførslen til værtsprocessen. Fjord kontrollerer format og beløb, og jobbet tjekker, at fakturaperioden slutter i den aktuelle måned inden import. Det kontrollerer ikke mailens ægthed kryptografisk.

## Installation på Docker-værten

Brug en betroet Linux-bruger med adgang til Docker, Python 3.11 eller nyere og en vedvarende systemd-brugersession. OpenBot skal have Python 3, Local scripts slået til på den valgte agent og en aktiv Outlook-session i agentens browser. Browserens login kan udløbe. Tjek, at agentens model og værktøjer må behandle oplysninger fra postkassen.

Aktivér [MCP-import i Fjord](../docs/deployment.md). Værten skal kunne nå Fjord direkte på et betroet netværk. Agentens container behøver ingen direkte netværksadgang til Fjord. Brug den direkte adresse med den afsluttende skråstreg. Kør fra projektmappen.

```sh
umask 077
mkdir -p ~/.config/fjord ~/.config/systemd/user ~/.local/lib/fjord
install -m 600 automation/*.py ~/.local/lib/fjord/
install -m 600 automation/fjord-invoice.* ~/.config/systemd/user/
```

Opret privat `~/.config/fjord/invoice.env` med egne værdier.

```ini
OPENBOT_CONTAINER=openbot
OPENBOT_AGENT=agent-REPLACE
FJORD_MCP_URL=http://fjord.lan:18088/mcp/
```

```sh
systemctl --user daemon-reload
systemctl --user enable --now fjord-invoice.timer
systemctl --user list-timers fjord-invoice.timer
journalctl --user -u fjord-invoice.service -n 10
```

Tjek journalen ved manglende import. En tom søgning den 20. registreres som en fejl. Der sendes ingen særskilt alarm. For at standse fremtidige forsøg bruges `systemctl --user disable --now fjord-invoice.timer`. Deaktivér også `MCP_ALLOW_IMPORTS` og genstart Fjord, hvis ingen andre skal importere via MCP.
