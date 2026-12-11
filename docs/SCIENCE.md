# Wissenschaftliche Grundlage

Dieses Dokument erklärt, **warum** MyFintessPal so trainiert, wie es trainiert. Ziele:
**(a) abnehmen, (b) stärker werden, (c) fitter werden** – mit 2 Gym-Tagen und Home-Workouts
ohne Geräte, für jemanden mit wenig Zeit (Familienvater).

> Stand der Recherche: Dezember 2026. Wo die Evidenz dünn ist, steht das dabei. Die App ist
> kein Medizinprodukt und ersetzt keine ärztliche Beratung.

---

## 1. Die wichtigste Erkenntnis zuerst: Konstanz schlägt Komplexität

Das neue **ACSM-Positionspapier 2026** („Resistance Training Prescription for Muscle Function,
Hypertrophy, and Physical Performance in Healthy Adults: An Overview of Reviews", *MSSE* 2026;
137 systematische Reviews, > 30 000 Teilnehmende) – das erste große Update seit 2009 – kommt zu
dem Ergebnis, dass der größte Effekt der Schritt von *keinem* zu *irgendeinem* Krafttraining ist.
Training bis zum Muskelversagen, Maschinen vs. freie Gewichte oder komplexe Periodisierung
machten für durchschnittliche gesunde Erwachsene keinen konsistenten Unterschied. Empfohlen:
alle großen Muskelgruppen **mindestens 2×/Woche**.

**Konsequenz für die App:** Lieber ein Plan, der *immer* durchführbar ist (kurze Home-Einheiten,
Ersatzeinheiten, Readiness-Anpassung), als ein „perfekter" Plan, der an Woche 3 scheitert.

## 2. Stärker werden (Ziel b)

