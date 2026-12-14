# Måleplan og åpne funn

## Gjeldende benchmark: opprinnelig opplegg gjenopprettet

Benchmarken er tilbakeført til opplegget før tilpasningen til v0.7.1, med `815de6a` som utgangspunkt. Versjons-, rolle- og oppgavesammenligningene er gjenopprettet; Plain Pi er fortsatt bare en tids-/tokenreferanse. CSV-rettingen og innlasting etter `/reload` er beholdt. Ingen Simultan-implementasjon er endret.

- **Lite bruker igjen scenario 0.1.0:** lokalt oppslag, tre parallelle agenter og målrettet stopp av Worker med tittelen Roadmap. Ti kontroller for Simultan, sju for Plain Pi. Full er uendret. Én repetisjon er standard; velg flere ved stabilitetstesting.
- **v0.7.1 er valgfri:** Den kan fortsatt velges, men benchmarken tilpasses ikke dens strategi. Manglende Roadmap-mål betyr at den foreskrevne stoppsituasjonen ikke ble testet, ikke at en stoppordre ble ignorert.
- **Gamle bevis beholdes:** Resultatene fra Lite 0.2.0 under er historiske og skal ikke blandes med det gjenopprettede scenarioet. Ingen kjøringer, logger eller scorer er slettet.
- **Neste test:** Oppdater installerte utvidelser med `pi update --extensions`, eller bruk `/reload` ved utviklingsinnlasting. Velg ønskede versjoner og samme modell, tenkenivå og grenser gjennom hele eksperimentet. Sammenlign levering før ressursbruk. Ingen ny modellkjøring er startet som del av tilbakeføringen.

**Verifisert ved tilbakeføring:** 35/35 benchmarktester består. En simulert Lite-kjøring bekrefter én standardrepetisjon, ti kontroller, rangert oversikt og lagret full rapport. CSV-regresjonstesten feilet på den gamle kontrollen og består med den beholdte rettingen; ugyldige og manglende fakturarader avvises fortsatt. Ulike scenarioversjoner kan ikke dele rangering eller Plain Pi-referanse. Dette er automatiserte kontroller uten modellkall, ikke en ny måleserie. Aktiv Pi-sesjon er ikke lastet på nytt; uavhengig kodegjennomgang gjenstår.

## Historisk resultat: Lite 0.2.0 · 14.12.2026

**v0.7.1 er eneste kvalifiserende Simultan-versjon i denne serien.** Den bestod alle sju leveransekontrollene i alle fem forsøk og hadde lavest observert median for samlet tid og tokens. Det er ikke bevis for at den er best på andre oppgaver eller modeller.

**Oppfølgingsspor fra denne historiske serien:** Undersøk de manglende leveransene og avslutningene før vi endrer Simultan. v0.7.1 var referansen i denne serien; den er ikke pålagt som referanse i nye eksperimenter. Ingen hybrid eller ny versjon er dokumentert som bedre.

### Oppsett og sammenligningsgrunnlag

