# pi-simultan

Du kan gi Pi flere oppdrag samtidig, stille spørsmål og justere kursen mens arbeidet pågår. Koordinatoren holder chatten ledig og viser hvem som jobber med hvert mål. Du avgjør hva som skal gjøres.

## Purpose-driven agents

> Give every agent a purpose, not a personality.
>
> Define the outcome, preserve the constraints, and let the agent choose the simplest responsible path.
>
> Use evidence to resolve uncertainty. Use independent judgment to challenge important decisions.
>
> Coordinate around shared goals, not individual activity.
>
> **The work is not successful because the agents finished. It is successful because the user's goal was achieved.**

### Ett mål, ulike oppgaver

Tenk deg at tre nettsteder vedlikeholder hver sin kopi av samme mal. Du vil rette feil ett sted og beholde utseendet på alle tre. Å flytte en fil er en **oppgave**. At én rettelse nå virker på alle tre nettstedene uten lokale tilpasninger, er **målet**. At utseendet skal være uendret, er en **begrensning**. En sammenligning av alle tre før og etter kan vise om løsningen holder.

En rolle beskriver ansvar. En skill gir fagkunnskap til en bestemt oppgave. En Worker som trenger hjelp med testing, blir ikke en ny type agent.

| Ansvar | Spørsmål | Når det trengs |
|---|---|---|
| Koordinator · Align | Løser vi fortsatt det riktige problemet? | Tolker ønsket ditt, fordeler arbeidet og vurderer det samlede resultatet. |
| `scout` · Discover | Hva vet vi egentlig? | Undersøker uten å endre filer. Stopper når du har grunnlag for å velge neste steg. |
| `worker` · Deliver | Hva er det minste som løser hele oppgaven? | Gjennomfører og kontrollerer endringen, også samspillet mellom deler når det trengs. |
| `advisor` · Challenge | Hvordan kan dette fortsatt være feil? | Etterprøver resultatet uavhengig, uten å endre filer. Viser konkrete konsekvenser eller sier at det ikke er grunnlag for innvendinger. |

### Fagstøtte ved behov

Bare Worker får tilbud om [simultan-developer](src/skills/simultan-developer/SKILL.md). Pi viser navn, beskrivelse og filsti. Worker leser veiledningen ved feilretting, endringer i delt oppførsel og regresjonstester. En enkel tekstendring trenger den ikke.

Veiledningen dekker det rolleinstruksen ikke konkretiserer: når regler bør deles, hvordan en feil kan gjenskapes og hva testen må bevise. For eksempel er ikke HTTP 400 nok hvis en avvist endring likevel ble lagret. Veiledningen følger med utvidelsen. Du trenger ingen ekstra installasjon, og bakgrunnsagentene arver ikke hele skill-biblioteket ditt.

### Hva følger med oppdraget?

Koordinatoren beskriver det felles målet (`goalObjective`), grensene (`constraints`) og hvordan resultatet kan kontrolleres (`successCriteria`). Hver agent får sin egen `task`. Du trenger ikke skrive en mal. Du ser målet i `/team` og Go-dialogen. Senere oppgaver på samme mål beholder det opprinnelige grunnlaget.

`done` betyr at kjøringen er avsluttet. Oppsummeringen har en nøytral prikk uten målsjekk. Ved en uavhengig målsjekk viser den Advisors vurdering:

| Merke | Betydning |
|---|---|
| ✓ verified | Alle som kontrollerte målet, meldte at kriteriene var oppfylt og oppga både kontroll og resultat. |
| ✗ unmet | Minst én kontroll fant et konkret avvik. |
| ? unverified | Kontrollen ble avbrutt, feilet eller ga ikke en tydelig konklusjon. |

Merket gjengir vurderingen. Pi kjører ikke kontrollene på nytt for å bekrefte svaret.

### Fem prinsipper

1. **Understand before acting.** Skill det du har observert fra forklaringen du antar. Endre vurderingen når du får bedre belegg.
2. **Question before adding.** Undersøk om behovet allerede er dekket. Blir arbeidet overraskende vanskelig, sjekk antakelsene og hva en eventuell sperre beskytter før du gjør mer.
3. **Change only what matters.** Hver endring skal bidra til det avtalte resultatet. Bevar andres arbeid, kontrakter og sikkerhetsmekanismer.
4. **Optimize the whole.** En enklere mal hjelper lite hvis hvert nettsted må kompensere med mer kode. Følg kostnaden og risikoen videre til brukere og vedlikeholdere.
5. **Verify before claiming.** Kontroller ønsket oppførsel og hva som skjer når noe går galt. Oppgi hva kontrollene viste og hva som fortsatt er usikkert.

### Slik velges arbeidsformen

Bruk så få agenter som oppgaven forsvarlig krever. En ekstra agent skal bidra med kunnskap, kapasitet eller en uavhengig vurdering. Rollene er ikke en fast rekkefølge.

- **Et spørsmål** kan koordinatoren ofte svare på selv. En undersøkelse gir ikke tillatelse til å endre kode.
- **En liten rettelse** kan gå direkte til én Worker. Uavhengige oppgaver kan kjøres parallelt. Arbeid i samme filer skjer i rekkefølge.
- **En større eller risikofylt endring** undersøkes først. Du godkjenner planen i Go-dialogen før redigering. Ved høy risiko skal planen inkludere målrettede tester og uavhengig gjennomgang. Du kan også velge en egen målsjekk i Go-dialogen. Advisor starter etter at gjennomføringen er avsluttet uten feil eller stopp.

Koordinatoren avklarer rutinespørsmål selv. Reelle valg vises i en egen dialog for riktig oppdrag når du ikke skriver. Bruk Tab for å bla i en lang dialog. `/team` viser hvem som svarte. Du kan slå av og på utvidelsen med `/simultan off` og `/simultan on` uten omstart.

Vi vurderer resultatet før vi teller tid, tokens eller verktøykall. Tre vellykkede bygg viser for eksempel ikke at nettstedene ser like ut som før.

## Hurtigveier og kommandoer

| Kommando / snarvei | Effekt |
|---|---|
| `/simultan [on\|off\|status\|clear]` | Slå på/av live, vis status, eller rydd ferdige arbeidere |
| `/simultan log [on\|off]` | Slå av/på full I/O-logging til `~/.pi/agent/simultan-logs/` (default på) |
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
  "logging": true,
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

