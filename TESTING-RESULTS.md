# Måleplan og åpne funn

## Neste steg: sammenlign fire versjoner med Pi Simultan Benchmark

**Ingen sammenlignbare resultater ennå.** Vi samler målingene til slutt. Kjør også referanseversjonen på nytt. Resultater fra det gamle oppsettet skal ikke brukes som utgangspunkt.

**Før første kjøring:** Versjon 0.2.0 av [Pi Simultan Benchmark](https://github.com/andreasbalevik/pi-simultan-benchmark) har versjonsvalg, venting på bakgrunnsarbeid og rapportering av teamforbruk. Dette er ikke verifisert i praksis. Ikke bruk installert Trialmark v0.1.0: den måler bare vanlig Pi. Bruk benchmarken ved siden av en pi-simultan-utsjekk med alle fire taggene. Velg de fire taggene nedenfor under `/simultan-benchmark` → **New experiment** → **Versions**. Kontroller at `team.json` og siste overlevering er med før tallene brukes. Første Go-plan per kjøring er forhåndsgodkjent ved bekreftelse; nye beslutninger stopper kjøringen.

| Tagg | Commit | Hva vil vi lære sammenlignet med forrige rad? |
|---|---|---|
| v0.7.1 | `abb8aee` | Ny referanse med samme måleoppsett. |
| v0.8.0 | `0e1593e` | Gir kortere, formålsstyrte instrukser like gode eller bedre leveranser med færre unødvendige avklaringer? |
| v0.9.0 | `ec36f0e` | Bevarer teamet målet og grensene gjennom delegering, Go og kontroll? Oppdager det når delene virker hver for seg, men ikke sammen? |
| v0.10.0 | `a7d0508` | Leser Worker `simultan-developer` når oppgaven trenger den? Fanger den flere feil uten å belaste enkle oppgaver? |

### Slik sammenligner vi

1. Bruk samme versjoner av Pi og benchmarken, scenario, startfiler, modell, tenkenivå og svar på like spørsmål. Start med et rent arbeidsområde per kjøring. Gjenta og varier rekkefølgen.
2. Vurder krav, uønskede sideeffekter og respekt for mandatet først. Registrer også feil, tidsavbrudd og manglende svar. En grønn byggjobb eller `done` er ikke bevis på måloppnåelse.
3. Mål deretter tid til samlet svar, ventetid i chatten, avbrytelser, tokens og kostnad. Ta med hovedsesjon, bakgrunnskoordinator og underagenter uten dobbelttelling. Merk manglende målinger som ukjente.
4. Noter kjørings-ID, tagg, oppsett, resultat og begrensninger her. Sammenlign både naboversjoner og siste versjon mot referansen. Ikke publiser rå øktlogger.

**Supplerende tilfeller hvis hovedscenarioet ikke dekker dem:** En ren undersøkelse skal ikke endre filer. En avvist lagring skal både returnere feil og la data stå urørt. En delt mal skal redusere samlet vedlikehold uten at hvert nettsted må kompensere lokalt. Sammenlign en liten tekstendring med en reell feilretting for å skille tilgjengelig skill fra faktisk bruk.

### Status før sammenligningen

- Filosofien står i [README](README.md#purpose-driven-agents). Rolleinstruksene ble kortere i v0.8.0. Det sier ikke om kvaliteten eller total ressursbruk ble bedre.
- I v0.9.0 avdekket gjennomgangen to fallgruver: Ved fasebytte må eksplisitt mål-ID gå foran lik tittel, og en positiv Advisor-vurdering må angi kontroll og resultat. Merket gjengir agentens vurdering, ikke en ny kjøring av kontrollen.
- Sluttendringene i v0.9.0 og v0.10.0 ble ikke ferdig testet før utgivelse. Skill-valg og effekt er ikke bekreftet i praksis.

## Åpne funn (prioritert)

### 1. Navigering og filtrering mellom parallelle spor *(opprinnelig planlagt for 0.9.0, fortsatt åpent)*
- **Observasjon:** Når flere mål kjører samtidig, blandes leveranser og svar i én lineær chat-strøm (`2026-12-14_090442`, notater 08:28 og 08:35).
- **Foreslått tiltak:** Mulighet til å veksle mellom spor (`Alle | Spor 1 | Spor 2`, f.eks. med Tab eller egen mål-visning) for å se historikk, resultat og ventende handlinger per spor.

### 3. Spørsmål stilt direkte i chat i stedet for dialog
- **Observasjon:** Koordinatoren har ved enkelte tilfeller stilt beslutningsspørsmål i ren chat-tekst i stedet for via dialog (`2026-12-14_090442`, notat 08:30; `2026-12-13_212516`, notat 20:36). Merk: tilsvarende symptom i `2026-12-14_113811` (notater L65, L179, L196) skyldtes en bugg i 0.7.0 der bakgrunnskoordinatoren manglet simultan-verktøy — fikset i 0.7.1.
- **Foreslått tiltak:** Verifiser på nytt etter 0.7.1 før eventuelle instruksjonsendringer.

### 4. Fremdriftsindikasjon på langvarige arbeidere
- **Observasjon:** Når en arbeider bruker lang tid, er det uklart om den nærmer seg ferdig eller står og spinner (`2026-12-14_090442`, notat 08:23).
- **Foreslått tiltak:** Vurdere enkel fremdrifts- eller faseindikator i baren uten å gjeninnføre flimrende aktivitetstekst.

### 5. Stoppede arbeidere i live-baren
- **Observasjon:** Ønske om at manuelt stoppede arbeidere fjernes fra baren umiddelbart i stedet for å bli stående som `■ stopped` (`2026-12-13_230323`, notat 22:39).
- **Foreslått tiltak:** Filtrere ut `status === "stopped"` i `TeamBoard.visibleBarWorkers()`.

### 6. Trege enkeltkall i hovedchatten og bakgrunnskoordinator
- **Observasjon:** Enkelte modellkall i hovedchatten har brukt 52–374 s (`2026-12-14_085914`, `090442`, `105102`), og bakgrunnskoordinatoren brukte 7–99 s per hendelse i `2026-12-14_113811` (99 s-tilfellet gjorde 6 runder med `read`/`grep` for å etterprøve scoutens påstander).
- **Status etter 0.7.0:** Blokkerer ikke lenger brukerinput — alle 9 meldinger i `2026-12-14_113811` fikk første respons innen 1,6–16 s. Overvåk videre etter 0.7.1.

### 7. Arbeider blokkert av innholdsfilter (falsk positiv)
- **Observasjon:** Scout for Goal 4 feilet med 400 `content_filter`/«Jailbreak» (`2026-12-14_113811`, 11:06–11:08) fordi oppgaveteksten listet opp nøkkelord som `password` og `api_key`.
- **Foreslått tiltak:** Formuler sikkerhetssjekker nøytralt («flagg debug- eller WIP-kode»), og vurder tydeligere feilmelding ved `content_filter`.

### 8. Modellen prøver `bash` rett etter `/simultan on` midt i samtale
- **Observasjon:** Når brukeren slo på `/simultan` midt i en samtale etter tidligere `bash`-kall (`2026-12-14_113811`, notat L47), prøvde modellen `bash` én gang til og fikk «Tool bash not found» før den delegerte til scout.
- **Status:** Tilsiktet at `bash`/`edit`/`write` fjernes i simultan-modus (`buildCoordinatorTools`), men gammel samtalehistorikk lurer modellen på første runde etter modusbytte. Lav prioritet.

---

## Uavklarte idéer — ikke nok bevis til å vurdere

Idéer som har kommet opp i økter og diskusjoner, men som ikke er implementert. **Status for alle under:** for lite bevis i praksis til å vurdere om de gir netto gevinst eller bare mer kompleksitet. Vurderes på nytt når vi har relevante observasjoner fra dagens oppsett.

- **Kompakt team-tilstand i hendelsesmeldinger:** Foreslått for å redusere `team_status`-runder etter at `## Live Team State` ble fjernet fra systemprompten i v0.5.0. Uavklart om det fortsatt er merkbart etter 0.7.0.
- **Stramme inn hovedchattens lokale `read`-bruk når arbeidere kjører:** Vurdert etter 16–57 `read`-kall i hovedchatten (`2026-12-13_230323`, `2026-12-14_105102`). Risiko for å gjøre raske 1–2-fils oppslag tregere igjen.
- **Arbeider-konsultasjon med egen oracle utenom assistent/bruker:** Notert i `2026-12-13_221004` (21:41). Mulig overlapp med stille direct-steer check-ins (v0.5.0).
- **Bakoverplanlegging og graf-tre for `goals` (erstatte `/team`):** Diskutert i økt `2026-12-13T19:43:22`. Kan henge sammen med navigering mellom spor, men foreløpig uavklart om graf-tre gir verdi over enkel liste.
- **`/simultan-agent`-skill (egen autonom Pi-instans med simultan):** Diskutert i økt `2026-12-13T19:18:22`. Krever først erfaring med hvor selvgående bakgrunnskoordinatoren i 0.7.0 blir.

---

## Lærdom fra tidligere feil

Bevar disse egenskapene ved videre arbeid. Se [endringsloggen](CHANGELOG.md) for rettelser og versjoner.

- Manglende dialog kan skyldes at bakgrunnskoordinatoren mangler verktøy, ikke dårlige instrukser. Kontroller at Pi faktisk tilbyr de registrerte verktøyene i sesjonen (`src/worker-runner.ts`).
- Ved parallelle oppgaver må en målsjekk vente på hele leveransen. Filendringer fra én Worker må ikke tilskrives alle som delte arbeidsområde (`src/team-board.ts`).
- Hovedchatten eier brukerens meldinger. Bakgrunnskoordinatoren skal ikke tolke historikk som nye oppdrag eller gjenta en dialog som et oppsummeringskort (`src/background-coordinator.ts`).

## Verifisert i live-økt 14.12 (`2026-12-14_113811`, 0.7.0) — holdes som er

### Input-feltet holdes ledig (hovedmålet i 0.7.0)
- **Bevis:** 9 brukermeldinger ble alle besvart innen 1,6–16 s. Ingen kø, ingen venting på bakgrunnsarbeid.
- **Bakgrunnsarbeid utenfor hovedchatten:** 5 `handoff` + 1 `decision` gikk gjennom bakgrunnskoordinatoren (`bg_coordinator_event_start/done`). Null bakgrunnshendelser trigget en tur i hovedsesjonen.
- **Volum:** 72 `coordinator_message` mot 9 brukermeldinger i denne økten, mot 190 mot 16 i `2026-12-14_105102` før 0.7.0.
- **Dialoger:** Beslutningsdialogen ble vist og besvart normalt (10:55:48 → 10:56:07).

---

## Verifisert fungerer (eldre)

- **Bakgrunnshendelser løser ikke lenger kø (0.7.0):** Før 0.7.0 havnet brukermeldinger i kø (opptil 89 s i `2026-12-14_090442`) fordi `handoff`, `question`, `decision`, `go-adjust` og `checkin` kjørte LLM-turer i hovedsesjonen (`triggerTurn: true`). Nå går de til `BackgroundCoordinator` (`src/background-coordinator.ts`) med `summary`-kort og `{ triggerTurn: false, deliverAs: "nextTurn" }` til hovedchatten.

- **Stille bakgrunns-check-ins (v0.5.0):** 51 av 51 check-ins i `2026-12-14_090442` (49) og `2026-12-14_105102` (2) ble håndtert uten å vekke hovedchatten.