- [Pi Simultan Benchmark](https://github.com/andreasbalevik/pi-simultan-benchmark), scenario News agency · Lite **0.2.0**, Pi **1.10.0**.
- Modell **github-copilot/gpt-6-luna**, tenkenivå **max**, fem runder med Plain Pi og fire versjoner. Rekkefølgen roterte, slik at hvert oppsett fikk hver posisjon én gang.
- Rent arbeidsområde per forsøk, fem minutters kjøregrense og separat evalueringsgrense. Samlet bruk inkluderer hovedsesjon, bakgrunnskoordinator og underagenter.
- **25 forsøk lagret; 22 fullført.** Avbrutte forsøk står i nevneren for beståtte leveranser, men ikke i tids-/tokenmedianene. Medianene inkluderer den fullførte kjøringen med feilet levering.
- Sju leveransekontroller er skilt fra valg av roller, parallellitet og stopp. En utsendt stoppordre uten bekreftet stans diskvalifiserer versjonen; ingen utsendt ordre betyr at stopp ikke ble testet.

| Tagg | Commit | Endring som undersøkes |
|---|---|---|
| v0.7.1 | `abb8aee` | Referanse med samme måleoppsett. |
| v0.8.0 | `0e1593e` | Kortere, formålsstyrte instrukser. |
| v0.9.0 | `ec36f0e` | Mål og grenser gjennom delegering, Go og kontroll. |
| v0.10.0 | `a7d0508` | Worker får tilgang til simultan-developer. |

### Samlet resultat

| Måling | v0.7.1 | v0.8.0 | v0.9.0 | v0.10.0 |
|---|---:|---:|---:|---:|
| Evaluerte forsøk | 5/5 | 5/5 | 4/5 | 3/5 |
| Leveranser bestått | **5/5** | 4/5 | 4/5 | 3/5 |
| Median tid | **38,45 s** | 50,65 s | 64,48 s | 45,79 s |
| Median tokens | **79 484** | 96 118 | 113 913,5 | 98 356 |
| Bakgrunnskoordinator · median tokens | 7 368 | 17 493 | 24 547 | 17 676 |
| Etter siste agent · median tid | 2,98 s | 10,91 s | 16,32 s | 11,33 s |

**Plain Pi er kun referanse:** 5/5 bestått, median 21,50 s og 31 600 tokens. Den leverer samme oppslag, funksjonsnavn og faktura-CSV, men Simultan får også en veikart-/styringsinteraksjon. Forskjellen er derfor ikke en isolert måling av utvidelsens overhead. Plain Pi påvirker ikke Simultan-rangering eller rolle-/prosentreferanser.

### Avvik og bevis

- **Evalueringsfeil rettet:** v0.7.1, runde 2, `run-0IrkEG` leverte riktige fakturaverdier med anførselstegn rundt CSV-feltene. Den gamle kontrollen ga 6/7; korrigert kontroll gir 7/7. Alle 22 fullførte arbeidsområder ble vurdert på nytt i kopier, uten modellkall. Bare denne scoren endret seg. Originalscore og faktiske feil er bevart. Rettelsen er også lagt inn i benchmarkens verifier med regresjonstest; ingen Simultan-kode er endret for å få kontrollen til å bestå.
- **Manglende CSV:** v0.8.0, runde 4, `run-RC9GHR` fikk 5/7 fordi `scripts/export-invoices.mjs` manglet. Se `evaluation.json` og `2026-12-14_210804_workspace_8c27ca.jsonl`. Dette er en faktisk manglende leveranse, ikke CSV-evalueringsfeilen.
- **Brukeravklaring utenfor automatikken:** v0.9.0, runde 5, `run-PNddmn` og v0.10.0, runde 4, `run-EbAHsM` stoppet med «Unscripted decision requires user input». Logger: `2026-12-14_211156_workspace_1175d4.jsonl` og `2026-12-14_210623_workspace_c2fa40.jsonl`. Det er ikke avklart om spørsmålene var relevante, eller om måleoppsettet hindret en ellers riktig arbeidsform. Ikke fjern godkjenningskrav for å gjøre kjøringene grønne.
- **Manglende sluttoppsummering:** v0.10.0, runde 5, `run-LSmnQ8` stoppet med «Missing final team summary». CSV Worker fullførte, men det er ikke nok til at den samlede kjøringen kvalifiserer. Se `2026-12-14_210838_workspace_19a6fb.jsonl`, L62–115, og `manifest.json`.
- **Stopp var ikke ignorert:** Blant evaluerte kjøringer ble henholdsvis 2, 1, 3 og 2 stoppordrer sendt; alle måloppgavene endte som stoppet. Andre forsøk manglet et aktivt, isolert mål. Rollen kunne være Scout eller Advisor, ikke bare Worker. Målt stopp-svartid går til neste hovedturn avsluttes, ikke til målagentens eksakte stopptidspunkt (`observe.mjs`, `agent_settled`).

**Lokale bevis:** `~/.pi/agent/simultan-benchmark/lite-v2-fJVGki/` inneholder `plan.json`, `runs.jsonl`, `report.md`, `report-original.md` og `rescored-evaluations.json`. Enkeltforsøk ligger under `~/.pi/agent/simultan-benchmark/runs/<kjørings-ID>/`. Rå øktlogger og arbeidsområder er private og publiseres ikke her.

### Begrensninger og neste undersøkelse

1. **Behold målegrensene:** Ikke bland Lite 0.2.0 med tidligere Lite-resultater, andre modeller eller andre rolleinnstillinger. Kontrollene bekrefter tre funksjonsnavn, ikke linjenumrene. Ingen fullført Advisor-vurdering gir grunnlag for å rangere uavhengig kontroll.
2. **Undersøk avslutningen og bakgrunnsbruken:** Nyere versjoner har høyere observert median etter siste agent og flere bakgrunnstokens. Finn hvilke hendelser og modellkall som forklarer forskjellen før en instruks eller koordinatormekanisme endres. Målingen alene beviser ikke årsaken.
3. **Skill manglende levering fra nødvendige spørsmål:** Undersøk de fire avvikene over hver for seg. Dette supplerer de åpne funnene om spørsmål/dialog og treg bakgrunnskoordinator; det beviser ikke at de har samme årsak.
4. **Test én variabel, deretter en annen modell:** v0.10.0 hadde raskere lokalt oppslag og v0.9.0 lavere stopp-svartid i de få testede tilfellene. Det er hypoteser om egenskaper å bevare, ikke bevis for en hybrid. Hold modell, scenario og øvrige innstillinger faste innen hvert eksperiment.
5. **Skill tilgjengelig fagstøtte fra effekt:** Kortere rolleinstrukser er ikke i seg selv bedre kvalitet. I v0.9.0 må eksplisitt mål-ID fortsatt gå foran lik tittel, og positiv Advisor-vurdering må angi kontroll og resultat. Worker-skillens faktiske bruk og gevinst i v0.10.0 er ikke etablert av denne serien.

Suppler med rene undersøkelser uten filendringer, avvist lagring uten datatap og parallelle endringer i delt kode hvis hovedscenarioet ikke dekker dem. Sammenlign en liten tekstendring med en reell feilretting før fagstøtten utvides.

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
