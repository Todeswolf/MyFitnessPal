# Algorithmen

Alle Modelle sind reine Funktionen in `frontend/src/core/` (`strength.ts`, `adaptation.ts`,
`planner.ts`, `catalog.ts`; testbar, ohne DB). Die Persistenz/Orchestrierung liegt in
`frontend/src/core/services.ts`. Die Logik wurde zuerst in Python entwickelt (Branch
`server-version`) und 1:1 portiert; ein aufgezeichnetes 16-Wochen-Szenario
(`frontend/src/core/fixtures/scenario.json`) stellt sicher, dass beide Versionen identisch rechnen.

## 1. Kraftschätzung: e1RM + Kalman-Filter (`strength.ts`)

**Beobachtung pro Satz** (Epley, mit Reps-to-Failure = Wdh. + RIR):

```
e1RM_obs = Last · (1 + (Wdh + RIR) / 30)
```

**Zustand je Übung:** Mittelwert `m` und Varianz `P` (kg²) in `model_state` (`e1rm:<übung>`).

* **Vorhersage** (Zeit seit letzter Messung, `d` Tage): `P ← P + (0,01·m)²·d`
  → nach 1 Monat Pause ~5,5 % Unsicherheit; neue Daten zählen dann wieder stärker.
* **Messrauschen** (relative SD): `0,025 + 0,015·RIR + 0,006·max(0, Wdh−6)`,
  ×2 wenn Wdh+RIR > 12 (Epley wird ungenau), ×0,6 bei Testsätzen (RIR ≈ beobachtet).
  Begründung: RIR-Schätzungen sind fern vom Versagen ungenauer (Halperin 2022).
* **Update:** `K = P/(P+R)`, `m ← m + K(z−m)`, `P ← (1−K)P`.
* **Pro Einheit eine Messung:** Der Satz mit dem höchsten e1RM (spätere Sätze sind ermüdet).

**Vorschrift:** `Last = round(e1RM / (1 + (Zielwdh + Ziel-RIR)/30), Inkrement)`.

**Kalibrierung:** Ohne Zustand wählt man das Gewicht selbst; nach dem ersten Satz rechnet die App.

## 2. Autoregulation innerhalb der Einheit (`next_load`)

Nach jedem Satz wird das Gewicht der restlichen Sätze neu berechnet:

```
e = Last·(1+(Wdh+RIR)/30);  neu = e / (1+(Zielwdh+Ziel-RIR)/30)
neu = clamp(neu, 0,9·Last, 1,1·Last) → auf Scheiben-Inkrement runden (half-up)
```

Die Testfälle liegen in `frontend/src/core/fixtures/autoreg_cases.json` (ursprünglich gegen
die Python-Version erzeugt).

## 3. Körpergewichts-Übungen ohne Geräte

Jede Variante einer Leiter (z. B. Wand-Liegestütz → … → Archer) hat einen Faktor `f`
(Anteil des Körpergewichts, der bewegt wird; Push-up-Werte aus Ebben 2011/Suprak 2011, Rest
Heuristik). Damit wird jede Variante zu einer „Last" `f·KG`, und es gilt dasselbe e1RM-Modell
für eine **Kapazität C (kg)** pro Muster (`bwcap:push|squat|hinge|pull`).

* Vorhersage Wdh. bis Versagen: `RTF = 30·(C/(f·KG) − 1)`
* Wahl: **schwerste** Variante mit `RTF ≥ Wdh_min + Ziel-RIR`; nach oben nur mit +2 Wdh.
  Puffer (Hysterese gegen Hin-und-her-Springen).
* **Abnehmen macht Übungen leichter:** `KG` ist das aktuelle Trendgewicht; `C` bleibt in kg.
  Bei sinkendem Gewicht steigt die vorhergesagte RTF → die App schlägt früher schwerere
  Varianten vor. Das Gewicht wird pro Satz mitgespeichert (Analyse!).
* Fehler in den Faktoren werden nach einem Variantenwechsel durch den Filter in 1–2
  Einheiten korrigiert.

**Rumpf (Halten):** einfacher Regelkreis – Kapazität = EWMA der Max-Haltezeit, Ziel 70 %,
ab 75 s nächste Stufe (Kapazität × 0,6).

## 4. Readiness (`adaptation.ts`)

Komposit = Mittel aus Schlafqualität, Energie, (6 − Muskelkater), (6 − Stress) ∈ [1, 5].

* ≥ 7 Einträge: **persönlicher z-Wert** gegen die letzten 28 (SD-Untergrenze 0,35).
  grün ≥ −0,75 > gelb ≥ −1,75 > rot.
* Sonst absolute Schwellen (3,0 / 2,25). < 5 h Schlaf deckelt auf gelb.
* Wirkung: gelb → RIR +1, Zusatzübungen −1 Satz, Ausdauer ×0,8;
  rot → RIR +2, alle −1 Satz, Ausdauer ×0,6 und Vorschlag „Erholung".

## 5. Ausdauer-Progression

* **HIIT**: 8 Stufen (Runden × Arbeit/Pause). Session-RPE ≤ 7 & alle Runden → +1;
  RPE ≥ 9 oder abgebrochen → −1.
* **Zone 2**: 25–60 min; RPE ≤ 4 → +5 min, ≥ 6 → −5 min.

## 6. Block & Benchmark (`should_benchmark`, `recalibrate_volume`)

Ab Ende Woche 4 (einmal pro Woche ausgewertet, Entscheidung in `mesocycles.decisions_json`):

| Signal | Berechnung |
|---|---|
| Readiness-Abfall | Mittel der ersten 14 Blocktage − Mittel der letzten 7 Tage |
| Stagnation | Anteil der Kraft-/Kapazitätsschätzungen mit < 0,5 % Zuwachs in 14 Tagen |

* Woche 4: Test, wenn Abfall ≥ 0,4 **oder** Stagnation ≥ 50 %.
* Woche 5: weiter nur, wenn Stagnation < 34 % **und** Abfall < 0,2.
* Woche 6: immer Test.

**Testwoche:** Benchmark-Varianten ersetzen die geplanten Einheiten (Gym A/B, Home, Ausdauer);
alle übrigen Einheiten mit halbem Volumen und RIR 3. Abschluss, wenn alle 4 Tests erledigt
oder 7 Tage um sind.

**Rekalibrierung pro Gruppe** (Beine/Hüfte, Drücken, Ziehen, Rumpf), Grenzen −1 … +2 Sätze/Übung:

1. Erholung schlecht (Abfall ≥ 0,4) → −1
2. Trainingstreue < 70 % → unverändert (Dosis kam nicht an)
3. Fortschritt ≥ 2 % → unverändert („never change a winning team")
4. sonst (stagniert, gut erholt) → +1

## 7. Bekannte Grenzen / Ideen für später

* RIR-Bias (Menschen unterschätzen die Reserve um ~1) könnte pro Person aus Testsätzen
  gelernt werden (Daten dafür werden bereits gespeichert: Soll vs. Ist).
* Faktoren der Körpergewichts-Leitern (außer Push-up) sind Heuristiken.
* Die Benchmark-Regeln sind plausible Heuristiken, keine validierten Entscheidungsregeln –
  genau dafür ist der Datenexport da: nach ein paar Blöcken lassen sie sich mit den eigenen
  Daten überprüfen.