| Stellschraube | Evidenz | Umsetzung in der App |
|---|---|---|
| **Frequenz** | ≥ 2×/Woche pro Muskelgruppe (ACSM 2026; Swinton, Schoenfeld & Murphy 2024, *Sports Med*) | 2× Ganzkörper-Gym (A/B) + 2× Home-Kraft = jedes Muster 3–4×/Woche |
| **Volumen** | Graduelle Dosis-Wirkung für Hypertrophie (Schoenfeld, Ogborn & Krieger 2017, *J Sports Sci*) und Kraft (Ralston et al. 2017, *Sports Med*), mit abnehmendem Grenznutzen; ~10 Sätze/Muskel/Woche als Richtwert | Start bei ~9–12 harten Sätzen pro Muster/Woche (Gym + Home), danach **individuell** per Benchmark nachjustiert (±1 Satz) |
| **Intensität** | Maximalkraft profitiert von schweren Lasten (~80 % 1RM; ACSM 2026); Hypertrophie ist über weite Lastbereiche ähnlich, solange nah an Versagen trainiert wird (Schoenfeld et al. 2017, *JSCR*) | Hauptübungen 4–8 Wdh., Zusatzübungen 8–15, Körpergewicht 6–20 |
| **Nähe zum Versagen** | Hypertrophie steigt, je näher am Versagen; Kraft ist über einen weiten RIR-Bereich ähnlich (Robinson et al. 2024, *Sports Med* 54(9); Refalo et al. 2023, *Sports Med*) | Ziel-RIR 3 → 1 über den Block; nie systematisch bis zum Versagen (Ermüdung, Verletzungsrisiko, Zeit) |
| **Autoregulation** | RIR-basierte RPE-Skala ist praxistauglich (Zourdos et al. 2016, *JSCR*; Helms et al. 2016, *Strength Cond J*). Menschen **unterschätzen** ihre Reserve im Mittel um ~1 Wdh., mit großer Streuung; Schätzungen werden nahe am Versagen genauer (Halperin et al. 2022, *Sports Med* 52(2)) | Gewicht wird nach jedem Satz neu berechnet; Messrauschen im Modell steigt mit RIR |
| **Pausen** | Längere Pausen (2–3 min) bei schweren Grundübungen vorteilhaft | 3 min Haupt-, 90 s Zusatzübungen; Home: Supersätze |
| **Zeiteffizienz** | Antagonisten-Supersätze sparen Zeit ohne relevanten Effektverlust (Iversen et al. 2021, *Sports Med*, „No Time to Lift?") | Home-Kraft als A1/A2-, B1/B2-Supersätze → 25–35 min |

## 3. Abnehmen (Ziel a)

**Ehrlich gesagt:** Gewichtsverlust wird überwiegend durch die Energiebilanz bestimmt.
Training allein bewirkt meist nur moderate Abnahme; > 250 min/Woche moderate Aktivität sind für
klinisch relevante Effekte ohne Diätänderung nötig (Donnelly et al. 2009, ACSM Position Stand,
*MSSE*). Training ist trotzdem entscheidend:

* **Krafttraining erhält Muskelmasse** im Defizit; die Kombination aus Ausdauer und Kraft
  verbessert die Körperzusammensetzung am besten (Willis et al. 2012, *J Appl Physiol*, STRRIDE AT/RT).
* **HIIT ≈ moderates Dauertraining** für Fettabbau, aber mit ~40 % weniger Zeit
  (Wewege et al. 2017, *Obes Rev*). Effekte allein: klein (~2 kg Fett, ~3 cm Taille in ~10 Wochen).
  → Ein kurzer HIIT-Tag, plus ein lockerer Zone-2-Tag (gelenkschonend, familientauglich).
* **Alltagsbewegung (Schritte)** ist ein großer, oft unterschätzter Hebel und hängt mit
  geringerer Mortalität zusammen, mit Plateau bei ~8–10 k Schritten < 60 J. (Paluch et al. 2022,
  *Lancet Public Health*). → Optionales Schrittfeld im Check-in.

**Ohne Ernährungstracking** (bewusst so gewollt) bleiben drei sehr wirksame, alltagstaugliche
Gewohnheiten, die die App nur *erwähnt*, nicht trackt: Protein in jeder Mahlzeit
(~1,6 g/kg/Tag ist für Muskelaufbau ein sinnvoller Zielwert, Morton et al. 2018, *BJSM*),
halber Teller Gemüse, kalorienhaltige Getränke meiden.

**Messung:** Tägliches Wiegen schwankt stark (Wasser, Salz, Glykogen). Die App nutzt einen
exponentiell geglätteten Trend (α = 0,1, „Hacker's Diet"-Methode) und eine Regressionssteigung
über 3 Wochen. Taillenumfang wird in jeder Testwoche erfasst (robuster Marker für Bauchfett).
Zielkorridor: ~0,5–1 % Körpergewicht/Woche.

## 4. Fitter werden (Ziel c)

* WHO 2020 (Bull et al., *BJSM*): 150–300 min moderat **oder** 75–150 min intensiv pro Woche
  + Krafttraining an ≥ 2 Tagen. Der Default-Plan liegt mit Gym, HIIT und Zone 2 im Zielbereich.
* **Concurrent Training** (Kraft + Ausdauer) beeinträchtigt Hypertrophie und Maximalkraft nicht
  nennenswert; nur Explosivkraft leidet etwas, vor allem bei Training in derselben Einheit
  (Schumann et al. 2022, *Sports Med* 52(3)). Auf Faserebene evtl. kleiner Nachteil, eher bei
  Laufen als Radfahren (Lundberg et al. 2022). → Ausdauer an **eigenen Tagen**, Rad/Gehen erlaubt.
* **Fitness messen:** VO₂max ist einer der stärksten Prädiktoren für Gesundheit. Ohne Labor:
  * **Cooper-Test** (12 min max. Distanz; VO₂max ≈ (d − 504,9)/44,73; Cooper 1968, *JAMA*).
  * **UKK 2-km-Gehtest** (Oja, Laukkanen et al. 1991, *Int J Sports Med*): Gehzeit, Puls, Alter,
    BMI; auch für übergewichtige Einsteiger validiert (Laukkanen et al. 1992) und zur Erfassung
    von Trainingsveränderungen geeignet (Laukkanen et al. 2000). Die Koeffizienten im Code
    (`vo2max_ukk`) sollten bei Gelegenheit gegen das Original geprüft werden.

## 5. Belastungssteuerung & Erholung

* **Session-RPE × Minuten** (Foster et al. 2001, *JSCR*) als einfaches Maß der Trainingslast.
  Das populäre Acute:Chronic-Workload-Ratio wird **bewusst nicht** zur Steuerung genutzt –
  es hat gravierende methodische Probleme (Impellizzeri et al. 2020, *IJSPP*).
* **Subjektive Befindlichkeit** (Schlaf, Energie, Muskelkater, Stress) reagiert empfindlicher und
  konsistenter auf Belastung als viele objektive Marker (Saw, Main & Gastin 2016, *BJSM*).
  → 30-Sekunden-Check-in vor dem Training; Bewertung gegen *deinen* persönlichen Normalwert.

## 6. Blöcke von 4–6 Wochen und Benchmarks

Veränderungen in Kraft und Ausdauer sind in < 4 Wochen kaum vom Messrauschen zu unterscheiden;
nach ~6 Wochen ohne Entlastung steigt die Ermüdung. Daher:

1. Woche 1–4: Training, RIR sinkt von 3 auf 1.
2. Ab Ende Woche 4 entscheidet die App anhand von **Erholung** (Readiness-Trend) und **Fortschritt**
   (Steigung der Kraftschätzungen), ob sie testet oder verlängert (max. 6 Wochen).
3. **Testwoche** = halbes Volumen (Entlastung) + Tests: AMRAP-Sätze an den Hauptübungen
   (→ e1RM), Max-Wdh. der Körpergewichts-Muster, Plank-Max, Ausdauertest, Gewicht/Taille.
4. **Rekalibrierung:** Die individuelle Reaktion auf Trainingsvolumen variiert stark
   (Hubal et al. 2005, *MSSE*: von keinem bis sehr großem Zuwachs bei identischem Programm).
   Deshalb wird das Volumen pro Muskelgruppe **anhand deiner Daten** angepasst
   (siehe [ALGORITHMS.md](ALGORITHMS.md)).

## 7. Sicherheit

* Kurzer Gesundheits-Check beim Start (angelehnt an PAR-Q+); bei „Ja" → ärztliche Abklärung empfohlen.
* Gelenkschonender Modus (keine Sprünge) standardmäßig an.
* Kein Training bis zum absoluten Versagen bei schweren Grundübungen; Testsätze enden beim
  **technischen** Versagen.
* Bei roter Readiness wird eine Erholungseinheit vorgeschlagen.

## 8. Programm „Rekomposition“: Bewertung und Anpassungen

Das empfohlene Programm basiert auf dem persönlichen Plan „Trainingsplan Rekomposition“. Der Plan
war schon solide; die App ändert ihn an fünf Stellen.

| Punkt | Plan | App | Begründung |
|---|---|---|---|
| Frequenz, Wdh.-Bereich | 2× Ganzkörper, 8–12 Wdh. | unverändert | Jeder Muskel 2× pro Woche ist besser als 1× (Schoenfeld 2016); 8–12 Wdh. nahe am Versagen sind zeiteffizient, ähnliche Hypertrophie über weite Bereiche (Schoenfeld 2017, 2021). |
| Steigerung | doppelte Progression | Gewicht pro Satz aus Wdh. + Reserve (e1RM, Kalman) | Reserve-basierte Autoregulation ist mindestens gleichwertig (Helms 2018, Graham & Cleather 2021) und reagiert innerhalb der Einheit statt erst beim nächsten Mal. |
| Gewicht finden | „im 1. Training finden“ | Probesatz-Regel: „4+“ in Reserve → +20 %, sonst Rechnung mit −20 … +25 % | Gibt eine eindeutige Anweisung statt Ausprobieren. |
| Pausen Isolation | 60 s | 90 s | Längere Pausen (> 60 s) zeigen leichte Vorteile für Hypertrophie (Singer et al. 2024). |
| Kniebeuge Tag B | Goblet oder Hackenschmidt | Hackenschmidt zuerst | Die Goblet Squat wird durch Hantelgewicht und Oberkörper begrenzt, die Beine nicht mehr ausreichend gefordert. |
| Home-Zirkel | feste Übungen, 15–20 Wdh. | Varianten-Leitern bis Bulgarian Split Squat, Archer-Liegestütz, einbeiniger Hip Thrust | Muskelaufbau braucht Nähe zum Versagen; leichte Varianten mit 20+ Wdh. weit vom Versagen reizen kaum (Refalo 2023). |
| Superman | im Zirkel | ersetzt durch Türrudern/Tischrudern | Der Zirkel hatte für den Oberkörper nur Druck-Übungen; Ziehen gleicht das aus. |
| Phasen | Woche 1–4: 2–3 Reserve, dann 1–2 | unverändert | Nähe zum Versagen erhöht den Reiz moderat (Refalo 2023, Robinson 2024); 1–2 Reserve hält die Ermüdung klein. |
| Testwoche | – | alle 4–6 Wochen, 10-Wdh.-Maximaltest, danach normales Training | Kein Volumenverlust: Entlastungswochen bringen Anfängern keinen Vorteil (Coleman et al. 2024). 10 statt 5 Wdh. ist sicherer und liegt im Trainingsbereich. |

Ernährung (Defizit 400–500 kcal, Protein 1,6–2 g/kg, Morton 2018) und Schritte bleiben wie im Plan,
die App erfasst sie bewusst nicht.

## Literatur (Auswahl)

- ACSM (2026). Resistance Training Prescription for Muscle Function, Hypertrophy, and Physical Performance in Healthy Adults: An Overview of Reviews. *Med Sci Sports Exerc.* — Zusammenfassung: https://acsm.org/resistance-training-guidelines-update-2026/
- Bull FC et al. (2020). WHO guidelines on physical activity and sedentary behaviour. *Br J Sports Med* 54:1451–1462.
- Cooper KH (1968). A means of assessing maximal oxygen intake. *JAMA* 203:201–204.
- Donnelly JE et al. (2009). ACSM Position Stand: Appropriate physical activity intervention strategies for weight loss and prevention of weight regain. *Med Sci Sports Exerc* 41:459–471.
- Ebben WP et al. (2011). Kinetic analysis of several variations of push-ups. *J Strength Cond Res* 25:2891–2894.
- Foster C et al. (2001). A new approach to monitoring exercise training. *J Strength Cond Res* 15:109–115.
- Halperin I et al. (2022). Accuracy in predicting repetitions to task failure in resistance exercise. *Sports Med* 52:377–390.
- Helms ER et al. (2016). Application of the repetitions in reserve-based rating of perceived exertion scale for resistance training. *Strength Cond J* 38:42–49.
- Hubal MJ et al. (2005). Variability in muscle size and strength gain after unilateral resistance training. *Med Sci Sports Exerc* 37:964–972.
- Impellizzeri FM et al. (2020). Acute:Chronic Workload Ratio: Conceptual issues and fundamental pitfalls. *Int J Sports Physiol Perform* 15:907–913.
- Iversen VM et al. (2021). No time to lift? Designing time-efficient training programs for strength and hypertrophy. *Sports Med* 51:2079–2095.
- Laukkanen R et al. (1992, 2000); Oja P et al. (1991). UKK 2-km walk test. *Int J Sports Med* 12:356–362.
- LeSuer DA et al. (1997). The accuracy of prediction equations for estimating 1-RM performance. *J Strength Cond Res* 11:211–213.
- Lundberg TR et al. (2022). The effects of concurrent aerobic and strength training on muscle fiber hypertrophy. *Sports Med* 52:2391–2403.
- Morton RW et al. (2018). Protein supplementation and resistance training-induced gains: meta-analysis. *Br J Sports Med* 52:376–384.
- Paluch AE et al. (2022). Daily steps and all-cause mortality: a meta-analysis of 15 international cohorts. *Lancet Public Health* 7:e219–e228.
- Ralston GW et al. (2017). The effect of weekly set volume on strength gain: a meta-analysis. *Sports Med* 47:2585–2601.
- Refalo MC et al. (2023). Influence of resistance training proximity-to-failure on skeletal muscle hypertrophy. *Sports Med* 53:649–665.
- Robinson ZP et al. (2024). Exploring the dose–response relationship between estimated resistance training proximity to failure, strength gain, and muscle hypertrophy. *Sports Med* 54:2209–2231.
- Saw AE, Main LC, Gastin PB (2016). Monitoring the athlete training response: subjective self-reported measures trump commonly used objective measures. *Br J Sports Med* 50:281–291.
- Schoenfeld BJ, Ogborn D, Krieger JW (2017). Dose-response relationship between weekly resistance training volume and increases in muscle mass. *J Sports Sci* 35:1073–1082.
- Schoenfeld BJ et al. (2017). Strength and hypertrophy adaptations between low- vs. high-load resistance training. *J Strength Cond Res* 31:3508–3523.
- Schumann M et al. (2022). Compatibility of concurrent aerobic and strength training for skeletal muscle size and function. *Sports Med* 52:601–612.
- Suprak DN et al. (2011). The effect of position on the percentage of body mass supported during traditional and modified push-up variants. *J Strength Cond Res* 25:497–503.
- Swinton PA, Schoenfeld BJ, Murphy A (2024). Dose–response modelling of resistance exercise across outcome domains in strength and conditioning. *Sports Med*.
- Warburton DER et al. PAR-Q+ (aktuelle Fassung).
- Wewege M et al. (2017). The effects of HIIT vs. MICT on body composition in overweight and obese adults. *Obes Rev* 18:635–646.
- Coleman M et al. (2024). Gaining more from doing less? The effects of a one-week deload period during supervised resistance training on muscular adaptations. *PeerJ* 12:e16777.
- Refalo MC et al. (2023). Influence of resistance training proximity-to-failure on skeletal muscle hypertrophy: a systematic review with meta-analysis. *Sports Med* 53:649–665.
- Robinson ZP et al. (2024). Exploring the dose–response relationship between estimated resistance training proximity to failure, strength gain, and muscle hypertrophy. *Sports Med* 54:2209–2231.
- Singer A et al. (2024). Give it a rest: a systematic review with Bayesian meta-analysis on the effect of inter-set rest interval duration on muscle hypertrophy. *Front Sports Act Living* 6:1429789.
- Willis LH et al. (2012). Effects of aerobic and/or resistance training on body mass and fat mass in overweight or obese adults. *J Appl Physiol* 113:1831–1837.
- Zourdos MC et al. (2016). Novel resistance training-specific RPE scale measuring repetitions in reserve. *J Strength Cond Res* 30:267–275.

> Hinweis: Seiten-/Bandangaben aus dem Gedächtnis zusammengestellt und nicht alle einzeln
> gegengeprüft – bei Zitation bitte DOI/PubMed nachschlagen.
