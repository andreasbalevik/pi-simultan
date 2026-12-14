# Testing results og åpne funn

Samlet oversikt over funn fra live-økter, simultan-logger og friksjonsnotater. Oppdateres løpende — punkter som fikses eller ikke lenger er relevante flyttes eller fjernes i samme endring.

---

## Åpne funn (prioritert)

### 1. Beslutninger uten tydelig eierskap til spor/arbeider *(planlagt: 0.8.0)*
- **Observasjon:** `request_decision` har valgfri `goalId` og faller tilbake til `0` (`index.ts`). I loggene `2026-12-13_221004` (4 dialoger) og `2026-12-14_105102` (1 dialog) ble beslutninger vist uten kobling til et aktivt mål eller en konkret arbeider.
- **Risiko:** Brukeren kan ta stilling til feil oppgave når flere parallelle spor kjører samtidig.
- **Foreslått tiltak:** Krev eller utled `goalId` på arbeidsrelaterte beslutninger, og vis spor + arbeider tydelig i dialoghodet.

### 2. Navigering og filtrering mellom parallelle spor *(planlagt: 0.9.0)*
- **Observasjon:** Når flere mål kjører samtidig, blandes leveranser og svar i én lineær chat-strøm (`2026-12-14_090442`, notater 08:28 og 08:35).
- **Foreslått tiltak:** Mulighet til å veksle mellom spor (`Alle | Spor 1 | Spor 2`, f.eks. med Tab eller egen mål-visning) for å se historikk, resultat og ventende handlinger per spor.

### 3. Spørsmål stilt direkte i chat i stedet for dialog
- **Observasjon:** Koordinatoren har ved enkelte tilfeller stilt beslutningsspørsmål i ren chat-tekst i stedet for via dialog (`2026-12-14_090442`, notat 08:30; `2026-12-13_212516`, notat 20:36).
- **Foreslått tiltak:** Stramme inn instruksjon og vurdere om åpne valg fra arbeidere/bakgrunnskoordinator alltid skal gå gjennom dialogkøen.

### 4. Fremdriftsindikasjon på langvarige arbeidere
- **Observasjon:** Når en arbeider bruker lang tid, er det uklart om den nærmer seg ferdig eller står og spinner (`2026-12-14_090442`, notat 08:23).
- **Foreslått tiltak:** Vurdere enkel fremdrifts- eller faseindikator i baren uten å gjeninnføre flimrende aktivitetstekst.

### 5. Stoppede arbeidere i live-baren
- **Observasjon:** Ønske om at manuelt stoppede arbeidere fjernes fra baren umiddelbart i stedet for å bli stående som `■ stopped` (`2026-12-13_230323`, notat 22:39).
- **Foreslått tiltak:** Filtrere ut `status === "stopped"` i `TeamBoard.visibleBarWorkers()`.

### 6. Trege enkeltkall i hovedchatten
- **Observasjon:** Enkelte modellkall i hovedchatten har brukt 52–374 s (`2026-12-14_085914`, `090442`, `105102`), inkludert ett avbrutt kall på 118 s.
- **Status:** Bakgrunnskoordinatoren i 0.7.0 fjerner kø fra bakgrunnshendelser, men påvirker ikke latens når hovedchatten behandler en lang melding fra brukeren selv. Overvåk i nye logger etter 0.7.0.

---

## Uavklarte idéer — ikke nok bevis til å vurdere

Idéer som har kommet opp i økter og diskusjoner, men som ikke er implementert. **Status for alle under:** for lite bevis i praksis til å vurdere om de gir netto gevinst eller bare mer kompleksitet. Vurderes på nytt etter live-testing av 0.7.0.

- **Default `yieldToWorkers: true` på `dispatch_worker` (opt-out i stedet for opt-in):** Foreslått for å unngå ekstra venteturer i hovedchatten (brukt 0 av 2 ganger i `2026-12-14_105102`). Uavklart om hovedchatten fortsatt trenger dette når bakgrunnshendelser er flyttet ut i 0.7.0.
- **Kompakt team-tilstand i hendelsesmeldinger:** Foreslått for å redusere `team_status`-runder etter at `## Live Team State` ble fjernet fra systemprompten i v0.5.0. Uavklart om det fortsatt er merkbart etter 0.7.0.
- **Stramme inn hovedchattens lokale `read`-bruk når arbeidere kjører:** Vurdert etter 16–57 `read`-kall i hovedchatten (`2026-12-13_230323`, `2026-12-14_105102`). Risiko for å gjøre raske 1–2-fils oppslag tregere igjen.
- **Arbeider-konsultasjon med egen oracle utenom assistent/bruker:** Notert i `2026-12-13_221004` (21:41). Mulig overlapp med stille direct-steer check-ins (v0.5.0).
- **Bakoverplanlegging og graf-tre for `goals` (erstatte `/team`):** Diskutert i økt `2026-12-13T19:43:22`. Kan henge sammen med 0.9.0 spor-navigering, men foreløpig uavklart om graf-tre gir verdi over enkel liste.
- **`/simultan-agent`-skill (egen autonom Pi-instans med simultan):** Diskutert i økt `2026-12-13T19:18:22`. Krever først erfaring med hvor selvgående bakgrunnskoordinatoren i 0.7.0 blir.

---

## Implementert i 0.7.0 — venter på live-verifisering

### Input-feltet blokkert av bakgrunnshendelser
- **Observasjon:** Meldinger fra brukeren havnet i kø (opptil 89 s i `2026-12-14_090442`, og hyppig i `2026-12-13_230323` og `2026-12-14_105102`) fordi `handoff`, `question`, `decision`, `go-adjust` og `checkin` kjørte LLM-turer i hovedsesjonen (`triggerTurn: true`).
- **Løsning i 0.7.0:** Flyttet til egen in-memory `BackgroundCoordinator` (`src/background-coordinator.ts`), med `summary`-kort + `{ triggerTurn: false, deliverAs: "nextTurn" }` til hovedchatten.
- **Akseptansekriterium for live-test:** Start tre parallelle oppgaver (én omfattende rapport, én som trenger beslutning, én som jobber videre) og send en ny, urelatert melding i hovedchatten uten å vente på noen av dem.

---

## Verifisert fungerer (behold som er)

- **Stille bakgrunns-check-ins (v0.5.0):** 51 av 51 check-ins i `2026-12-14_090442` (49) og `2026-12-14_105102` (2) ble håndtert uten å vekke hovedchatten.
