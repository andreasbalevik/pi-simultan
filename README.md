# pi-simultan

Lettvekts subagent-extension for Pi med tre roller (`scout`, `worker`, `advisor`), live koordinator i chatten, bar over input, og egen dialog for spørsmål og Go-beslutninger.

## Slik fungerer det

- **Chatten er din assistent (`direktør → assistent → arbeidere`):** Tenk høyt, tydeliggjør hva du vil, eller send inn nye oppgaver uten at chatten låser seg. Assistenten delegerer tungt arbeid asynkront, tar seg av småspørsmål og sjekker inn ved faresignaler (mange steg, lang kjøretid eller skriving utenfor prosjektet) så arbeidere ikke sporer av.
- **Dynamisk etter omfang:**
  - Små, tydelige oppgaver → rett til `worker` uten ekstra seremoni.
  - Større eller uklare mål → `scout`/`advisor` i **Utforsk** først → **Go-dialog** til deg før kode endres → parallelle `worker`-e → valgfri `advisor`-målsjekk → kompakt avslutnings-summary.
- **Egen dialog kun for ekte valg (avbryter ikke mens du skriver):** Arbeiderspørsmål går innom assistenten først; assistenten kan svare på avklarte detaljer, mens reelle produkt-/arkitekturvalg og Go-beslutninger popper opp automatisk bare når input-feltet er tomt (ellers venter de på `Ctrl+Q` / `/q`).
- **Live av/på uten omstart:** `/simultan off` gjenoppretter vanlige Pi-verktøy umiddelbart; `/simultan on` (eller `/simultan`) skrur den på igjen.

## Fem arbeidsmåter, ikke fem ekstra agenter

| Hvem | Når | Hva rollen gjør |
|---|---|---|
| Assistenten som tolk (Grice) | Når du beskriver målet | Tolker hensikten i lys av samtalen og respekterer grensene du har satt. |
| `scout` som detektiv (Occam og Hanlon) | Ved feil og ukjente forhold | Sjekker enkle forklaringer og ser etter det som kan motbevise dem. |
| `worker` som arkitekt (førsteprinsipper og Pareto) | Ved gjennomføring | Velger den minste løsningen som dekker hele behovet uten å kutte sikkerhet eller tester. |
| `advisor` som skeptiker (Hitchens og Sagan) | Ved usikre påstander | Sjekker grunnlaget uavhengig. Uvanlige påstander krever sterkere belegg. |
| `advisor` som risikovurderer (inversjon, følgevirkninger og kart mot terreng) | Ved vesentlig risiko | Følger en mulig feil videre til brukere og data og sammenligner forventning med faktisk atferd. |

Små oppdrag trenger ikke alle rollene. Velger du målsjekk i Go-dialogen, får en egen `advisor` oppgaven etter at gjennomføringen er ferdig uten feil eller stopp. Du får resultatene samlet.

I lange dialoger blar du i bakgrunnen med Tab. Valgene står i ro. `/team` viser hvem som svarte på hvert spørsmål.

## Hurtigveier og kommandoer

| Kommando / snarvei | Effekt |
|---|---|
| `/simultan [on\|off\|status\|clear]` | Slå på/av live, vis status, eller rydd ferdige arbeidere |
| `/simultan log [on\|off]` | Slå av/på full I/O-logging til `~/.pi/agent/simultan-logs/` (default av) |
| `/simultan note <tekst>` | Lagre et raskt friksjonsnotat i aktiv logg |
| `Ctrl+Q` eller `/q` | Åpne neste ventende spørsmål eller Go-beslutning |
| `/stop [id\|all]` | Stopp én arbeider eller alle |
| `/team` | Vis oversikt over aktive mål, arbeidere og beslutninger |
| `#2 <beskjed>` | Styr arbeider #2 direkte på 0 ms |
| `scout: <oppgave>` / `worker: <oppgave>` / `advisor: <oppgave>` | Start en arbeider direkte i bakgrunnen |

## Valgfri konfigurasjon (`~/.pi/agent/simultan.json` eller `.pi/simultan.json`)

Standard er å arve aktiv modell i Pi med ulik reasoning (`scout: low`, `worker: medium`, `advisor: high`). Du kan overstyre modell og reasoning per rolle ved behov:

```json
{
  "enabledByDefault": true,
  "logging": false,
  "evaluatorModel": "azure-digdir/azure:DeepSeek-V4.1-Flash",
  "roles": {
    "scout": { "reasoning": "low" },
    "worker": { "reasoning": "medium" },
    "advisor": { "reasoning": "high" }
  }
}
```

## Installasjon og nye versjoner

Installer fra GitHub:

```bash
pi install git:github.com/andreasbalevik/pi-simultan
```

Oppgrader i Pi:

```bash
pi update --extensions
```

Slipp en ny versjon:

```bash
npm version patch --no-git-tag-version   # eller minor / major
# Legg til ny seksjon `## [x.y.z] - YYYY-MM-DD` øverst i CHANGELOG.md
git add package.json CHANGELOG.md
git commit -m "Release v$(node -p 'require(\"./package.json\").version')"
git tag -m "Release v$(node -p 'require(\"./package.json\").version')" "v$(node -p 'require(\"./package.json\").version')"
git push && git push --tags
```

